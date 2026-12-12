import { confirmedWrite } from "./confirmed-write.mjs";
import { isDeepStrictEqual as equal } from "node:util";
import { PortalError } from "./portal-client.mjs";
import { cellView } from "./workspace-data.mjs";

const pending = new Set();
const conflict = () => new PortalError("Данные изменились. Откройте журнал заново.", 409);
function only(list, id) {
  const found = Array.isArray(list) ? list.filter(x => x?.id === id) : [];
  if (found.length !== 1) throw conflict();
  return found[0];
}
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
export async function saveGrade(client, input, {includeJournal = false} = {}) {
  const {group, entry, subject, lesson, student, task, value, expected, date, title} = input ?? {};
  const attendance = input?.kind === "attendance";
  if (![group, entry, subject, lesson, student, ...(attendance ? [] : [task])].every(x => Number.isSafeInteger(x) && x > 0) ||
      !(attendance ? [null,"IsLate","IsAbsentByValidReason","IsAbsentByNotValidReason","SickLeave"] : ["Two","Three","Four","Five"]).includes(value) || typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || (!attendance && typeof title !== "string") || (attendance && (typeof input.reason !== "string" || input.reason.length > 500)) ||
      !(expected === null || record(expected))) throw new PortalError("Проверьте выбранное задание и оценку.", 400);
  const key = [entry, subject, lesson, student].join("/");
  if (pending.has(key)) throw new PortalError("Эта ячейка уже сохраняется.", 409);
  pending.add(key);
  try {
    const term = only(await client.getGroupEntries(group), entry);
    if (only(term.scheduleSubjects, subject)[attendance ? "isAttendanceEditable" : "editable"] !== true)
      throw new PortalError("Редактирование этого предмета недоступно.", 403);
    let journal;
    const read = async () => {
      journal = await client.getSubjectJournal(entry, subject);
      const person = only(journal.students, student);
      const column = only(journal.lessons, lesson);
      const assignment = attendance ? null : only(column.tasks, task);
      if (String(column.date).slice(0,10) !== date || (assignment && (assignment.topic || assignment.name || assignment.title || "") !== title) ||
          (person.startDate !== null && (!person.startDate || date < String(person.startDate).slice(0,10))) ||
          (person.endDate && date >= String(person.endDate).slice(0,10)) || (column.markSets != null && !record(column.markSets))) throw conflict();
      return column.markSets?.[student] ?? null;
    };
    const before = await read();
    if ((before !== null && before.marks != null && !record(before.marks)) || !equal(cellView(before), expected)) throw conflict();
    const confirmed = () => includeJournal ? {verified:true, journal} : {verified:true};
    const payload = { marks: structuredClone(before?.marks ?? {}), absenceType: before?.absenceType ?? null, absenceReason: before?.absenceReason ?? null };
    if (attendance) {
      payload.absenceType = value;
      payload.absenceReason = value ? input.reason.trim() || null : null;
      if ((before?.absenceType ?? null) === value && (before?.absenceReason || null) === payload.absenceReason) return confirmed();
    } else {
      const old = payload.marks[task];
      if (old != null && !record(old)) throw conflict();
      if (old?.value === value) return confirmed();
      payload.marks[task] = {...(old || {isRequired:false}), value};
    }
    return await confirmedWrite(
      () => client.setStudentMarks(entry, subject, lesson, student, payload),
      async () => {
        const after = await read();
        // Compare journal values; RIS may omit null fields or attach metadata.
        const ok = attendance
          ? (after?.absenceType ?? null) === value && (after?.absenceReason || null) === payload.absenceReason &&
            Object.entries(payload.marks).every(([id, mark]) => (mark?.value ?? null) === (after?.marks?.[id]?.value ?? null))
          : after?.marks?.[task]?.value === value &&
            (after?.absenceType ?? null) === payload.absenceType && (after?.absenceReason || null) === (payload.absenceReason || null);
        return ok && confirmed();
      },
      "Сохранение не подтверждено. Перечитайте журнал перед повтором."
    );
  } finally { pending.delete(key); }
}
