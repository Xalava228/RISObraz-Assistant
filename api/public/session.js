import { clearOnExit } from "./local-data.js";

// The HttpOnly cookie authenticates the browser. The version only detects a
// changed login between displaying a journal and submitting a form.
const path = "/api/session";
const pendingKey = "ris-logout-pending";
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("ris-session") : null;
const requests = new AbortController();
let version;
let profileKey;
let expiry;
let checking;
let ended = false;
let exiting = false;
export let journalByDate = false;

// Keep only the last response in this tab, never in browser storage. A matching
// validator after another portal read is required before displaying it again.
let recentJournal;
let forgetTimer;
let generation = 0;
function forgetJournal() {
  generation++;
  clearTimeout(forgetTimer);
  recentJournal = undefined;
}

function pendingLogout() {
  try { return localStorage.getItem(pendingKey); } catch { return null; }
}

function restart() {
  history.replaceState(null, "", location.pathname);
  location.reload();
}

function notice(text, action, callback) {
  const panel = document.createElement("section");
  panel.className = "session-notice";
  panel.setAttribute("role", "status");
  panel.textContent = text;
  if (action) {
    const button = document.createElement("button");
    button.className = "primary-button";
    button.textContent = action;
    button.onclick = callback;
    panel.append(button);
  }
  document.body.replaceChildren(panel);
  document.body.classList.remove("checking-session");
}

function end({ clearLocal = true } = {}) {
  if (ended) return;
  ended = true;
  forgetJournal();
  if (clearLocal) clearOnExit(profileKey);
  clearTimeout(expiry);
  requests.abort();
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  notice("Сеанс завершён.");
}

function expired() {
  if (ended) return;
  end();
  restart();
}

async function request(url, {journal, fresh, minimal, ...options} = {}) {
  const headers = {};
  if (options.body) headers["Content-Type"] = "application/json";
  if (version) headers["X-Workspace-Version"] = version;
  const previous = journal && !fresh && recentJournal?.url === url ? recentJournal : null;
  const current = generation;
  if (previous) headers["If-None-Match"] = previous.tag;
  if (fresh) headers["X-Refresh"] = "1";
  if (minimal) headers.Prefer = "return=minimal";
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", headers, ...options });
  if (response.status === 401 && url !== path) {
    channel?.postMessage({ type: "closed", version });
    expired();
  }
  if (response.status === 304 && previous && current === generation) return JSON.parse(previous.text);
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { /* Report a malformed reply below. */ }
  if (!response.ok || !data) {
    const error = new Error(data?.error || "Не удалось получить ответ сервера.");
    error.status = response.status;
    throw error;
  }
  const tag = journal && response.headers.get("etag");
  if (tag && version && !ended && current === generation) {
    recentJournal = {url, tag, text};
    clearTimeout(forgetTimer);
    forgetTimer = setTimeout(() => { recentJournal = undefined; }, 60000);
  }
  return data;
}

export async function api(url, options) {
  if (ended) throw new Error("Сеанс завершён.");
  const writing = options?.method && options.method !== "GET";
  if (writing) forgetJournal();
  try {
    const result = await request(url, { ...options, signal: requests.signal });
    if (ended) throw new Error("Сеанс завершён.");
    return result;
  } finally {
    if (writing) forgetJournal();
  }
}

export async function logout() {
  if (exiting) return;
  exiting = true;
  end();
  notice("Выходим из учётной записи…");
  try { localStorage.setItem(pendingKey, version); } catch {}
  channel?.postMessage({ type: "lock", version });
  try {
    await request(path, { method: "DELETE", signal: AbortSignal.timeout(10000) });
  } catch (error) {
    // A changed login must never be logged out by the previous tab.
    if (error.status !== 401) {
      exiting = false;
      notice("Сервер не подтвердил выход. Проверьте соединение и повторите.", "Повторить выход", logout);
      return;
    }
  }
  try { if (pendingLogout() === version) localStorage.removeItem(pendingKey); } catch {}
  channel?.postMessage({ type: "closed", version });
  restart();
}

function lockOtherTab() {
  if (ended) return;
  end();
  notice("Выход начат в другой вкладке.", "Завершить выход", logout);
}

channel?.addEventListener("message", ({ data }) => {
  if (version && data.type === "login" && data.version !== version) {
    void revalidate();
    return;
  }
  if (!version || data.version !== version) return;
  if (data.type === "lock") lockOtherTab();
  if (data.type === "closed" && !exiting) { end(); restart(); }
});
window.addEventListener("storage", event => {
  if (!version || event.key !== pendingKey || exiting) return;
  if (event.newValue === version) lockOtherTab();
  if (event.oldValue === version && !event.newValue && !channel) { end(); restart(); }
});

export function activate(session, signedIn = false) {
  forgetJournal();
  journalByDate = session.features?.journalByDate === true;
  version = session.version;
  profileKey = session.profile?.key;
  if (!version) return true; // Standalone read-only preview.
  if (pendingLogout() === version) {
    lockOtherTab();
    return false;
  }
  if (signedIn) channel?.postMessage({ type: "login", version });
  expiry = setTimeout(expired, session.remainingMs);
  return true;
}

async function revalidate() {
  if (!version || ended || document.hidden || checking) return;
  if (pendingLogout() === version) return lockOtherTab();
  checking = true;
  document.body.classList.add("checking-session");
  try {
    const session = await request(path, { signal: AbortSignal.timeout(10000) });
    if (ended) return;
    if (!session.authenticated || session.version !== version) return expired();
    if (!document.hidden) document.body.classList.remove("checking-session");
  } catch {
    if (ended) return;
    // A transient network failure hides the journal without deleting plans.
    end({ clearLocal: false });
    notice("Не удалось проверить сеанс. Проверьте соединение.", "Обновить", restart);
  } finally {
    checking = false;
  }
}

function conceal() {
  if (version && !ended) document.body.classList.add("checking-session");
}
window.addEventListener("pagehide", conceal);
window.addEventListener("pageshow", event => { if (event.persisted) void revalidate(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) conceal();
  else void revalidate();
});
