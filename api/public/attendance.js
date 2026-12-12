import { create, displayName } from "./ui.js";

// Keep the numbers stable. НБ opens the picker and is never sent as a reason.
export const attendanceOptions = [
  { key: "1", value: "IsAbsentByNotValidReason", code: "НП", label: "Без уважительной причины" },
  { key: "2", value: "IsAbsentByValidReason", code: "УП", label: "Уважительная причина" },
  { key: "3", value: "SickLeave", code: "Б", label: "Болел" },
  { key: "4", value: "IsLate", code: "О", label: "Опоздал" },
];

export function absenceLabel(value) {
  const text = String(value ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (text.includes("sick")) return "Б";
  if (text.includes("islate") || text === "late") return "О";
  if (text === "нп" || text.includes("unexcused") || text.includes("notvalid") || text.includes("withoutreason")) return "НП";
  if (text.includes("validreason") || text.includes("excused")) return "УП";
  if (text.includes("absent") || text === "нб") return "НБ";
  return String(value ?? "Отсутствие");
}

export function absenceClass(value) {
  return absenceLabel(value) === "НП" ? "absence-badge absence-unexcused" : "absence-badge";
}

export function plainKey(event) {
  return !event.defaultPrevented && !event.repeat && !event.isComposing &&
    !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
}

export function isAttendanceKey(event) {
  return plainKey(event) && /^[нn]$/i.test(event.key);
}

export function pickAttendance(student, lessonLabel, save, edit) {
  const dialog = create("dialog", "grade-dialog attendance-picker");
  dialog.setAttribute("aria-label", "Быстрая отметка посещаемости");
  const title = create("h2", "", "Посещаемость");
  title.tabIndex = -1;
  title.autofocus = true;
  dialog.append(title, create("p", "dialog-subtitle", displayName(student) + " · " + lessonLabel),
    create("p", "dialog-hint", "Выберите причину или нажмите 1–4. Отметка сразу сохранится в журнале."));
  function choose(option) {
    if (!dialog.open) return;
    dialog.close();
    save(option.value);
  }
  for (const option of attendanceOptions) {
    const button = create("button", "attendance-choice");
    button.setAttribute("aria-keyshortcuts", option.key);
    const key = create("kbd", "", option.key);
    key.setAttribute("aria-hidden", "true");
    button.append(create("span", "mark-badge " + absenceClass(option.value), option.code),
      create("span", "", option.label), key);
    button.onclick = () => choose(option);
    dialog.append(button);
  }
  dialog.onkeydown = event => {
    if (!plainKey(event)) return;
    const option = attendanceOptions.find(item => item.key === event.key);
    if (!option) return;
    event.preventDefault();
    choose(option);
  };
  const actions = create("div", "dialog-actions");
  const details = create("button", "secondary-button", "Редактор");
  details.onclick = () => { dialog.close(); edit(); };
  const cancel = create("button", "secondary-button", "Отмена");
  cancel.onclick = () => dialog.close();
  actions.append(details, cancel);
  dialog.append(actions);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
