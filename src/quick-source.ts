import { norm } from "./teacher";
import { journalMatches } from "./select-journal";
import type { JournalContext } from "./native";
import { until } from "./wait";
import { openSection, topicSelector, topicNumber } from "./ktp";

export function checkJournal(doc: Document, ctx: JournalContext) {
  if (
    doc.location.origin !== "https://prof.obramur.ru" ||
    doc.location.pathname + doc.location.hash !== ctx.path ||
    !journalMatches(doc, ctx.group, ctx.subject) ||
    norm(
      doc.querySelector(".gradebook-layout .toolbar .subject > dt")
        ?.textContent || "",
    ) !== norm(ctx.subject)
  )
    throw Error(
      "Изменились группа, предмет или преподаватель. Откройте пару заново.",
    );
}
export function columnFor(doc: Document, date: string) {
  const matches = Array.from(
    doc.querySelectorAll<HTMLElement>(
      ".gradebook-layout .gradebook > .viewport > .days > .lesson",
    ),
  ).filter(
    (c) =>
      norm(
        [
          c.querySelector(".head .day")?.textContent,
          c.querySelector(".head .month")?.textContent,
        ].join(" "),
      ) === norm(date),
  );
  if (matches.length !== 1)
    throw Error(
      "За эту дату занятие не определяется однозначно. Выберите пару в штатном журнале.",
    );
  return matches[0];
}
export function markCell(column: HTMLElement, student: string) {
  const rows = Array.from(
    column
      .closest(".viewport")
      ?.querySelectorAll(":scope > .students > .rowStudent") || [],
  );
  const found = rows.filter(
    (r) => norm(r.querySelector(".name")?.textContent || "") === norm(student),
  );
  const marks = column.querySelectorAll<HTMLElement>(":scope > .mark");
  if (found.length !== 1 || marks.length !== rows.length)
    throw Error("Строка студента не определяется однозначно.");
  const cell = marks[rows.indexOf(found[0])];
  if (
    !column.classList.contains("active") ||
    cell.matches(".disabled,[aria-disabled=true]") ||
    cell.getAttribute("x-ng-click") !== "editMarkSet(student, lesson)"
  )
    throw Error(
      "Для этой ячейки ввод недоступен. Проверьте, сформировано ли занятие.",
    );
  return cell;
}
export function markForm(doc: Document, student: string) {
  const forms = doc.querySelectorAll<HTMLFormElement>(
    '.child-window.visible form[name=formMarks][x-ng-submit="submit(formMarks)"]',
  );
  if (forms.length !== 1) return;
  const f = forms[0];
  if (
    norm(f.closest(".litebox")?.querySelector("h1")?.textContent || "") !==
    norm(student)
  )
    throw Error("В форме портала указан другой студент.");
  return f;
}
export type Activity = { name: string; type: string; hours: string };
const activitySelector =
  'li[x-ng-repeat="plannedLesson in gradebook.workingProgram.selectedTopic.lessons"]';
export function activitySource(
  doc: Document,
  code: string,
  activity: Activity,
) {
  const choice = doc.querySelector<HTMLSelectElement>(topicSelector);
  if (topicNumber(choice?.selectedOptions[0]?.text || "") !== code)
    throw Error("Портал сменил тему КТП.");
  const same = Array.from(
    doc.querySelectorAll<HTMLElement>(".panel-right " + activitySelector),
  ).filter(
    (e) =>
      norm(e.querySelector(".info span:not(.label)")?.textContent || "") ===
        norm(activity.name) &&
      norm(e.querySelector(".info .label")?.textContent || "") ===
        norm(activity.type),
  );
  if (
    same.length !== 1 ||
    !same[0].matches(".ui-draggable:not(.ui-draggable-disabled)") ||
    same[0].classList.contains("completed") ||
    norm(same[0].querySelector(".suffix")?.textContent || "") !==
      norm(activity.hours)
  )
    throw Error(
      "Работа изменилась, уже выдана или недоступна. Обновите список КТП.",
    );
  return same[0];
}

// The portal's draggable opens its lesson form. Saving that form is a separate action.
export function openPlannedForm(
  doc: Document,
  column: HTMLElement,
  source: HTMLElement,
) {
  if (
    !column.matches(".ui-droppable[x-ui-droppable]:not(.ui-droppable-disabled)")
  )
    throw Error("Портал не разрешает назначить работу на эту дату.");
  const win = doc.defaultView!;
  source.scrollIntoView({ block: "nearest", inline: "nearest" });
  column.scrollIntoView({ block: "nearest", inline: "center" });
  const src = source.getBoundingClientRect(),
    dst = column.getBoundingClientRect();
  const viewport = column.closest(".viewport")!.getBoundingClientRect();
  const names = column
    .closest(".viewport")!
    .querySelector(":scope > .students")!
    .getBoundingClientRect();
  const left = Math.max(0, dst.left, viewport.left + names.width),
    right = Math.min(win.innerWidth, dst.right, viewport.right);
  const top = Math.max(0, dst.top, viewport.top),
    bottom = Math.min(win.innerHeight, dst.bottom, viewport.bottom);
  if (!src.width || !src.height || right - left < 2 || bottom - top < 2)
    throw Error("Колонка занятия недоступна для выдачи КТП.");
  const x = (left + right) / 2,
    y = (top + bottom) / 2;
  if (!column.contains(doc.elementFromPoint(x, y)))
    throw Error("Колонку занятия перекрывает другое окно.");
  const mouse = (
    node: EventTarget,
    type: string,
    cx: number,
    cy: number,
    down: boolean,
  ) =>
    node.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: win,
        button: 0,
        buttons: down ? 1 : 0,
        clientX: cx,
        clientY: cy,
      }),
    );
  mouse(source, "mousedown", src.left + 4, src.top + 4, true);
  try {
    mouse(doc, "mousemove", src.left + 10, src.top + 4, true);
    mouse(doc, "mousemove", x, y, true);
    if (
      !column.matches(".drop") ||
      doc.querySelectorAll(".lesson.ui-droppable.drop").length !== 1
    )
      throw Error("Портал не подтвердил выбранную колонку КТП.");
  } catch (e) {
    mouse(doc, "mousemove", -50, -50, true);
    mouse(doc, "mouseup", -50, -50, false);
    throw e;
  }
  mouse(column, "mouseup", x, y, false);
}
export function plannedForm(doc: Document, activity: Activity) {
  const forms = doc.querySelectorAll<HTMLFormElement>(
    '.child-window.visible form[name=formLesson][x-ng-submit="submit(formLesson)"]',
  );
  if (forms.length !== 1) return;
  const form = forms[0];
  const rows = Array.from(
    form.querySelectorAll<HTMLElement>(
      'li[x-ng-repeat="plannedLesson in plannedLessons"]',
    ),
  ).filter(
    (r) =>
      norm(r.querySelector("data.text")?.textContent || "") ===
      norm(activity.name),
  );
  if (rows.length !== 1)
    throw Error(
      "В форме нет однозначного совпадения с выбранной работой. Откройте тему в штатном журнале.",
    );
  const hours = rows[0].querySelector<HTMLInputElement>(
    'input[name=duration][x-ng-model="plannedLesson.duration"]',
  );
  if (!hours || hours.disabled)
    throw Error("Часы этой работы недоступны для изменения.");
  return { form, hours };
}

export function markState(form: HTMLFormElement) {
  const value = (name: string) =>
    form.querySelector<HTMLInputElement | HTMLSelectElement>(
      '[name="' + name + '"]',
    )?.value ?? null;
  const tasks = Array.from(
    form.querySelectorAll(
      '.grade-list > li[x-ng-repeat="task in lesson.tasks"]',
    ),
    (row) => [
      row.querySelector("small")?.textContent?.trim(),
      row.querySelector(".td p")?.textContent?.trim(),
      row.querySelector<HTMLInputElement>(".grade-edit input[readonly]")
        ?.value ?? row.querySelector(".grade-edit dt")?.textContent?.trim(),
    ],
  );
  return JSON.stringify([
    value("absenceType"),
    value("absenceReason"),
    value("factHours"),
    tasks,
  ]);
}
export type IssuedWork = { name: string; hours: number };
export async function lessonState(
  doc: Document,
  date: string,
  guard: () => void,
) {
  guard();
  openSection(doc, "Занятие");
  const col = columnFor(doc, date);
  const head = col.querySelector<HTMLElement>(
    ':scope > .head[x-ng-click="selectLesson(lesson)"]',
  );
  if (!head) throw Error("Портал не подтвердил занятие.");
  head.click();
  await until(() => {
    guard();
    return col.matches(".selected") || undefined;
  });
  return Array.from(
    doc.querySelectorAll(
      '.panel-right li[x-ng-repeat="(thematicPlanLessonId, duration) in selectedLesson.plannedLessons"]',
    ),
    (row) => {
      const name = row.querySelector("data.text")?.textContent?.trim(),
        text = row.querySelector("data.suffix")?.textContent?.trim();
      const hours = text?.match(/^(\d+(?:[.,]\d+)?)\s*ч/);
      if (!name || !hours)
        throw Error("Не удалось сверить выданные часы занятия.");
      return { name, hours: Number(hours[1].replace(",", ".")) };
    },
  );
}
