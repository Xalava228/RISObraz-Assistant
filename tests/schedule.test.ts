import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { monday, shift, key } from "../src/model";
import { readGroup } from "../src/read";
import { demoWeek } from "../src/fixtures";
const start = new Date(2026, 11, 28, 12);
function fixture() {
  const days = Array.from({ length: 7 }, (_, i) => {
    const iso = key(shift(start, i)).split("-").reverse().join(".");
    const event =
      '<dd><div class="event"><div class="time">1 - 2 09:40–11:10</div><div class="lessons"><div class="lesson"><span class="subject">Макет</span><span class="group">Группа X</span></div></div></div></dd>';
    return (
      '<dl class="' +
      (i === 1 ? "today" : i ? "empty" : "") +
      '"><dt>' +
      (i === 1 ? "Втсегодня" : iso) +
      "</dt>" +
      (!i || i === 1 ? event : "") +
      "</dl>"
    );
  }).join("");
  return new JSDOM(
    '<div class="schedule-lessons"><div class="week">' + days + "</div></div>",
  ).window.document;
}
test("Переход через Новый год и воскресенье", () => {
  assert.equal(key(monday(new Date(2027, 0, 3))), key(start));
  assert.equal(key(shift(start, 7)), "2027-01-04");
});
test("Дата «сегодня» берётся из контекста недели, группы и даты сохраняются", () => {
  const days = readGroup(fixture(), start, "Y");
  assert.equal(days[1].date, "2026-12-29");
  assert.equal(days[0].lessons[0].group, "Группа X");
  assert.equal(days[6].lessons.length, 0);
  assert.equal(days.length, 7);
});
test("Неполная разметка, повтор дня и отсутствующая неделя вызывают ошибку", () => {
  const doc = fixture();
  assert.throws(() => readGroup(doc, shift(start, 7), "X"));
  doc.querySelector(".week")!.append(doc.querySelector("dl")!.cloneNode(true));
  assert.throws(() => readGroup(doc, start, "X"));
  const broken = fixture();
  broken.querySelector(".subject")!.remove();
  assert.throws(() => readGroup(broken, start, "X"));
});
test("Искусственные списки относятся к своей группе", () => {
  const lessons = demoWeek(start).flatMap((d) => d.lessons);
  assert.ok(lessons.length > 0);
  for (const l of lessons)
    assert.ok(
      l.students!.every((s) => s.name.includes(l.group.slice(-1) + "–")),
    );
});
