import { key, shift, minutes, type Day, type Lesson } from "./model";
export const unavailable =
  "Эта неделя отсутствует в открытом расписании. Выберите период в оригинальном интерфейсе.";
function dayKey(day: Element): string | undefined {
  const label = day.querySelector(":scope > dt")?.textContent ?? "";
  const parse = (text: string) => {
    const m = text.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    return m ? new Date(+m[3], +m[2] - 1, +m[1], 12) : undefined;
  };
  const exact = parse(label);
  if (exact) return key(exact);
  if (day.classList.contains("today") && /сегодня/i.test(label)) {
    const days = Array.from(day.parentElement!.querySelectorAll(":scope > dl"));
    for (const [index, sibling] of days.entries()) {
      const date = parse(sibling.querySelector("dt")?.textContent ?? "");
      if (date) return key(shift(date, days.indexOf(day) - index));
    }
  }
}
export function readGroup(doc: Document, week: Date, group: string): Day[] {
  const expected = Array.from({ length: 7 }, (_, i) => key(shift(week, i)));
  const days = new Map<string, Day>();
  const invalid = () =>
    new Error(
      "Не удалось распознать расписание группы. Откройте оригинальный интерфейс.",
    );
  for (const day of doc.querySelectorAll(".schedule-lessons > .week > dl")) {
    const iso = dayKey(day);
    if (!iso || !expected.includes(iso)) continue;
    if (days.has(iso)) throw invalid();
    const lessons: Lesson[] = [];
    for (const event of day.querySelectorAll(":scope > dd > .event")) {
      const time = event
        .querySelector(".time")
        ?.textContent?.match(
          /([01]\d:[0-5]\d|2[0-3]:[0-5]\d)\s*[–—-]\s*([01]\d:[0-5]\d|2[0-3]:[0-5]\d)/,
        );
      const entries = event.querySelectorAll(":scope > .lessons > .lesson");
      if (!time || minutes(time[2]) <= minutes(time[1]) || !entries.length)
        throw invalid();
      for (const entry of entries) {
        const title = entry.querySelector(".subject")?.textContent?.trim();
        if (!title) throw invalid();
        const label =
          entry.querySelector(".group")?.textContent?.trim() || group;
        lessons.push({
          title,
          group: label,
          start: time[1],
          end: time[2],
          room: entry.querySelector(".classroom")?.textContent?.trim() || "—",
        });
      }
    }
    if (!lessons.length && !day.classList.contains("empty")) throw invalid();
    days.set(iso, { date: iso, lessons });
  }
  if (!expected.every((date) => days.has(date))) throw new Error(unavailable);
  return expected.map((date) => days.get(date)!);
}
