import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { columnFor, markCell, markForm } from "../src/quick-source";
import { confirmDate } from "../src/quick-fields";
const cell =
  '<ins class="mark" x-ng-click="editMarkSet(student, lesson)"></ins>';
const column =
  '<div class="lesson active"><div class="head"><span class="day">2</span><span class="month">мая</span></div>' +
  cell +
  "</div>";
function grid(cols: string) {
  return new JSDOM(
    '<div class="gradebook-layout"><div class="gradebook"><div class="viewport"><div class="students"><div class="rowStudent"><span class="name">Тест А</span></div></div><div class="days">' +
      cols +
      "</div></div></div></div>",
  ).window.document;
}
test("Быстрый ввод не выбирает занятие при совпадающих датах", () => {
  const doc = grid(column + column);
  assert.throws(() => columnFor(doc, "2 мая"), /однозначно/);
});
test("Быстрый ввод учитывает формирование занятия и доступность ячейки", () => {
  const col = columnFor(grid(column), "2 мая");
  assert.ok(markCell(col, "Тест А"));
  col.querySelector(".mark")!.classList.add("disabled");
  assert.throws(() => markCell(col, "Тест А"), /недоступен/);
  col.classList.remove("active");
  col.querySelector(".mark")!.classList.remove("disabled");
  assert.throws(() => markCell(col, "Тест А"), /сформировано/);
});
test("Перед записью сверяются имя студента и полный год занятия", () => {
  const doc = new JSDOM(
    '<section class="child-window visible"><div class="litebox"><h1>Тест А</h1><aside class="huge">2 мая 2026 г.</aside><form name="formMarks" x-ng-submit="submit(formMarks)"></form></div></section>',
  ).window.document;
  assert.throws(() => markForm(doc, "Тест Б"), /другой студент/);
  const form = markForm(doc, "Тест А")!;
  assert.equal(confirmDate(form, "2 мая", "2026-05-02"), "2 мая 2026 г.");
  assert.throws(() => confirmDate(form, "2 мая", "2025-05-02"), /Дата/);
});
