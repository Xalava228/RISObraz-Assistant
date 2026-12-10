import { timetable } from "./teacher";
import { inlineJournal } from "./matrix";
import { el, button, card } from "./components";
import { key, monday, shift, format, type ReadWeek, type Day } from "./model";
import { workspaceFrame } from "./workspace";
export function mount(
  root: ShadowRoot,
  read: ReadWeek,
  mode: "demo" | "group" | "home",
  close: () => void,
  signal?: AbortSignal,
) {
  let week = monday(new Date());
  const { page: wrap } = workspaceFrame(
    root,
    "schedule",
    "Моё расписание",
    close,
  );
  const owner =
    mode === "group"
      ? document.querySelector(".timetable h2")?.textContent?.trim()
      : "";
  const toolbar = el("div", "", "toolbar"),
    range = el("h2"),
    controls = el("div", "", "controls"),
    grid = el("div", "", "grid");
  range.setAttribute("aria-live", "polite");
  const prev = button("Предыдущая неделя", () => move(-7)),
    next = button("Следующая неделя", () => move(7));
  prev.setAttribute("aria-label", "Предыдущая неделя");
  next.setAttribute("aria-label", "Следующая неделя");
  controls.append(
    prev,
    button("Сегодня", () => {
      week = monday(new Date());
      draw();
    }),
    next,
  );
  toolbar.append(range, controls);
  wrap.append(
    el(
      "p",
      [
        owner,
        format(new Date(), {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }),
      ]
        .filter(Boolean)
        .join(" · "),
      "current",
    ),
    toolbar,
    grid,
  );
  function move(days: number) {
    week = shift(week, days);
    draw();
  }
  let previous: string | undefined;
  let cards = new AbortController();
  signal?.addEventListener("abort", () => cards.abort(), { once: true });
  function draw() {
    range.textContent =
      format(week, { day: "numeric", month: "short" }) +
      " — " +
      format(shift(week, 6), {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
    let days: Day[];
    try {
      if (mode !== "demo" && !navigator.onLine)
        throw new Error("Нет соединения с порталом.");
      days = read(week);
    } catch (err) {
      previous = undefined;
      cards.abort();
      grid.replaceChildren();
      const box = el("section", "", "message");
      box.append(
        el(
          "strong",
          mode === "home" ? "Выберите расписание" : "Расписание недоступно",
        ),
        el("p", err instanceof Error ? err.message : "Ошибка чтения."),
      );
      if (mode === "home") {
        const a = el("a", "Открыть моё расписание");
        a.href = timetable;
        box.append(a);
      } else box.append(button("Обновить", draw));
      grid.append(box);
      return;
    }
    const snapshot = JSON.stringify(days);
    if (previous === snapshot) return;
    previous = snapshot;
    cards.abort();
    cards = new AbortController();
    grid.replaceChildren();
    for (const [i, day] of days.entries()) {
      const date = shift(week, i),
        section = el("section", "", "day"),
        caption = el("div", "", "caption");
      caption.append(
        el("b", format(date, { weekday: "long" })),
        el("span", format(date, { day: "2-digit", month: "2-digit" })),
      );
      if (day.date === key(new Date())) {
        section.classList.add("today");
        caption.append(el("em", "Сегодня"));
      }
      section.append(caption);
      for (const lesson of day.lessons)
        section.append(
          card(
            lesson,
            signal
              ? (details, body) =>
                  inlineJournal(lesson, details, body, cards.signal, day.date)
              : undefined,
          ),
        );
      if (!day.lessons.length) section.append(el("p", "Нет занятий", "empty"));
      grid.append(section);
    }
  }
  draw();
  return draw;
}
