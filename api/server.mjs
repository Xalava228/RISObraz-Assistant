import { randomBytes } from "node:crypto";
import { publicAsset } from "./public-assets.mjs";
import { build, release } from "./release.mjs";
import { createServer } from "node:http";
import { isIP } from "node:net";
import { RequestBudget } from "./traffic.mjs";
import { PortalClient, PortalError, assertWritesEnabled, writesEnabled } from "./portal-client.mjs";
import { diagnostics } from "./diagnostics.mjs";
import { acceptsGzip, sendWorkspace } from "./transfer.mjs";
import { saveGrade } from "./save-grade.mjs";
import { issueTopic } from "./issue-topic.mjs";
import { addTask } from "./add-task.mjs";
import { groupsView, journalView, teachersView, timetableView } from "./workspace-data.mjs";
import { WorkspaceReads } from "./workspace-reads.mjs";
import { timetableGroupIds } from "./public/timetable.js";

const HOST = "127.0.0.1";
const PORT = Number(process.env.RISOBRAZ_API_PORT || 4179);
const SESSION_COOKIE = "ris_session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1_000;
const MAX_BODY_BYTES = 16 * 1024;
const publicOrigin = process.env.RISOBRAZ_PUBLIC_ORIGIN?.trim() || "";
const publicUrl = publicOrigin ? new URL(publicOrigin) : null;
const useFunnel = process.env.RISOBRAZ_PUBLIC_PROXY === "tailscale";
if (publicUrl && (publicUrl.protocol !== "https:" || publicUrl.origin !== publicOrigin)) {
  throw new Error("RISOBRAZ_PUBLIC_ORIGIN должен быть HTTPS-адресом без пути.");
}
if (useFunnel && !publicUrl?.hostname.endsWith(".ts.net")) {
  throw new Error("Для Tailscale Funnel укажите HTTPS-адрес в домене ts.net.");
}
const sessions = new Map();
const budget = new RequestBudget();
const loginAttempts = new Map();
const blockedProfiles = new Set((process.env.PAROGRAF_BLOCKED_PROFILES || "").toLowerCase().split(/[,\s]+/).filter(Boolean));
if ([...blockedProfiles].some(id => !/^[a-f0-9]{64}$/.test(id))) {
  throw new Error("Проверьте форматы идентификаторов в PAROGRAF_BLOCKED_PROFILES.");
}
const LOGIN_WINDOW_MS = 60_000;

setInterval(() => {
  const now = Date.now();
  budget.prune(now);
  for (const [id, session] of sessions) {
    session.reads.prune();
    if (session.expiresAt <= now || !session.client.authenticated) {
      session.reads.clear();
      session.client.invalidate();
      sessions.delete(id);
    }
  }
  for (const [key, attempts] of loginAttempts) {
    if (attempts.resetAt <= now) loginAttempts.delete(key);
  }
}, LOGIN_WINDOW_MS).unref();

function sendJson(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(JSON.stringify(value));
}

function readCookie(request, name) {
  const header = request.headers.cookie || "";
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return "";
}

function currentSession(request) {
  const id = readCookie(request, SESSION_COOKIE);
  const session = sessions.get(id);
  if (!id || !session) return undefined;
  if (!session.client.authenticated || session.expiresAt <= Date.now()) {
    session.reads.clear();
    session.client.invalidate();
    sessions.delete(id);
    return undefined;
  }
  return { id, ...session };
}

function sessionView(session) {
  if (!session) return { authenticated: false };
  return {
    authenticated: true, profile: session.client.profile, version: session.version,
    features: {journalByDate: true},
    remainingMs: Math.max(0, session.expiresAt - Date.now()),
  };
}

// A second tab may have replaced the HttpOnly cookie since this form opened.
// The version pins the displayed workspace to its login. It does not grant access.
function checkVersion(request, session) {
  const version = request.headers["x-workspace-version"];
  if (version !== session.version) {
    throw new PortalError("Учётная запись изменилась. Откройте журнал заново.", 401);
  }
}

function sessionCookie(request, id = "") {
  const secure = isPublicRequest(request) ? "; Secure" : "";
  const age = id ? SESSION_TTL_MS / 1_000 : 0;
  return `${SESSION_COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure}`;
}

function isPublicRequest(request) {
  return Boolean(publicUrl && request.headers.host === publicUrl.host);
}

function requestOrigin(request) {
  return isPublicRequest(request) ? publicOrigin : `http://${request.headers.host}`;
}

function checkRequest(request, response) {
  const host = request.headers.host || "";
  const port = server.address().port;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!allowedHosts.has(host) && !isPublicRequest(request)) {
    sendJson(response, 421, { error: "Откройте приложение по локальному адресу." });
    return false;
  }

  const origin = request.headers.origin;
  if (origin && origin !== requestOrigin(request)) {
    sendJson(response, 403, { error: "Недопустимый источник запроса." });
    return false;
  }
  return true;
}

function requireSameOrigin(request) {
  if (request.headers.origin !== requestOrigin(request)) {
    throw new PortalError("Откройте приложение и повторите действие.", 403);
  }
}

function allowPublicLogin(request, response) {
  if (!isPublicRequest(request)) return true;
  // The loopback reverse proxy sets this header from the incoming connection.
  const ip = useFunnel ? request.headers["x-forwarded-for"] : request.headers["x-real-ip"];
  if (useFunnel && request.headers["x-forwarded-proto"] !== "https") {
    throw new PortalError("Откройте приложение по HTTPS.", 403);
  }
  if (typeof ip !== "string" || !isIP(ip)) {
    throw new PortalError("Сервер входа ещё не настроен.", 503);
  }
  const now = Date.now();
  function attemptsFor(key) {
    const saved = loginAttempts.get(key);
    if (saved && saved.resetAt > now) return saved;
    const bucket = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    loginAttempts.set(key, bucket);
    return bucket;
  }
  const globalAttempts = attemptsFor("global");
  if (globalAttempts.count < 120) {
    const ipAttempts = attemptsFor(ip);
    if (ipAttempts.count < 10) {
      globalAttempts.count++;
      ipAttempts.count++;
      return true;
    }
  }
  sendJson(response, 429, { error: "Слишком много попыток входа. Попробуйте через минуту." }, {
    "Retry-After": "60",
  });
  return false;
}

async function readJson(request) {
  const mediaType = request.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new PortalError("Ожидается запрос в формате JSON.", 415);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) throw new PortalError("Слишком большой запрос.", 413);
    chunks.push(chunk);
  }
  if (!length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new PortalError("Некорректный JSON.", 400);
  }
}

function numericId(value) {
  if (!/^\d{1,12}$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function sendStatic(response, pathname) {
  const asset = publicAsset(pathname);
  if (!asset) return sendJson(response, 404, { error: "Страница не найдена." });
  const gzip = asset.gzip && acceptsGzip(response.req.headers["accept-encoding"]);
  const body = gzip ? asset.gzip : asset.body;
  response.writeHead(200, {
    "Vary": "Accept-Encoding",
    ...(gzip && {"Content-Encoding":"gzip"}),
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self'; style-src 'self'",
    "Content-Length": body.length,
    "X-RIS-Build": build,
    "Content-Type": asset.type,
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

async function handleApi(request, response, url) {
  const { pathname } = url;

  if (pathname === "/api/health" && request.method === "GET") {
    sendJson(response, 200, { ok: true, mode: publicUrl ? "public" : "local", build, release });
    return;
  }

  if (pathname === "/api/diagnostics" && request.method === "GET") {
    const proxied = Object.keys(request.headers).some(key =>
      key.startsWith("x-forwarded-") || key === "forwarded" || key === "x-real-ip");
    if (isPublicRequest(request) || proxied || request.headers["x-ris-check"] !== "1" || request.headers.origin) {
      return sendJson(response, 404, { error: "Страница не найдена." });
    }
    sendJson(response, 200, {
      uptimeSeconds: Math.floor(process.uptime()),
      writesEnabled: await writesEnabled(),
      lastFiveMinutes: diagnostics.snapshot(),
      ...(url.searchParams.get("timing") === "1" && {journal: diagnostics.journalTiming()}),
    });
    return;
  }

  if (pathname === "/api/session" && request.method === "GET") {
    const session = currentSession(request);
    sendJson(response, 200, { ...sessionView(session), release });
    return;
  }

  if (pathname === "/api/session" && request.method === "POST") {
    requireSameOrigin(request);
    if (!allowPublicLogin(request, response)) return;
    const body = await readJson(request);
    const previous = currentSession(request);
    const client = new PortalClient();
    try {
      await client.login(body?.login, body?.password);
      if (blockedProfiles.has(client.profile.key)) {
        throw new PortalError("Доступ к Парографу для этой учётной записи отключён.", 403);
      }
      await client.checkWorkspaceAccess();
    } catch (error) {
      void client.logout().catch(() => {});
      throw error;
    } finally {
      if (body && typeof body === "object") delete body.password;
    }
    if (previous) {
      sessions.delete(previous.id);
      previous.reads.clear();
      previous.client.invalidate();
    }
    const id = randomBytes(32).toString("base64url");
    const session = { client, reads: new WorkspaceReads(client), version: randomBytes(16).toString("base64url"), expiresAt: Date.now() + SESSION_TTL_MS };
    sessions.set(id, session);
    sendJson(response, 201, sessionView(session), { "Set-Cookie": sessionCookie(request, id) });
    return;
  }

  if (pathname === "/api/session" && request.method === "DELETE") {
    requireSameOrigin(request);
    const active = currentSession(request);
    if (active) {
      checkVersion(request, active);
      sessions.delete(active.id);
      active.reads.clear();
      void active.client.logout().catch(() => {});
    }
    sendJson(response, 200, { authenticated: false }, { "Set-Cookie": sessionCookie(request) });
    return;
  }

  const active = currentSession(request);
  if (!active) {
    sendJson(response, 401, { error: "Войдите на портал." });
    return;
  }

  checkVersion(request, active);
  const writing = request.method !== "GET";
  const start = performance.now();
  function send(data, journal = false) {
    return sendWorkspace(response, data, {
      start,
      scope: journal ? active.id : null,
      report: journal ? (load, elapsed, bytes) => diagnostics.recordJournal(load, elapsed, bytes) : null,
      check: () => {
        if (!active.client.authenticated || active.expiresAt <= Date.now())
          throw new PortalError("Сеанс завершён. Войдите снова.",401);
      },
    });
  }
  if (writing) requireSameOrigin(request);
  const wait = budget.retryAfter(active.client.profile.key, writing);
  if (wait) throw new PortalError("Много запросов. Повторите через " + wait + " с.", 429, wait);

  if ((["/api/gradebook/grade","/api/gradebook/topic"].includes(pathname) && request.method === "PUT") ||
      (pathname === "/api/gradebook/task" && request.method === "POST")) {
    await assertWritesEnabled();
    const write = pathname.endsWith("/topic") ? issueTopic : pathname.endsWith("/task") ? addTask : saveGrade;
    const input = await readJson(request);
    const minimal = write === saveGrade && request.headers.prefer === "return=minimal";
    let result;
    active.reads.clear();
    try {
      result = await write(active.client, input, {includeJournal: !minimal && url.searchParams.get("journal") === "1"});
    } finally {
      active.reads.clear();
    }
    if (result.journal) {
      // A failure preparing the view must not turn a verified write into a failed write.
      try { result.journal = journalView(result.journal); }
      catch { delete result.journal; }
    }
    await send(result);
    return;
  }
  if (pathname === "/api/gradebook/groups" && request.method === "GET") {
    await send(groupsView(await active.client.getGradebookGroups()));
    return;
  }
  if (pathname === "/api/schedule/teachers" && request.method === "GET") {
    await send(teachersView(await active.client.getScheduleTeachers()));
    return;
  }
  if (pathname === "/api/schedule/timetable" && request.method === "GET") {
    const teacherId = numericId(url.searchParams.get("teacherId") || "");
    const dayFrom = url.searchParams.get("from") || "";
    const dayTo = url.searchParams.get("to") || "";
    const from = Date.parse(`${dayFrom}T00:00:00.000Z`);
    const to = Date.parse(`${dayTo}T00:00:00.000Z`);
    if (
      !teacherId ||
      !validDate(dayFrom) ||
      !validDate(dayTo) ||
      to < from ||
      to - from > 30 * 24 * 60 * 60 * 1_000
    ) {
      throw new PortalError("Проверьте преподавателя и даты расписания.", 400);
    }
    const data = await active.client.getTeacherTimetable(teacherId, dayFrom, dayTo);
    await send(url.searchParams.get("view") === "groups"
      ? {groupIds: [...timetableGroupIds(data, dayFrom, dayTo)]}
      : timetableView(data));
    return;
  }

  let match = pathname.match(/^\/api\/gradebook\/groups\/([^/]+)\/subjects\/([^/]+)$/);
  if (match && request.method === "GET") {
    const groupId = numericId(match[1]);
    const subjectId = numericId(match[2]);
    const date = url.searchParams.get("date");
    if (!groupId || !subjectId || !validDate(date)) throw new PortalError("Проверьте группу, предмет и дату.", 400);
    await send(await active.reads.byDate(groupId, subjectId, date), true);
    return;
  }
  match = pathname.match(/^\/api\/gradebook\/groups\/([^/]+)\/entries$/);
  if (match && request.method === "GET") {
    const groupId = numericId(match[1]);
    if (!groupId) throw new PortalError("Некорректный идентификатор группы.", 400);
    await send(await active.reads.entries(groupId));
    return;
  }

  match = pathname.match(/^\/api\/gradebook\/entries\/([^/]+)\/subjects\/([^/]+)(\/students)?$/);
  if (match && request.method === "GET") {
    const entryId = numericId(match[1]);
    const subjectId = numericId(match[2]);
    if (!entryId || !subjectId) throw new PortalError("Некорректный идентификатор предмета.", 400);
    const roster = Boolean(match[3]);
    const fresh = request.headers["x-refresh"] === "1";
    await send(await active.reads.journal(entryId, subjectId, {roster, fresh}), !roster);
    return;
  }

  sendJson(response, 404, { error: "Метод API не найден." });
}

const server = createServer(async (request, response) => {
  if (!checkRequest(request, response)) return;

  try {
    const url = new URL(request.url || "/", requestOrigin(request));
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Метод не поддерживается." });
      return;
    }
    sendStatic(response, url.pathname);
  } catch (error) {
    if (error instanceof PortalError) {
      sendJson(response, error.status, { error: error.message },
        error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {});
      return;
    }
    sendJson(response, 502, { error: "Не удалось получить ответ от портала." });
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write(`Парограф API открыт на http://${HOST}:${server.address().port}\n`);
  process.stdout.write("Сессии и cookies хранятся только в памяти этого процесса.\n");
});

function stop() {
  for (const session of sessions.values()) void session.client.logout().catch(() => {});
  sessions.clear();
  server.close(() => process.exit(0));
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
