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
      const name = activity.name || activity.topic || activity.title || "Работа без названия";
      return [{activity, name, key, heading, code, remaining, used}];
    });
  });
}
