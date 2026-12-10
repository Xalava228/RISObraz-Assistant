import { el, button, subjectTone } from "./components";
import { quickEditor, type QuickTarget } from "./quick-editor";
import type { readJournal } from "./journal-data";
import type { Target } from "./native";
import { nativePanel } from "./native";
import { request } from "./reader";
import { norm } from "./teacher";
import type { Topic } from "./ktp";
export function lessonTools(
  ctx: ReturnType<typeof readJournal>,
  signal: AbortSignal,
  refresh: (canReplace: () => boolean, notice?: string) => void,
  defaultDate?: string,
  lessonISO?: string,
) {
  const box = el("section", "", "lesson-tools"),
    bar = el("div", "", "tabs"),
    panel = el("div", "", "tool-panel"),
    editor = el("div", "", "tool-editor");
  box.dataset.tone = subjectTone(ctx.subject);
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Действия по занятию");
  let catalog: Topic[] | undefined,
    requestId = 0,
    editorGeneration = 0,
    section: "topics" | "log" | undefined,
    closeNative: (() => void) | undefined;
  let quick: ReturnType<typeof quickEditor> | undefined;
  const history = ctx.history;
  let topicRead: AbortController | undefined;
  function mark() {
    for (const b of bar.querySelectorAll("button")) {
      const open =
        (b.textContent === "Темы КТП" && section === "topics") ||
        (b.textContent === "Выданные темы" && section === "log") ||
        (b.textContent === "Оценки и посещаемость" && !!closeNative);
      b.setAttribute("aria-pressed", String(open));
      b.setAttribute("aria-expanded", String(open));
    }
  }
  function closeEditor() {
    const close = closeNative;
    closeNative = undefined;
    if (close) close();
    else editor.replaceChildren();
    mark();
  }
  function quickInput(target: QuickTarget) {
    if (closeNative || (quick && !quick.canSwitch())) {
      editor.scrollIntoView({ block: "nearest" });
      return;
    }
    quick?.dispose();
    const generation = ++editorGeneration;
    quick = quickEditor(
      ctx,
      target,
      signal,
      target.date === defaultDate ? lessonISO : undefined,
      (date) => {
        quick?.dispose();
        quick = undefined;
        edit(
          "student" in target
            ? { date, student: target.student }
            : { date, topic: target.topic.code },
        );
      },
      (reread, notice) => {
        quick?.dispose();
        quick = undefined;
        editor.replaceChildren();
        if (!reread) return;
        if (notice) editor.append(el("p", notice));
        catalog = undefined;
        refresh(
          () => generation === editorGeneration && !quick && !closeNative,
          notice,
        );
      },
    );
    editor.replaceChildren(quick.area);
    editor.scrollIntoView({ block: "nearest" });
  }
  function edit(target: Target = {}) {
    if (quick) {
      if (!quick.canSwitch()) {
        editor.scrollIntoView({ block: "nearest" });
        return;
      }
      quick.dispose();
      quick = undefined;
    }
    if (closeNative) {
      const hint = editor.querySelector("p");
      if (hint)
        hint.textContent =
          "Журнал уже открыт. Закройте его перед переходом к другой дате или теме.";
      editor.scrollIntoView({ block: "nearest" });
      editor.querySelector("iframe")?.focus();
      return;
    }
    const generation = ++editorGeneration;
    const native = nativePanel(ctx, { date: defaultDate, ...target }, () => {
      closeNative = undefined;
      mark();
      refresh(() => generation === editorGeneration && !closeNative);
    });
    closeNative = native.close;
    editor.replaceChildren(native.area);
    mark();
    editor.scrollIntoView({ block: "nearest" });
  }
  async function topics() {
    const id = ++requestId;
    panel.replaceChildren(el("p", "Загружаются названия тем КТП…"));
    try {
      if (!catalog) {
        topicRead?.abort();
        const read = new AbortController();
        topicRead = read;
        if (signal.aborted) return;
        signal.addEventListener("abort", () => read.abort(), {
          once: true,
          signal: read.signal,
        });
        try {
          const result = await request(
            { kind: "ktp", group: ctx.group, subject: ctx.subject },
            read.signal,
          );
          if (id !== requestId || !box.isConnected) return;
          catalog = result.topics;
        } finally {
          read.abort();
        }
      }
      if (id !== requestId || !box.isConnected) return;
      const search = el("input"),
        list = el("div", "", "topic-list");
      search.type = "search";
      search.placeholder = "Номер, название или вид занятия";
      search.setAttribute("aria-label", "Найти тему КТП");
      panel.replaceChildren(search, list);
      function draw() {
        list.replaceChildren();
        for (const t of catalog || []) {
          if (
            !norm(
              [
                t.code,
                t.title,
                ...t.activities.flatMap((a) => [a.name, a.type]),
              ].join(" "),
            ).includes(norm(search.value))
          )
            continue;
          const row = el("article");
          const amounts = t.hours.match(
            /(\d+(?:[.,]\d+)?)\s+из\s+(\d+(?:[.,]\d+)?)/i,
          );
          const given = amounts ? Number(amounts[1].replace(",", ".")) : 0;
          const planned = amounts ? Number(amounts[2].replace(",", ".")) : 0;
          const complete =
            planned > 0
              ? given >= planned
              : t.activities.length > 0 &&
                t.activities.every((a) => a.completed);
          const partial =
            !complete && (given > 0 || t.activities.some((a) => a.completed));
          row.className = complete
            ? "topic done"
            : partial
              ? "topic partial"
              : "topic";
          if (complete || partial)
            row.append(
              el(
                "span",
                complete ? "Выдано" : "Частично выдано",
                "topic-status",
              ),
            );
          row.append(
            el(
              "strong",
              "Тема " + t.code + " · " + (t.title || "Название не указано"),
            ),
            el("small", t.hours),
          );
          for (const a of t.activities)
            row.append(
              el(
                "p",
                [a.type, a.name, a.hours, a.completed ? "Выдано" : ""]
                  .filter(Boolean)
                  .join(" · "),
              ),
            );
          if (!complete && t.activities.some((a) => !a.completed && a.name))
            row.append(
              button("Назначить на занятие", () =>
                quickInput({ topic: t, date: defaultDate }),
              ),
            );
          row.append(
            button("Открыть тему в журнале", () => edit({ topic: t.code })),
          );
          list.append(row);
        }
        if (!list.childElementCount) list.textContent = "Совпадений нет.";
      }
      search.oninput = draw;
      draw();
    } catch (e) {
      if (id === requestId)
        panel.replaceChildren(
          el("p", e instanceof Error ? e.message : "КТП недоступно."),
          button("Повторить", topics),
        );
    }
  }
  const log = () => {
    requestId++;
    panel.replaceChildren();
    if (!history.length)
      panel.textContent = "Портал пока не показал список проведённых занятий.";
    for (const l of history) {
      const row = el("article");
      row.append(
        el("strong", l.date),
        el("small", [l.type, l.duration].filter(Boolean).join(" · ")),
        el("p", l.topic || "Тема не указана"),
      );
      panel.append(row);
    }
  };
  function toggleTopics() {
    if (section === "topics") {
      requestId++;
      topicRead?.abort();
      panel.replaceChildren();
      section = undefined;
      mark();
      return;
    }
    section = "topics";
    mark();
    void topics();
  }
  function toggleLog() {
    if (section === "log") {
      panel.replaceChildren();
      section = undefined;
      mark();
      return;
    }
    topicRead?.abort();
    section = "log";
    mark();
    log();
  }
  function toggleEdit() {
    if (closeNative) {
      closeEditor();
      return;
    }
    edit();
  }
  bar.append(
    button("Темы КТП", toggleTopics),
    button("Выданные темы", toggleLog),
    button("Оценки и посещаемость", toggleEdit),
  );
  box.append(bar, panel, editor);
  mark();
  return { box, edit, quickInput };
}
