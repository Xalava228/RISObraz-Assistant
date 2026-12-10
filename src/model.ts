export interface Student {
  name: string;
  grade: string;
  attendance: string;
}
export interface Lesson {
  title: string;
  group: string;
  room: string;
  start: string;
  end: string;
  students?: Student[];
  topic?: string;
}
export interface Day {
  date: string;
  lessons: Lesson[];
}
export type ReadWeek = (monday: Date) => Day[];
export function shift(date: Date, days: number) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    12,
  );
}
export function monday(date: Date) {
  return shift(date, -((date.getDay() + 6) % 7));
}
export function key(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function minutes(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
export function format(d: Date, options: Intl.DateTimeFormatOptions) {
  return d.toLocaleDateString("ru-RU", options);
}
