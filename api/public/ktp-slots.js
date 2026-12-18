import { displayName, normalizeName } from "./ui.js";

const id = x => Number.isSafeInteger(x) && x > 0;
export const day = l => String(l?.date || "").slice(0,10);
export function lessonKey(l) {
  if (id(l.id)) return "lesson/" + l.id;
  return id(l.scheduleLessonId) ? "pair/" + l.scheduleLessonId : "date/" + day(l);
}
export function availableSlots(lessons, activity) {
  // Count each kind of identifier once, including already formed lessons.
  const counts = new Map();
  for (const lesson of lessons) {
    const keys = ["date/" + day(lesson)];
    if (id(lesson.id)) keys.push("lesson/" + lesson.id);
    if (id(lesson.scheduleLessonId)) keys.push("pair/" + lesson.scheduleLessonId);
    for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return lessons.flatMap(l => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day(l)) || l.name?.trim() || (l.id != null && l.id !== 0 && !id(l.id))) return [];
    if (counts.get(lessonKey(l)) !== 1) return [];
    if (!id(l.id) && Object.keys(l.plannedLessons || {}).length) return [];
    const assigned = Object.values(l.plannedLessons || {});
    if (!Number.isFinite(l.duration) || assigned.some(x=>!Number.isFinite(x)||x<0) || l.plannedLessons?.[activity]>0) return [];
    const free = l.duration-assigned.reduce((a,b)=>a+b,0);
    return free >= 1 ? [{l,free,key:lessonKey(l)}] : [];
  }).sort((a,b)=>day(a.l).localeCompare(day(b.l)) || (a.l.scheduleLessonId || a.l.id || 0)-(b.l.scheduleLessonId || b.l.id || 0));
}
export function suggestSlot(slots,lessons,pairDate) {
  const last = lessons.filter(l=>l.id && (l.name || Object.values(l.plannedLessons || {}).some(h=>h>0))).map(day).sort().at(-1);
  const target = pairDate || last || "";
  const future = slots.filter(x=>day(x.l)>=target);
  const candidate = future.find(x=>!Object.values(x.l.plannedLessons || {}).some(h=>h>0) && !x.l.tasks?.length) || future[0];
  return candidate && slots.filter(x=>day(x.l)===day(candidate.l)).length===1 ? candidate : null;
}

export function topicCode(topic, index) {
  return (topic.sectionIndex != null && topic.index != null ? topic.sectionIndex + "." + topic.index : "") ||
    topic.code || topic.number || topic.topicNumber || String(index + 1);
}

// A local roster filter changes the students on screen, never the kind of journal.
export function courseInfo(subject) {
  const name = normalizeName(displayName(subject, ""));
  const suffix = name.match(/\s*(?:\/|\(|,|\s)\s*(?:(\d+)(?:-?я)?\s*подгр(?:уппа)?\.?|подгр(?:уппа)?\.?\s*№?\s*(\d+))\s*\)?$/u);
  const branch = normalizeName(subject.subgroup?.name ?? subject.subgroupNumber);
  const explicit = /^(?:подгр(?:уппа)?\.?\s*)?№?\s*(\d+)(?:-?я)?(?:\s*подгр(?:уппа)?\.?)?$/.exec(branch);
  return {
    id: Number(subject.id ?? subject.scheduleSubjectId),
    name: suffix ? name.slice(0, suffix.index).trim() : name,
    number: Number(suffix?.[1] || suffix?.[2] || explicit?.[1]) || null,
  };
}

export function scheduledSubgroup(lesson) {
  const subject = lesson.scheduleSubject || lesson.subject || {};
  return courseInfo(subject).number || courseInfo(lesson).number;
}

const practiceTypes = new Set(["practice", "practical", "practicalwork", "practicaltraining",
  "laboratory", "laboratorywork", "laboratorypracticalwork"]);
// Cyrillic letters are not word characters for JavaScript's \b. In particular
// "ПР №3" and "Л.П.Р.5" are labels, while "проект" and "применение" are not.
const practical = /(?:^|[^\p{L}])(?:л[. /-]*п[. /-]*[рз]|[лп][. /-]*[рз]|практ\.|лаб\.|практика|практикум|(?:лабораторно[- ]?)?(?:практическ|лабораторн)(?:ая|ое|ые|ых)\s+(?:работ|заняти)\p{L}*)(?!\p{L})/iu;
export function isPractical(work, topic) {
  const type = normalizeName(work.type).replace(/[\s_-]/g, "");
  const text = [work.name, work.title, work.topic, work.content, work.description].filter(Boolean).join(" ");
  if (practiceTypes.has(type) || practical.test(work.type) || practical.test(text)) return true;
  if (type === "lecture" || /^(лекция|теория)(?!\p{L})/iu.test(text)) return false;
  return practical.test(topic?.name || topic?.title || topic?.content || "");
}

export function topicsForCourse(topics, subgroup) {
  if (!Array.isArray(topics)) return [];
  return topics.flatMap((topic, index) => {
    const works = Array.isArray(topic.lessons) ? topic.lessons : [];
    const lessons = works.filter(work => isPractical(work, topic) === subgroup);
    if (works.length ? !lessons.length : isPractical({}, topic) !== subgroup) return [];
    // Keep the original fallback number even when earlier topics were filtered out.
    return [{...topic, code: topicCode(topic, index), lessons}];
  });
}

export function remainingWorks(topics, issued) {
  return topics.flatMap((topic, index) => {
    const title = topic.title || topic.name || "";
    const code = topicCode(topic, index);
    const heading = /^тема\s+\d/i.test(title) ? title : ["Тема " + code, title].filter(Boolean).join(" · ");
    return (topic.lessons || []).flatMap(activity => {
      const key = String(activity.id);
      const used = issued.get(key) || 0;
      const remaining = Number(activity.duration) - used;
      if (!id(Number(activity.id)) || !Number.isFinite(remaining) || remaining <= 0) return [];
      const name = activity.name || activity.topic || activity.content || activity.description || activity.title || "Работа без названия";
      return [{activity, name, key, heading, code, remaining, used}];
    });
  });
}
