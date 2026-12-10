import test from "node:test";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { key, monday, shift } from "../src/model";

const months = [
  "янв.",
  "фев.",
  "мар.",
  "апр.",
  "май",
  "июн.",
  "июл.",
  "авг.",
  "сен.",
  "окт.",
  "ноя.",
  "дек.",
];

test("Пара из расписания открывает нужную дату журнала, а совпадение дат объясняется", async () => {
  const extension = resolve("dist");
  const start = monday(new Date());
  const day = (i: number, lessons = "") =>
    '<dl class="' +
    (lessons ? "" : "empty") +
    '"><dt>' +
    key(shift(start, i)).split("-").reverse().join(".") +
    "</dt>" +
    (lessons ? "<dd>" + lessons + "</dd>" : "") +
    "</dl>";
  const event = (time: string, group: string, subject: string) =>
    '<div class="event"><div class="time">' +
    time +
    '</div><div class="lessons"><div class="lesson"><span class="group">гр. ' +
    group +
    '</span><span class="subject">' +
    subject +
    "</span></div></div></div>";
  const schedule =
    '<div class="timetable"><h2>Крахмалёв Богдан Романович</h2><div class="schedule-lessons"><div class="week">' +
    day(
      0,
      event("09:00–10:30", "A", "Предмет A") +
        event("11:00–12:30", "B", "Предмет B"),
    ) +
    Array.from({ length: 6 }, (_, i) => day(i + 1)).join("") +
    "</div></div></div>";
  const column = (mark: string) =>
    '<div class="lesson"><div class="head" x-ng-click="selectLesson(lesson)"><div class="date"><span class="day">' +
    start.getDate() +
    '</span><span class="month">' +
    months[start.getMonth()] +
    '</span></div></div><div class="mark"><mark>' +
    mark +
    "</mark></div></div>";
  const journal = (group: string, subject: string, columns: string) =>
    "<h1>Журнал группы " +
    group +
    '</h1><div class="gradebook-layout"><div class="toolbar"><dl class="subject"><dt>' +
    subject +
    '</dt><dd></dd></dl><div class="gradebook-teacher"><span>Крахмалёв Б.Р.</span></div></div><div class="gradebook"><div class="viewport"><div class="students"><div class="rowStudent"><span class="name">Тест А</span></div></div><div class="days">' +
    columns +
    "</div></div></div></div>";
  const catalog =
    '<a href="#/gradebook/111">Группа A</a><a href="#/gradebook/222">Группа B</a>';
  const one =
    journal(
      "A",
      "Предмет A",
      column("4").replace(
        "</mark></div>",
        "</mark></div><div class='mark'></div>",
      ),
    ).replace(
      '</span></div></div><div class="days">',
      "</span></div><div class='rowStudent'><span class='name'>Тест Б</span></div></div><div class='days'>",
    ) +
    '<form hidden id="edit-mark"><label>Оценка<select name="grade"><option>2</option><option>5</option></select></label><label>НБ<input type="checkbox" name="absent"></label><button>Сохранить</button></form>';
  const two = journal("B", "Предмет B", column("4") + column("5"));
  const spa =
    "<style>.lesson > .mark{min-height:28px}</style><body><script>const catalog=" +
    JSON.stringify(catalog) +
    ";const one=" +
    JSON.stringify(one) +
    ";const two=" +
    JSON.stringify(two) +
    `;
      function render() {
        document.body.innerHTML = location.hash === "#/gradebook/111" ? one : location.hash === "#/gradebook/222" ? two : catalog;
        document.querySelectorAll("[x-ng-click]").forEach(h => h.onclick = () => { h.dataset.opened = "1" });
        const form = document.querySelector("#edit-mark");
        if (!form) return;
        const cells = [...document.querySelectorAll(".lesson > .mark")];
        function paint(cell, value) {
          cell.replaceChildren();
          if(value.absent) {
            const absent=document.createElement("absence");
            absent.textContent="НБ";
            cell.append(absent);
          }
          const mark=document.createElement("mark");
          mark.textContent=value.grade;
          cell.append(mark);
        }
        cells.forEach((cell, index) => {
          const saved=localStorage.getItem("test-mark-"+index);
          if(saved) paint(cell, JSON.parse(saved));
          cell.onclick=() => {
            form.hidden=false;
            form.onsubmit=e=>{
              e.preventDefault();
              const value={grade:form.elements.grade.value, absent:form.elements.absent.checked};
              localStorage.setItem("test-mark-"+index,JSON.stringify(value));
              paint(cell,value);
              form.hidden=true;
            };
          };
        });
      }
      onhashchange=render;
      render();
    </script>`;
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
    headless: true,
  });
  try {
    ctx.setDefaultTimeout(9000);
    await ctx.route("https://prof.obramur.ru/**", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: route.request().url().includes("/schedule/") ? schedule : spa,
      }),
    );
    const page = await ctx.newPage();
    await page.goto("https://prof.obramur.ru/schedule/#/timetable/teacher/336");
    await expect(page.locator(".card")).toHaveCount(2);
    const first = page.locator(".card").filter({ hasText: "Предмет A" });
    await first.locator("summary").click();
    await expect(first.locator(".sheet tbody tr")).toHaveCount(2);
    const target = first.getByRole("button", { name: /^Тест Б ·/ });
    await target.click();
    await first
      .getByRole("button", { name: "Открыть в штатном журнале" })
      .click();
    const frame = first.frameLocator(".native-panel iframe");
    const cells = frame.locator(".days .lesson > .mark");
    await expect(cells.nth(1)).toHaveAttribute("tabindex", "-1");
    await expect(cells.nth(0)).not.toHaveAttribute("tabindex", "-1");
    await expect(frame.locator("#edit-mark")).toBeHidden();
    await expect(cells.nth(1)).toBeEmpty();
    await cells.nth(1).click();
    await frame.getByLabel("Оценка").selectOption("2");
    await frame.getByLabel("НБ").check();
    await frame.getByRole("button", { name: "Сохранить" }).click();
    await first.getByRole("button", { name: "Закрыть журнал" }).click();
    await expect(target.locator(".grade-2")).toHaveText("2");
    await expect(target.locator(".absent")).toHaveText("Отсутствие · НБ");
    await expect(first.locator(".sheet .grade-4")).toHaveText("4");
    const original = await ctx.newPage();
    await original.goto("https://prof.obramur.ru/journal/#/gradebook/111");
    await expect(original.locator(".gradebook .mark mark")).toHaveText([
      "4",
      "2",
    ]);
    await expect(original.locator(".gradebook .mark absence")).toHaveText("НБ");
    await original.close();
    await first.getByRole("button", { name: "Оценки и посещаемость" }).click();
    const oneFrame = page.frameLocator(".native-panel iframe");
    await expect(oneFrame.locator(".head[data-opened='1']")).toHaveCount(1);
    await first.getByRole("button", { name: "Оценки и посещаемость" }).click();
    await expect(page.locator(".native-panel iframe")).toHaveCount(0);

    const second = page.locator(".card").filter({ hasText: "Предмет B" });
    await second.locator("summary").click();
    await expect(second.locator(".sheet tbody tr")).toHaveCount(1);
    await expect(second.locator(".sheet thead th")).toHaveCount(3);
    await second.getByRole("button", { name: "Оценки и посещаемость" }).click();
    const twoFrame = page.frameLocator(".native-panel iframe");
    await expect(second.getByText(/несколько пар/)).toBeVisible();
    await expect(page.locator(".native-panel iframe")).toBeVisible();
    await expect(twoFrame.locator(".head[data-opened='1']")).toHaveCount(0);
    await second.getByRole("button", { name: "Оценки и посещаемость" }).click();
    await expect(page.locator(".native-panel iframe")).toHaveCount(0);
    await expect
      .poll(
        () => ctx.pages().filter((p) => p.url().includes("/journal/")).length,
      )
      .toBe(0);

    await page.getByRole("button", { name: /Оригинальный/ }).click();
    await expect(
      page.getByRole("button", { name: "RISОбраз Assistant" }),
    ).toBeVisible();
    await expect(page.locator(".timetable h2")).toHaveText(
      "Крахмалёв Богдан Романович",
    );
    await page.getByRole("button", { name: "RISОбраз Assistant" }).click();
    await expect(page.locator(".card")).toHaveCount(2);
  } finally {
    await ctx.close();
  }
});
