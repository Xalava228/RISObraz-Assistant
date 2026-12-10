import { lessonTools } from "./lesson-tools";
import { button, el, subjectTone } from "./components";
import type { readJournal } from "./journal-data";
import type { Lesson } from "./model";
import { request } from "./reader";
import { assignments, groupKey, norm, timetable } from "./teacher";
const monthNames = [
  "янв",
  "фев",
  "мар",
  "апр",
  "май",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];
export function journalDate(
  iso: string | undefined,
  lessons: { date: string }[],
) {
  if (!iso) return;
  const day = new Date(iso + "T12:00:00");
  if (Number.isNaN(day.getTime())) return;
  const dates = new Set(
    lessons
      .filter((l) => {
        const [d, m] = norm(l.date).split(" ");
        return (
          Number(d) === day.getDate() &&
          (m?.slice(0, 3) === monthNames[day.getMonth()] ||
            (day.getMonth() === 4 && m === "мая"))
        );
      })
      .map((l) => l.date),
  );
  return dates.size === 1 ? [...dates][0] : undefined;
}
export function matrix(
  data: ReturnType<typeof readJournal>,
  signal: AbortSignal,
  iso?: string,
  filter = "",
) {
  const box = el("section", "", "matrix"),
    heading = el("div", "", "matrix-heading"),
    identity = el("div", "", "subject-identity"),
    subjectLabel = el("div", "", "subject-label"),
    searchBar = el("div", "", "matrix-tools"),
    search = el("input"),
    scroll = el("div", "", "sheet"),
    table = el("table"),
    head = table.createTHead().insertRow();
  box.dataset.tone = subjectTone(data.subject);
  const swatch = el("span", "", "subject-swatch");
  identity.append(swatch);
  subjectLabel.append(
    el("strong", data.subject),
    el("small", data.group),
  );
  identity.append(subjectLabel);
  heading.append(identity, el("small", "Оценки и посещаемость по датам"));
  search.type = "search";
  search.value = filter;
  search.placeholder = "Найти студента по имени";
  search.setAttribute("aria-label", search.placeholder);
  searchBar.append(search);
  table.setAttribute("aria-label", data.group + " · " + data.subject);
  const selectedDate = journalDate(iso, data.lessons);
  let selectedHeader: HTMLTableCellElement | undefined;
  const actions = lessonTools(
    data,
    signal,
    async (canReplace, notice) => {
      const surfaces = [actions.box, search, scroll];
      for (const surface of surfaces) surface.inert = true;
      status.textContent = "Обновляется таблица журнала…";
      try {
        const fresh = (
          await request(
            { kind: "journal", group: data.group, subject: data.subject },
            signal,
          )
        ).journal;
        if (fresh && box.isConnected && canReplace()) {
          if (!notice && JSON.stringify(data) === JSON.stringify(fresh)) {
            draw();
            return;
          }
          const next = matrix(fresh, signal, iso, search.value);
          if (notice) {
            const feedback = el("p", notice, "save-result");
            feedback.setAttribute("role", "status");
            next.prepend(feedback);
          }
          box.replaceWith(next);
        }
      } catch {
        if (box.isConnected && canReplace())
          status.textContent =
            "Не удалось обновить журнал после закрытия формы. Откройте пару повторно.";
      } finally {
        for (const surface of surfaces) surface.inert = false;
      }
    },
    selectedDate,
    iso,
  );
  head.append(el("th", "Студент"));
  for (const l of data.lessons) {
    const th = el("th");
    const date = button(l.date, () => actions.edit({ date: l.date }));
    date.setAttribute("aria-label", "Открыть занятие " + l.date);
    if (l.date === selectedDate) {
      th.className = "lesson-date";
      selectedHeader ??= th;
    }
    th.append(date);
    th.scope = "col";
    th.title = [l.date, l.type, l.topic].filter(Boolean).join(" · ");
    if (l.type) th.append(el("small", l.type));
    head.append(th);
  }
  const body = table.createTBody(),
    status = el("p");
  status.setAttribute("role", "status");
  function draw() {
    body.replaceChildren();
    data.names.forEach((name, i) => {
      if (!norm(name).includes(norm(search.value))) return;
      const row = body.insertRow(),
        th = el("th", name);
      th.scope = "row";
      row.append(th);
      for (const l of data.lessons) {
        const cell = row.insertCell();
        const value = l.entries[i];
        const control = button("", () =>
          actions.quickInput({ date: l.date, student: name }),
        );
        control.className = "cell-edit";
        control.title = "Внести оценку или посещаемость";
        control.setAttribute(
          "aria-label",
          name +
            " · " +
            l.date +
            " · " +
            (value === "—" ? "Внести отметку" : value),
        );
        for (const [index, part] of value.split(" / ").entries()) {
          if (index) control.append(" / ");
          const chip = el("span", part, "mark-chip");
          if (/^[2-5]$/.test(part)) chip.classList.add("grade-" + part);
          else if (part.startsWith("Отсутствие") || /^нб$/i.test(part))
            chip.classList.add("absent");
          control.append(chip);
        }
        cell.append(control);
      }
    });
    status.textContent = body.rows.length
      ? data.lessons.length
        ? ""
        : "Нет занятий за этот период."
      : "Совпадений нет.";
  }
  search.oninput = draw;
  scroll.tabIndex = 0;
  scroll.append(table);
  box.append(actions.box, heading, searchBar, scroll, status);
  draw();
  if (selectedHeader)
    requestAnimationFrame(() => {
      if (!box.isConnected || !selectedHeader) return;
      const left =
        selectedHeader.getBoundingClientRect().left -
        head.cells[0].getBoundingClientRect().right;
      if (left > 0) scroll.scrollLeft += left;
    });
  return box;
}
export async function subjects(group: string, signal: AbortSignal) {
  if (location.pathname + location.hash === timetable)
    return [
      ...new Set(
        assignments(document)
          .filter((a) => a.group === groupKey(group))
          .map((a) => a.subject),
      ),
    ];
  return (await request({ kind: "subjects", group }, signal)).subjects || [];
}
export function inlineJournal(
  lesson: Lesson,
  details: HTMLDetailsElement,
  body: HTMLElement,
  signal: AbortSignal,
  iso: string,
) {
  let pending: AbortController | undefined;
  const close = () => pending?.abort();
  signal.addEventListener("abort", close, { once: true });
  async function load() {
    close();
    body.replaceChildren();
    if (!details.open || signal.aborted || !details.isConnected) return;
    const work = new AbortController();
    pending = work;
    body.textContent = "Открывается журнал…";
    try {
      const own = await subjects(lesson.group, work.signal);
      if (!own.some((s) => norm(s) === norm(lesson.title)))
        throw Error(
          "Этот предмет и подгруппа отсутствуют в загруженном расписании преподавателя.",
        );
      const data = (
        await request(
          { kind: "journal", group: lesson.group, subject: lesson.title },
          work.signal,
        )
      ).journal;
      if (data && !work.signal.aborted && details.isConnected)
        body.replaceChildren(matrix(data, work.signal, iso));
    } catch (e) {
      if (!work.signal.aborted)
        body.replaceChildren(
          el("p", e instanceof Error ? e.message : "Журнал недоступен."),
          button("Повторить", load),
        );
    }
  }
  details.ontoggle = load;
}
