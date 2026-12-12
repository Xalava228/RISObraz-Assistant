export function scheduleDays(raw) {
  const days = Array.isArray(raw?.days) ? raw.days : raw?.data?.days;
  return Array.isArray(days) ? days : null;
}

export function scheduleDayDate(entry) {
  return String(entry?.date || entry?.day || "").slice(0, 10);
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
