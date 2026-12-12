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

export function isoWeek(monday) {
  const thursday = new Date(`${monday}T00:00:00Z`);
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.valueOf() - yearStart) / (7 * 86400000)) + 1;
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
