const id = x => Number.isSafeInteger(x) && x > 0;
export const day = l => String(l?.date || "").slice(0,10);
export function lessonKey(l) {
  if (id(l.id)) return "lesson/" + l.id;
  return id(l.scheduleLessonId) ? "pair/" + l.scheduleLessonId : "date/" + day(l);
}
export function availableSlots(lessons, activity) {
  return lessons.flatMap(l => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day(l)) || l.name?.trim() || (l.id != null && l.id !== 0 && !id(l.id))) return [];
    if (!id(l.id)) {
      const peers = lessons.filter(x => id(l.scheduleLessonId) ? x.scheduleLessonId === l.scheduleLessonId : day(x) === day(l));
      if (peers.length !== 1 || Object.keys(l.plannedLessons || {}).length) return [];
    } else if (lessons.filter(x=>x.id === l.id).length !== 1) return [];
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
