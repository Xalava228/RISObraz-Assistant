import { shift, key, type ReadWeek, type Lesson } from "./model";
const subjects = [
  "Проектирование интерфейсов",
  "Основы алгоритмизации",
  "Компьютерная графика",
  "Практикум по разработке",
];
const topics = [
  "Интервью с пользователем",
  "Условные операторы",
  "Композиция плаката",
  "Структура приложения",
];
export const demoWeek: ReadWeek = (week) =>
  Array.from({ length: 7 }, (_, i) => {
    const lessons: Lesson[] = Array.from(
      { length: [2, 1, 2, 1, 2, 0, 0][i] },
      (_, j) => {
        const slot = (i + j) % 4,
          group = (slot % 2) + 1;
        return {
          title: subjects[slot],
          topic: topics[slot],
          group: "Демо-группа " + group,
          room: String(210 + slot),
          start: j ? "11:20" : "09:40",
          end: j ? "12:50" : "11:10",
          students: Array.from({ length: 5 }, (_, k) => ({
            name: "Учащийся " + group + "–" + (k + 1),
            grade: ["5", "4", "—"][(i + j + k) % 3],
            attendance: k === 3 ? "Отсутствовал" : "Присутствовал",
          })),
        };
      },
    );
    return { date: key(shift(week, i)), lessons };
  });
