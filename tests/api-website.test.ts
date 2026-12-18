import test from "node:test";
import assert from "node:assert/strict";
import { publicAsset } from "../api/public-assets.mjs";
import { chromium, expect } from "@playwright/test";

test("Сайт без расширения открывает журнал семестра пары и считает часы КТП", async () => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    const subject = {id: 44, name: "Дизайн", editable:true, isAttendanceEditable:true, plannedHours:64, duration:26};
    const group = {id: 1, name: "351"};
    await page.clock.setFixedTime(new Date(2026,11,9,12));
    const monday = new Date(2026,11,9,12);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const iso = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    const tuesday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 1);
    const periods = [
      {id: 7, startDate: "2026-09-01", endDate: iso(monday), scheduleSubjects: [subject]},
      {id: 8, startDate: "2027-01-01", endDate: "2027-06-30", isActive: true, scheduleSubjects: [subject]},
    ];
    const journalReads: string[] = [];
    let writes = 0;
    const stored = {value:"Five"};
    const fixture: Record<string, unknown> = {
      health: {ok: true}, session: {authenticated: true,profile:{key:"test",name:"Примеров Иван"}},
      "gradebook/groups": [group], "gradebook/settings": {},
      "gradebook/groups/1/entries": periods,
      "schedule/teachers": [{id: 3, lastName: "Примеров", firstName: "Иван"}],
      "schedule/timetable": {days: [monday, tuesday].map(date => ({
        date: iso(date), lessons: [{lessons: [{studentGroup: group, scheduleSubject: subject}]}]
      }))},
      "gradebook/entries/7/subjects/44": {
        duration:26, students: [{id: 2, lastName: "Тестова", firstName: "Анна",startDate:"2026-09-01",averageScore:4.25}],
        lessons: [
          ...[1,2].map((id) => ({id, duration:2, date: iso(monday), plannedLessons: {"9": 1, "10": 0.5, "11": 0.5},
            tasks:[{id:15,topic:"не предусмотрено"}],markSets: {"2": {marks: {"15": id === 1 ? stored : {value:"Five"}}}}})),
          {id: 3, duration: 2, date: "2026-12-08", topic: "Макет"},
          {id: 4, duration: 2, date: "2026-12-31"},
          {id: 0, duration: 2, date: "2026-12-09"},
        ],
        workingProgram: {isApproved:true, topics: [{sectionIndex:1,index:10,name:"Графика", lessons: [
          {id: 9, name:"Лекция", duration:2}, {id:10, name:"Практика", duration:2},
          {id: 11, name:"Обсуждение", duration:2}
        ]}]}
      }
    };
    await page.route("**/*", async route => {
      const {origin, pathname, searchParams} = new URL(route.request().url());
      if (origin !== "http://workspace.test") return route.abort();
      if (pathname.startsWith("/api/")) {
        const key = pathname.slice(5);
        if (key === "gradebook/grade") {
          writes++;
          const b = route.request().postDataJSON();
          assert.equal(route.request().method(),"PUT");
          assert.deepEqual([b.group,b.entry,b.subject,b.lesson,b.student,b.task,b.value,b.expected.marks["15"].value],[1,7,44,1,2,15,"Four","Five"]);
          assert.equal(b.title, "не предусмотрено");
          stored.value = b.value;
          return route.fulfill({json:{verified:true}});
        }
        if (key === "schedule/timetable" && searchParams.get("from") === "2026-12-07") {
          const timetable = fixture[key] as {days: unknown[]};
          return route.fulfill({json: {days: [...timetable.days, {date: "2026-12-09", lessons: [{
            startTime: "09:20", endTime: "10:30", lessons: [{studentGroup: group, scheduleSubject: subject}]
          }]}]}});
        }
        if (key.includes("/subjects/")) journalReads.push(key);
        return route.fulfill({status: key in fixture ? 200 : 404, json: fixture[key] ?? {}});
      }
      const asset = publicAsset(pathname);
      if (!asset) return route.abort();
      await route.fulfill({body: asset.body, contentType: asset.type});
    });
    await page.goto("http://workspace.test/");
    await expect(page.getByLabel("Преподаватель", {exact:true})).toHaveValue("3");
    await expect(page.locator("#groups")).toBeHidden();
    await expect(page.locator("#today-date")).toContainText("9 декабря 2026");
    await expect(page.locator("#today-content .lesson-card")).toContainText("09:20–10:30");
    await expect(page.locator("#schedule")).toBeHidden();
    await page.locator('a[href="#schedule"]').click();
    await expect(page.locator("#current-week")).toHaveText("Неделя 15");
    await page.getByRole("button", {name: "Следующая неделя"}).click();
    await expect(page.locator("#current-week")).toHaveText("Неделя 16");
    await expect(page.locator("#today-content .lesson-card")).toBeHidden();
    await page.getByRole("button", {name: /Вернуться к текущей неделе/}).click();
    await expect(page.locator("#current-week")).toHaveText("Неделя 15");
    const pairs = page.locator("#schedule").getByRole("button", {name:/Открыть журнал/});
    await pairs.first().click();
    await expect(page.getByRole("rowheader")).toContainText("Тестова Анна");
    await expect(page.locator(".journal-hour strong")).toHaveText(["6 ч", "64 ч"]);
    await expect(page.locator(".journal-hour > span")).toHaveText(["Проведено", "По плану"]);
    assert.equal(
      await page.locator("thead tr").first().locator("th").count(),
      await page.locator("tbody tr").first().locator("th,td").count(),
    );
    assert.equal(await page.getByRole("rowheader").first().evaluate((element) => getComputedStyle(element).display), "table-cell");
    await expect(page.locator("td.average-column")).toHaveText("4,25");
    const statistics = page.locator(".lesson-statistics");
    await statistics.locator("summary").click();
    await expect(statistics.getByRole("rowheader")).toContainText("Неделя 15");
    await expect(statistics.getByRole("status")).toHaveText("Пар 3 · Часов 6");
    await statistics.getByLabel("Группировка").selectOption("day");
    await expect(statistics.getByRole("rowheader")).toHaveText(["08.12.2026", "07.12.2026"]);
    await statistics.getByLabel("Поиск по занятиям").fill("макет");
    await expect(statistics.getByRole("status")).toHaveText("Пар 1 · Часов 2");
    await statistics.getByLabel("Поиск по занятиям").fill("31.12.2026");
    await expect(statistics.getByRole("status")).toContainText("не найдено");
    await statistics.getByLabel("Поиск по занятиям").fill("");
    await page.locator("#workspace-nav a[href='#gradebook']").click();
    await page.locator("#refresh-groups").click();
    await expect(page.locator("#toast")).toContainText("Список групп обновлён");
    await expect(page.locator("#journal-panel")).toBeHidden();
    await page.locator("#workspace-nav a[href='#journal-panel']").click();
    await expect(page.locator("#journal-panel")).toBeVisible();
    await expect(page.locator(".gradebook-table .mark-badge.grade-five")).toHaveCount(2);
    await page.locator(".edit-mark").first().click();
    await expect(page.getByRole("dialog")).toContainText("Сейчас в журнале: 5");
    await expect(page.getByLabel("Задание или посещаемость").locator("option").first()).toHaveText("Оценка за занятие");
    const rating = page.getByLabel("Новая оценка");
    await rating.selectOption("Two");
    const red = await rating.evaluate(el => getComputedStyle(el).backgroundColor);
    const chooser = page.getByLabel("Задание или посещаемость");
    await chooser.selectOption("attendance");
    const attendance = page.getByLabel("Посещаемость", {exact: true});
    await attendance.selectOption("IsAbsentByNotValidReason");
    await expect(attendance).toHaveCSS("background-color", red);
    await attendance.selectOption("IsAbsentByValidReason");
    await expect(attendance).not.toHaveCSS("background-color", red);
    await chooser.selectOption("15");
    await page.getByLabel("Новая оценка").selectOption("Four");
    await expect(page.getByText("Сохранить в журнале")).toBeEnabled();
    await page.getByRole("button",{name:"Отмена"}).click();
    assert.equal(writes,0);
    await expect(page.locator(".gradebook-table .mark-badge.grade-five")).toHaveCount(2);
    await page.locator(".edit-mark").first().click();
    await page.getByLabel("Новая оценка").selectOption("Four");
    await page.getByText("Сохранить в журнале").click();
    await expect(page.locator(".gradebook-table .mark-badge.grade-four")).toHaveText("4");
    await expect(statistics.getByLabel("Группировка")).toHaveValue("day");
    assert.equal(writes,1);
    await page.getByText("Темы КТП", {exact:true}).click();
    await expect(page.locator(".ktp-activity-meta.issued")).toHaveText("Выдано · 2 из 2 ч");
    await expect(page.locator(".ktp-code")).toHaveText("Тема 1.10");
    await expect(page.locator(".issued-row .ktp-dates")).toHaveText("07.12.2026");
    await expect(page.locator(".ktp-activity-name")).toHaveText(["Лекция", "Обсуждение"]);
    await expect(page.locator(".ktp-activity-meta.partial")).toHaveText("Частично выдано · 1 из 2 ч");
    await expect(page.locator(".ktp-heading-meta")).toContainText("Общие занятия");
    await page.getByText("Темы КТП", {exact:true}).click();
    await expect(page.locator(".ktp-list")).toBeHidden();
    await page.locator('a[href="#schedule"]').click();
    await pairs.last().click();
    await expect(page.locator("#journal-content")).toContainText("не найден");
    await page.locator('a[href="#schedule"]').click();
    periods.push({...periods[0], id: 11});
    await pairs.first().click();
    await expect(page.locator("#journal-content")).toContainText("несколько");
    assert.deepEqual(journalReads, Array(3).fill("gradebook/entries/7/subjects/44"));
  } finally { await browser.close(); }
});
