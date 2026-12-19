import { unwrapArray } from "./ui.js";

export function flattenSubjects(raw) {
  const entries = unwrapArray(raw, ["entries", "terms", "studentGroupEntries"]);
  const subjects = [];
  for (const entry of entries) {
    const nested = entry?.scheduleSubjects || entry?.subjects || [];
    if (Array.isArray(nested)) {
      for (const subject of nested) subjects.push({ ...subject, _term: entry, _entryId: entry.id });
    }
  }
  return subjects;
}

export function matchJournal(raw, subjectId, date) {
  const matches = flattenSubjects(raw).filter(subject => {
    const start = String(subject._term?.startDate || "").slice(0, 10);
    const end = String(subject._term?.endDate || "").slice(0, 10);
    return subject._entryId && String(subject.id ?? subject.scheduleSubjectId) === String(subjectId) &&
      date && start && end && date >= start && date <= end;
  });
  if (matches.length === 1) return {subject: matches[0]};
  return matches.length
    ? {status: 409, message:"Для этой пары найдено несколько подходящих периодов. Выберите период в списке журнала группы."}
    : {status: 404, message:"Для этой пары не найден предмет в журнале группы."};
}
