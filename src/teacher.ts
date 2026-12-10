export const timetable = "/schedule/#/timetable/teacher/336";
export const teacher = "Крахмалёв Богдан Романович";
export const norm = (value: string) =>
  value.replace(/\s+/g, " ").trim().toLocaleLowerCase("ru").replace(/ё/g, "е");
const subgroup =
  /(?:\(\s*(?:подгруппа\s*)?(\d+)\s*(?:подгруппа|подгр\.?|п\/г|пг)?\s*\)|(?:^|\s|\/)\s*(\d+)\s*(?:подгруппа|подгр\.?|п\/г|пг))\s*$/u;
export const subjectBase = (value: string) =>
  norm(value).replace(subgroup, "").trim();
export const groupKey = (value: string) =>
  norm(value)
    .replace(/^(?:журнал группы|группа|гр\.)\s+/, "")
    .replace(subgroup, "")
    .trim();
export function subgroupNumber(value: string) {
  const match = norm(value).match(subgroup);
  return match?.[1] || match?.[2];
}
export function ownSubject(own: string[], selected: string) {
  return (
    own.find((s) => norm(s) === norm(selected)) ||
    (own.length === 1 ? own[0] : undefined)
  );
}
export function assignments(doc: Document) {
  if (
    norm(doc.querySelector(".timetable h2")?.textContent || "") !==
    norm(teacher)
  )
    throw Error("Портал не подтвердил расписание преподавателя.");
  return [...doc.querySelectorAll(".schedule-lessons .lesson")]
    .map((e) => ({
      group: groupKey(e.querySelector(".group")?.textContent || ""),
      subject: (e.querySelector(".subject")?.textContent || "").trim(),
    }))
    .filter((x) => x.group && x.subject);
}

export function journalTeacher(doc: Document) {
  return [...doc.querySelectorAll(".gradebook-teacher span")].some((e) =>
    /(?:^|[^а-я])крахмалев\s+(?:б\.\s*р\.|богдан\s+романович)(?:$|[^а-я])/u.test(
      norm(e.textContent || ""),
    ),
  );
}
