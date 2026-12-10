import { timetable } from "./teacher";
import type { Job } from "./reader";
const origin = "https://prof.obramur.ru";
chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: origin + timetable });
});
const key = (id: number) => "reader-" + id;
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (m?.type !== "reader-role" || !s.tab?.id) return;
  chrome.storage.session
    .get(key(s.tab.id))
    .then((x) => reply(!!x[key(s.tab!.id!)]));
  return true;
});
chrome.tabs.onRemoved.addListener((id) => {
  void chrome.storage.session.remove(key(id));
});
chrome.runtime.onConnect.addListener((port) => {
  if (
    port.name !== "ris-read" ||
    port.sender?.origin !== origin ||
    port.sender.frameId !== 0
  )
    return;
  let tabId: number | undefined,
    closed = false,
    started = false;
  const cleanup = () => {
    closed = true;
    if (tabId !== undefined) {
      void chrome.tabs.remove(tabId).catch(() => {});
      tabId = undefined;
    }
  };
  port.onDisconnect.addListener(cleanup);
  port.onMessage.addListener(async (job: Job) => {
    if (started) return;
    started = true;
    try {
      if (
        !["subjects", "journal", "directory", "ktp", "entry"].includes(job.kind)
      )
        throw Error("Неизвестный раздел.");
      const tab = await chrome.tabs.create({
        url: "about:blank",
        active: false,
      });
      tabId = tab.id!;
      if (closed) {
        cleanup();
        return;
      }
      const id = tabId;
      await chrome.storage.session.set({ [key(id)]: true });
      const path =
        job.kind === "subjects"
          ? timetable
          : job.kind === "directory"
            ? "/people/#/student-groups"
            : "/journal/#/gradebook";
      await chrome.tabs.update(id, { url: origin + path });
      for (let i = 0; i < 120 && !closed; i++) {
        let ready = false;
        try {
          ready = await chrome.tabs.sendMessage(
            id,
            { type: "reader-ready" },
            { frameId: 0 },
          );
        } catch {}
        if (ready) {
          const response = await chrome.tabs.sendMessage(
            id,
            { type: "reader-run", job },
            { frameId: 0 },
          );
          if (!closed) port.postMessage(response);
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      if (!closed) throw Error("Не удалось открыть раздел RISОбраз.");
    } catch (e) {
      if (!closed)
        port.postMessage({
          error: e instanceof Error ? e.message : "Ошибка чтения.",
        });
    } finally {
      cleanup();
    }
  });
});
