import { shiftDay } from "./calendar.js";

export function scheduleDays(raw) {
  const days = Array.isArray(raw?.days) ? raw.days : raw?.data?.days;
  return Array.isArray(days) ? days : null;
}

export function timetableGroupIds(data, from, to) {
  const days = scheduleDays(data);
  if (!days) throw new Error("Портал не вернул расписание преподавателя.");
  const ids = new Set();
  for (const day of days) {
    const date = scheduleDayDate(day);
    if (date < from || date > to) continue;
    for (const event of day.lessons ?? []) {
      for (const lesson of event?.lessons ?? []) {
        const id = lesson?.studentGroup?.id ?? lesson?.studentGroupId ?? lesson?.group?.id;
        if (id && /^\d+$/.test(String(id))) ids.add(String(id));
      }
    }
  }
  return ids;
}

// Two workers leave room in the session queue for an open journal and writes.
export async function teachingGroups(request, {teacher, from, to}, current) {
  const ids = new Set();
  let next = from;
  let stopped = false;
  async function worker() {
    try {
      while (!stopped && next <= to && current()) {
        const start = next;
        const last = shiftDay(start, 30);
        const end = last < to ? last : to;
        next = shiftDay(end, 1);
        const params = new URLSearchParams({teacherId: teacher, from: start, to: end, view: "groups"});
        const data = await request("/api/schedule/timetable?" + params);
        if (stopped || !current()) return;
        const values = Array.isArray(data?.groupIds) ? data.groupIds : timetableGroupIds(data, start, end);
        for (const id of values) ids.add(String(id));
      }
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  await Promise.all([worker(), worker()]);
  return ids;
}

export function scheduleDayDate(entry) {
  return String(entry?.date || entry?.day || "").slice(0, 10);
}

// The portal numbers academic hours, including gaps before a teacher's first class.
export function pairLabel(event) {
  const range = /^(\d+)(?:\s*[-–—]\s*(\d+))?$/.exec(String(event?.ring ?? "").trim());
  if (!range) return "";
  const first = Number(range[1]);
  const length = Number(event.duration ?? 1);
  const last = range[2] ? Number(range[2]) : first + length - 1;
  if (!Number.isSafeInteger(first) || first < 1 || !Number.isSafeInteger(last) || last < first) return "";
  const start = Math.ceil(first / 2);
  const end = Math.ceil(last / 2);
  return start === end ? start + "-я пара" : "Пары " + start + "–" + end;
}

export function firstTeachingDay(data, from, to) {
  const days = (scheduleDays(data) ?? []).filter(entry => {
    const date = scheduleDayDate(entry);
    return date >= from && date <= to && Array.isArray(entry.lessons) &&
      entry.lessons.some(event => Array.isArray(event?.lessons) && event.lessons.some(Boolean));
  });
  return days.sort((a,b) => scheduleDayDate(a).localeCompare(scheduleDayDate(b)))[0];
}

// Keep the visible period and the next-lesson lookup together. Each workspace
// owns its cache, so a response never crosses a login or teacher change.
export function createTimetable(request, now = Date.now) {
  const periods = new Map();
  function read(teacher, from, to) {
    const path = "/api/schedule/timetable?teacherId=" + encodeURIComponent(teacher) + "&from=" + from + "&to=" + to;
    const cached = periods.get(path);
    if (cached && cached.expires > now()) return cached.promise;

    periods.delete(path);
    if (periods.size >= 3) periods.delete(periods.keys().next().value);
    const entry = { expires: Infinity };
    entry.promise = request(path).then(data => {
      if (!scheduleDays(data)) throw new Error("Портал не вернул расписание.");
      entry.expires = now() + 30000;
      return data;
    }).catch(error => {
      if (periods.get(path) === entry) periods.delete(path);
      throw error;
    });
    periods.set(path, entry);
    return entry.promise;
  }
  return { read, clear: () => periods.clear() };
}
