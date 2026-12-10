import { button, el } from "./components";
import { workspaceFrame } from "./workspace";
import { matrix, subjects } from "./matrix";
import { readJournal } from "./journal-data";
import { request } from "./reader";
import { norm, journalTeacher, ownSubject } from "./teacher";
export function mountJournal(
  root: ShadowRoot,
  close: () => void,
  signal: AbortSignal,
) {
  const { page: wrap } = workspaceFrame(
    root,
    "journal",
    "Журнал успеваемости",
    close,
  );
  const group = el("h2", "", "current-group"),
    filters = el("div", "", "tabs"),
    panel = el("section", "", "journal");
  wrap.append(group, filters, panel);
  let observed = "",
    current = "",
    signature = "",
    remote = false,
    controller: AbortController | undefined;
  signal.addEventListener("abort", () => controller?.abort(), { once: true });
  function reset() {
    controller?.abort();
    controller = new AbortController();
    return controller;
  }
  function error(e: unknown) {
    panel.replaceChildren(
      el("p", e instanceof Error ? e.message : "Журнал недоступен."),
      button("Повторить", () => {
        observed = "";
        draw();
      }),
    );
  }
  async function select(subject: string) {
    const work = reset();
    current = subject;
    signature = "";
    panel.textContent = "Загружается журнал…";
    for (const b of filters.querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b.textContent === subject));
    remote =
      norm(
        document.querySelector(".toolbar .subject > dt")?.textContent || "",
      ) !== norm(subject);
    if (!remote) {
      drawLocal();
      return;
    }
    try {
      const j = (
        await request(
          { kind: "journal", group: observed, subject },
          work.signal,
        )
      ).journal;
      if (j && !work.signal.aborted)
        panel.replaceChildren(matrix(j, work.signal));
    } catch (e) {
      if (!work.signal.aborted) error(e);
    }
  }
  function drawLocal() {
    try {
      if (!journalTeacher(document))
        throw Error("Ожидается подтверждение преподавателя в журнале.");
      const j = readJournal(document);
      if (norm(j.subject) !== norm(current) || j.group !== observed) {
        observed = "";
        draw();
        return;
      }
      const key = JSON.stringify(j);
      if (signature !== key) {
        signature = key;
        panel.replaceChildren(matrix(j, controller?.signal ?? signal));
      }
    } catch (e) {
      signature = "";
      error(e);
    }
  }
  async function draw() {
    if (signal.aborted) return;
    if (!navigator.onLine) {
      reset();
      observed = "";
      filters.replaceChildren();
      panel.textContent = "Нет соединения с порталом.";
      return;
    }
    const heading = document.querySelector("h1")?.textContent?.trim() || "";
    if (observed === heading && heading) {
      if (current && !remote) drawLocal();
      return;
    }
    const work = reset();
    observed = heading;
    current = "";
    remote = false;
    group.textContent = heading;
    filters.replaceChildren();
    panel.textContent = "Подбираются ваши дисциплины…";
    try {
      const own = await subjects(heading, work.signal);
      if (work.signal.aborted) return;
      if (!own.length)
        throw Error(
          "В загруженных неделях вашего расписания нет занятий этой группы.",
        );
      for (const subject of own)
        filters.append(button(subject, () => select(subject)));
      const selected =
        document.querySelector(".toolbar .subject > dt")?.textContent || "";
      const match = ownSubject(own, selected);
      if (match) await select(match);
      else
        panel.textContent =
          "Текущая дисциплина не найдена в вашем расписании. Выберите дисциплину из списка.";
    } catch (e) {
      if (!work.signal.aborted) error(e);
    }
  }
  void draw();
  return () => {
    void draw();
  };
}
