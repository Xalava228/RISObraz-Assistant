export function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function weekRange(today = new Date(), offset = 0, days = 14) {
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offset * 7);
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + days - 1);
  return { from: toIsoDate(monday), to: toIsoDate(sunday) };
}

export function shiftDay(iso, days) {
  const date = new Date(iso + "T12:00:00");
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

export function springYear(iso) {
  return Number(iso.slice(0, 4)) + (iso.slice(5) >= "09-01" ? 1 : 0);
}

export function semester(iso, startForYear) {
  const year = springYear(iso);
  const spring = startForYear(year);
  return iso < spring
    ? {from: `${year - 1}-09-01`, to: shiftDay(spring, -1)}
    : {from: spring, to: `${year}-08-31`};
}

// Weeks run Monday to Sunday. The week containing a semester start is week 1.
export function academicWeek(monday, startForYear) {
  const term = semester(shiftDay(monday, 6), startForYear);
  const firstMonday = weekRange(new Date(term.from + "T12:00:00"), 0, 7).from;
  return 1 + (Date.parse(monday) - Date.parse(firstMonday)) / 604800000;
}

export function datesBetween(from, to) {
  const start = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  const dates = [];
  for (let cursor = start; Number.isFinite(cursor.valueOf()) && cursor <= end; cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1)) {
    dates.push(toIsoDate(cursor));
  }
  return dates;
}

export function formatWeekCaption(from, to) {
  const start = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  return new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",year:"numeric"}).formatRange(start,end);
}
