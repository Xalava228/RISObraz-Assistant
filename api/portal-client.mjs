import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { diagnostics } from "./diagnostics.mjs";
import { RequestQueue, retrySeconds } from "./traffic.mjs";

const transport = new RequestQueue(24, 48);
const busy = () => new PortalError("Слишком много запросов. Подождите несколько секунд.", 429, 3);

export async function writesEnabled() {
  if (process.env.RISOBRAZ_READ_ONLY !== "1") {
    try {
      await stat(new URL("./read-only.flag", import.meta.url));
    } catch (error) {
      if (error.code === "ENOENT") return true;
    }
  }
  return false;
}

export async function assertWritesEnabled() {
  if (!await writesEnabled()) {
    throw new PortalError("Временно доступен только просмотр. Изменения не отправлены.", 503);
  }
}

const PORTAL_ORIGIN = "https://prof.obramur.ru";
const REQUEST_TIMEOUT_MS = 20_000;

export class PortalError extends Error {
  constructor(message, status = 502, retryAfter) {
    super(message);
    this.name = "PortalError";
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function splitSetCookieHeader(value) {
  if (!value) return [];
  return value.split(/,(?=\s*[^;,=\s]+=[^;,]*)/g);
}

export class PortalClient {
  #role;
  #queue = new RequestQueue(4, 8);
  #reads = new Map();
  #pausedUntil = 0;
  #cookies = new Map();
  #authenticated = false;
  profile = null;

  get authenticated() {
    return this.#authenticated;
  }

  async login(login, password) {
    if (typeof login !== "string" || typeof password !== "string") {
      throw new PortalError("Введите логин и пароль.", 400);
    }

    const trimmedLogin = login.trim();
    if (!trimmedLogin || !password || trimmedLogin.length > 300 || password.length > 2_000) {
      throw new PortalError("Проверьте логин и пароль.", 400);
    }

    const encodedPassword = createHash("sha256")
      .update(password, "utf8")
      .digest("base64");
    try {
      const user = await this.#request("/services/security/login", {
        method: "POST",
        referer: "/security/",
        body: JSON.stringify({
          login: trimmedLogin,
          password: encodedPassword,
          isRemember: false,
        }),
        allowUnauthenticated: true,
      });
      const tenant = user?.tenants?.[user.tenantName];
      // Only trust explicit signals from the active tenant, never a name match.
      const accounts = tenant ? [tenant, user] : [user];
      const roles = accounts.flatMap(account => [account?.role, account?.userType])
        .map(role => typeof role === "string" ? role.trim().toLowerCase() : "");
      const learner = accounts.some(a => a?.isStudent === true || a?.isParent === true) ||
        roles.some(role => ["student", "parent", "pupil", "студент", "ученик", "родитель"].includes(role));
      const teacher = accounts.some(a => a?.isTeacher === true) ||
        roles.some(role => ["teacher", "преподаватель", "учитель"].includes(role));
      this.#role = learner ? "learner" : teacher ? "teacher" : "unknown";
      const person = [tenant, tenant?.employee, tenant?.person, tenant?.user, user?.person, user].find(x => x?.lastName && x?.firstName);
      this.profile = {
        key: createHash("sha256").update(JSON.stringify([user?.tenantName || "", trimmedLogin.toLowerCase()])).digest("hex"),
        name: person ? [person.lastName,person.firstName,person.middleName].filter(Boolean).join(" ") :
          [tenant?.fullName, tenant?.userName, user?.fullName, trimmedLogin].find(x => typeof x === "string" && x.trim()),
      };
    } catch (error) {
      this.#cookies.clear();
      throw error;
    }

    // The portal's own frontend checks this cookie to decide whether a user is signed in.
    if (!this.#cookies.has("UID")) {
      this.#cookies.clear();
      throw new PortalError(
        "Портал не подтвердил вход. Проверьте данные или войдите через предусмотренный порталом способ.",
        401,
      );
    }

    this.#authenticated = true;
    return { authenticated: true };
  }

  invalidate() {
    this.#authenticated = false;
    this.profile = null;
    this.#role = undefined;
    this.#cookies.clear();
    this.#reads.clear();
  }

  async logout() {
    if (!this.#authenticated) return;
    // Capture the portal cookie for logout only. Queued work must fail immediately.
    const request = this.#send("/services/security/logout", {
      method: "DELETE", referer: "/security/", logout: true,
    });
    this.invalidate();
    await request;
  }

  async checkWorkspaceAccess() {
    if (this.#role === "teacher") return;
    if (this.#role !== "learner") {
      const raw = await this.getGradebookGroups();
      const groups = [raw, raw?.studentGroups, raw?.groups, raw?.items, raw?.data, raw?.results].find(Array.isArray);
      if (groups?.some(group => /^[1-9]\d*$/.test(String(group?.id ?? group?.studentGroupId)))) return;
    }
    throw new PortalError("Для входа нужен доступ к журналам преподавателя. Проверьте учётную запись на портале.", 403);
  }

  getGradebookGroups() {
    return this.#get("/services/journal/gradebook/student-groups");
  }

  getScheduleTeachers() {
    return this.#get("/services/schedule/timetable/teachers", "/schedule/");
  }

  getTeacherTimetable(teacherId, dayFrom, dayTo) {
    const query = new URLSearchParams({ id: String(teacherId), type: "teacher" });
    return this.#request(
      `/services/schedule/timetable/${dayFrom}/${dayTo}?${query}`,
      { method: "GET", referer: "/schedule/" },
    );
  }

  getGroupEntries(groupId) {
    return this.#get(`/services/journal/gradebook/${groupId}/entries`);
  }

  getSubjectJournal(entryId, subjectId) {
    return this.#get(
      `/services/journal/gradebook/${entryId}/subjects/${subjectId}`,
    );
  }

  addLessonTask(entry,subject,lesson,topic,date) {
    const body = new FormData();
    for (const [k,v] of Object.entries({topic,type:"Lesson",completionDate:date,marks:"{}"})) body.append(k,v);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons/${lesson}/tasks`,{method:"POST",body});
  }

  createLesson(entry,subject,payload) {
    if (!this.#authenticated) throw new PortalError("Войдите снова.",401);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons`,{method:"POST",body:JSON.stringify(payload)});
  }

  updateLesson(entry,subject,payload) {
    if (!this.#authenticated) throw new PortalError("Войдите снова.",401);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons/${payload.id}`,{method:"PUT",body:JSON.stringify(payload)});
  }

  setStudentMarks(entry, subject, lesson, student, payload) {
    if (!this.#authenticated) throw new PortalError("Войдите снова.", 401);
    return this.#request(`/services/journal/gradebook/${entry}/subjects/${subject}/lessons/${lesson}/students/${student}`, {
      method: "PUT", referer: "/journal/", body: JSON.stringify(payload),
    });
  }

  async #get(path, referer = "/journal/") {
    if (!this.#authenticated) {
      throw new PortalError("Сессия портала закончилась. Войдите снова.", 401);
    }
    return this.#request(path, { method: "GET", referer });
  }

  #request(path, options) {
    // Never share a journal read with a write's precondition or confirmation.
    const share = options.method === "GET" && (
      path.startsWith("/services/schedule/timetable/") ||
      path === "/services/journal/gradebook/student-groups"
    );
    if (share && this.#reads.has(path)) return this.#reads.get(path);
    const request = this.#queue.run(() => transport.run(async () => {
      const remaining = this.#pausedUntil - Date.now();
      if (remaining > 0) throw this.#throttled(Math.ceil(remaining / 1000));
      if (!options.allowUnauthenticated && options.method !== "GET") await assertWritesEnabled();
      if (!options.allowUnauthenticated && !this.#authenticated) throw new PortalError("Войдите снова.", 401);
      return this.#send(path, options);
    }, busy), busy);
    if (!share) return request;
    const pending = request.finally(() => this.#reads.delete(path));
    this.#reads.set(path, pending);
    return pending;
  }

  #throttled(seconds) {
    return new PortalError("Портал ограничил запросы. Подождите " + seconds + " с.", 429, seconds);
  }

  async #send(path, options) {
    const url = new URL(path, PORTAL_ORIGIN);
    if (url.origin !== PORTAL_ORIGIN || !url.pathname.startsWith("/services/")) {
      throw new PortalError("Запрещённый адрес запроса.", 400);
    }

    const headers = new Headers({
      Accept: "application/json, text/plain, */*",
      Origin: PORTAL_ORIGIN,
      Referer: new URL(options.referer || "/journal/", PORTAL_ORIGIN).href,
      "X-Requested-With": "XMLHttpRequest",
    });
    if (options.body !== undefined && !(options.body instanceof FormData)) {
      headers.set("Content-Type", "application/json;charset=utf-8");
    }
    if (this.#cookies.size) {
      headers.set(
        "Cookie",
        [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }

    let response, raw;
    try {
      response = await fetch(url, {
        method: options.method,
        headers,
        body: options.body,
        redirect: "manual",
        signal: AbortSignal.timeout(options.logout ? 5000 : REQUEST_TIMEOUT_MS),
      });
      if (options.logout) {
        await response.body?.cancel();
        return;
      }
      if (response.ok) raw = await response.text();
      else void response.body?.cancel().catch(() => {});
    } catch (error) {
      if (!options.logout) diagnostics.record("failures");
      if (error.name === "TimeoutError") throw new PortalError("Портал не ответил вовремя. Повторите позже.", 504);
      throw new PortalError("Не удалось связаться с порталом.", 502);
    }

    if (!options.allowUnauthenticated && !this.#authenticated) throw new PortalError("Войдите снова.", 401);
    if (response.status === 429) {
      diagnostics.record("throttled");
      const seconds = retrySeconds(response.headers.get("retry-after"));
      this.#pausedUntil = Math.max(this.#pausedUntil, Date.now() + seconds * 1000);
      throw this.#throttled(seconds);
    }
    if (response.status >= 500) {
      diagnostics.record("failures");
      throw new PortalError("Портал временно недоступен. Повторите позже.", 502);
    }
    this.#rememberCookies(response.headers);
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        diagnostics.record("invalid");
        throw new PortalError("Портал вернул неожиданный ответ. Проверьте способ входа или срок сессии.");
      }
    }

    diagnostics.record("responses");
    if (!response.ok) {
      const redirectedToLogin = response.status >= 300 && response.status < 400;
      const unauthenticated = response.status === 401 || redirectedToLogin;
      if (unauthenticated && !options.allowUnauthenticated) {
        this.invalidate();
      }
      const status = unauthenticated
        ? 401
        : response.status === 403
          ? 403
          : 502;
      throw new PortalError(
        options.allowUnauthenticated
          ? "Портал не принял вход. Проверьте логин, пароль и способ авторизации."
          : "Портал отклонил запрос. Возможно, сессия закончилась или у учётной записи нет доступа.",
        status,
      );
    }

    return data;
  }

  #rememberCookies(headers) {
    const cookieLines =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : splitSetCookieHeader(headers.get("set-cookie"));

    for (const line of cookieLines) {
      const [pair, ...attributes] = line.split(";");
      const separator = pair.indexOf("=");
      if (separator <= 0) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const expiresImmediately = attributes.some((attribute) => {
        const maxAge = attribute.match(/^\s*max-age\s*=\s*(-?\d+)\s*$/i);
        return maxAge ? Number(maxAge[1]) <= 0 : false;
      });
      if (expiresImmediately || !value) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }
}
