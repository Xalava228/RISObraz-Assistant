import type { Result } from "./reader";
import { el } from "./components";
import {
  openSection,
  selectTopic,
  topicSelector,
  topicNumber,
  type Topic,
} from "./ktp";
import {
  activitySource,
  columnFor,
  lessonState,
  markCell,
  markForm,
  markState,
  openPlannedForm,
  plannedForm,
  type Activity,
} from "./quick-source";
import {
  field,
  markFields,
  numberField,
  setValue,
  visible,
} from "./quick-fields";
import { until } from "./wait";

interface FormContext {
  doc: Document;
  date: string;
  fields: HTMLElement;
  guard: () => void;
  changed: () => void;
}
export interface Draft {
  form: HTMLFormElement;
  current: () => boolean;
  canSave: () => boolean;
  matchesInitial: (entry: Result) => boolean;
  snapshot: () => (entry: Result) => boolean;
}

export async function gradeDraft(
  { doc, date, fields, guard, changed }: FormContext,
  student: string,
): Promise<Draft> {
  const cell = markCell(columnFor(doc, date), student);
  cell.click();
  const form = await until(
    () => {
      guard();
      return markForm(doc, student);
    },
    6500,
    () =>
      "RISОбраз не открыл форму этой ячейки. Проверьте права и дату занятия.",
  );
  const initial = markState(form);
  await markFields(form, fields, changed);
  return {
    form,
    current: () =>
      markForm(doc, student) === form &&
      markCell(columnFor(doc, date), student) === cell,
    canSave: () => markState(form) !== initial,
    matchesInitial: (entry) => entry.marks === initial,
    snapshot: () => {
      const want = markState(form);
      return (entry) => entry.marks === want;
    },
  };
}
export async function topicDraft(
  { doc, date, fields, guard, changed }: FormContext,
  topic: Topic,
  activity: Activity,
): Promise<Draft> {
  const initial = await lessonState(doc, date, guard);
  if (initial.some((w) => w.name === activity.name))
    throw Error(
      "Эта работа уже назначена на выбранную дату. Изменить часы можно в штатном журнале.",
    );
  openSection(doc, "Темы КТП");
  await until(() => {
    guard();
    return (
      Array.from(
        doc.querySelectorAll<HTMLOptionElement>(topicSelector + " option"),
      ).some((o) => topicNumber(o.text) === topic.code) || undefined
    );
  });
  selectTopic(doc, topic.code);
  const src = activitySource(doc, topic.code, activity);
  const column = columnFor(doc, date);
  openPlannedForm(doc, column, src);
  const { form, hours } = await until(
    () => {
      guard();
      return plannedForm(doc, activity);
    },
    6500,
    () =>
      "Портал не открыл форму выдачи. Проверьте доступные часы занятия в штатном журнале.",
  );
  fields.append(
    el("p", [activity.type, activity.name].filter(Boolean).join(" · ")),
    numberField("Часы этой работы", hours, changed),
  );
  const due = form.querySelector<HTMLInputElement>(
    "input[name=completionDate]",
  );
  if (due && visible(due) && !due.disabled) {
    const copy = el("input");
    copy.value = due.value;
    copy.placeholder = "ДД.ММ.ГГГГ";
    copy.oninput = () => {
      setValue(due, copy.value);
      due.dispatchEvent(new Event("change", { bubbles: true }));
      changed();
    };
    fields.append(field("Срок выполнения задания", copy));
  }
  return {
    form,
    current: () =>
      plannedForm(doc, activity)?.form === form &&
      columnFor(doc, date) === column,
    canSave: () =>
      hours.validity.valid &&
      hours.valueAsNumber > 0 &&
      (!due || !visible(due) || due.validity.valid),
    matchesInitial: (entry) =>
      JSON.stringify(entry.issued) === JSON.stringify(initial),
    snapshot: () => {
      const want = hours.valueAsNumber;
      return (entry) =>
        entry.issued?.filter(
          (w) => w.name === activity.name && w.hours === want,
        ).length === 1;
    },
  };
}
