import test from "node:test";
import assert from "node:assert/strict";
import { publicAsset } from "../api/public-assets.mjs";
import { chromium, expect, type Page } from "@playwright/test";

const subject = {id: 44, name: "Дизайн", editable: true, isAttendanceEditable: true};
const group = {id: 1, name: "351"};
const period = {id: 7, startDate: "2026-09-01", endDate: "2026-12-31", scheduleSubjects: [subject]};

function freeJournal() {
  return {
    students: [{id: 2, lastName: "Тестова", firstName: "Анна", startDate: "2026-09-01", averageScore: 4.25}],
    lessons: [
      {id: 1, date: "2026-11-06", duration: 2, plannedLessons: {"9": 2}, tasks: [{id: 15, topic: "Макет"}], markSets: {}},
      {id: 2, date: "2026-12-04T00:00:00", duration: 2, plannedLessons: {}, tasks: [], markSets: {}},
    ],
    workingProgram: {isApproved: true, topics: [{sectionIndex: 1, index: 1, name: "Графика", lessons: [
      {id: 9, name: "Занятая работа", duration: 2},
      {id: 10, name: "Свободная работа", duration: 2},
    ]}]},
  };
}

function currentMonday() {
  const today = new Date(2026, 11, 9);
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  return [monday.getFullYear(), String(monday.getMonth() + 1).padStart(2, "0"), String(monday.getDate()).padStart(2, "0")].join("-");
}

async function mountSite(page: Page, journal: unknown, onTopic: (body: any) => any, timetableGroup: unknown = group, course = subject) {
  await page.clock.setFixedTime(new Date(2026, 11, 9, 12));
  const fixture: Record<string, unknown> = {
    health: {ok: true},
    session: {authenticated: true, profile: {key: "test", name: "Примеров Иван"}},
    "gradebook/groups": [group],
    "gradebook/settings": {},
    "gradebook/groups/1/entries": [{...period, scheduleSubjects: [course]}],
    "schedule/teachers": [{id: 3, lastName: "Примеров", firstName: "Иван"}],
    "schedule/timetable": {days: [{date: currentMonday(), lessons: [{lessons: [{studentGroup: timetableGroup, studentGroupId: 1, scheduleSubject: course}]}]}]},
    "gradebook/entries/7/subjects/44": journal,
  };
  await page.route("**/*", async route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin !== "http://workspace.test") return route.abort();
    if (pathname.startsWith("/api/")) {
      const key = pathname.slice(5);
      if (key === "gradebook/topic") {
        assert.equal(route.request().method(), "PUT");
        const answer = onTopic(route.request().postDataJSON());
        return route.fulfill(answer || {json: {verified: true, lessonId: 2}});
      }
      return route.fulfill({status: key in fixture ? 200 : 404, json: fixture[key] ?? {}});
    }
    const asset = publicAsset(pathname);
    if (!asset) return route.abort();
    await route.fulfill({body: asset.body, contentType: asset.type});
  });
  await page.goto("http://workspace.test/#schedule");
  await expect(page.getByLabel("Преподаватель", {exact: true})).toHaveValue("3");
  await page.getByRole("button", {name: /Открыть журнал/}).first().click();
  await expect(page.getByRole("rowheader")).toContainText("Тестова Анна");
}

test("Выдать занятие подбирает свободную дату и подходящую работу, причина блокировки видна", async () => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    let sent: any = null;
    await mountSite(page, freeJournal(), body => { sent = body; }, {name: "351"});

    await page.getByRole("button", {name: "Выдать тему КТП", exact: true}).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByLabel("Дата занятия")).toHaveValue("lesson/2");
    await expect(page.getByLabel("Дата занятия").locator("option:checked")).toContainText("04.12.2026 · свободно 2 ч");
    await expect(page.getByLabel("Работа по КТП")).toContainText("Свободная работа");
    await expect(page.getByLabel("Работа по КТП")).not.toContainText("Занятая работа");
    await expect(page.getByLabel("Часы")).toHaveValue("2");
    await expect(page.getByLabel("Срок задания")).toHaveValue("2026-12-11");
    await expect(page.locator(".dialog-status")).toHaveText("В журнале будет выдана тема на 04.12.2026 · 2 ч.");
    await expect(page.getByRole("button", {name: "Подтвердить выдачу"})).toBeEnabled();

    await page.getByLabel("Часы").fill("3");
    await expect(page.locator(".dialog-status")).toHaveText("Введите целое число от 1 до 2 ч.");
    await expect(page.getByRole("button", {name: "Подтвердить выдачу"})).toBeDisabled();
    await page.getByLabel("Часы").fill("2");
    await expect(page.getByRole("button", {name: "Подтвердить выдачу"})).toBeEnabled();

    await page.getByRole("button", {name: "Подтвердить выдачу"}).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    assert.deepEqual(sent, {
      group: 1, entry: 7, subject: 44, slotKey: "lesson/2", lesson: 2,
      activity: 10, name: "Свободная работа", date: "2026-12-04T00:00:00",
      expected: {}, issued: 0, hours: 2, deadline: "2026-12-11",
    });
  } finally { await browser.close(); }
});

test("Подгруппа видит только практику в КТП, поиске, планировании и при выдаче через плюс", async () => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const journal = freeJournal();
    journal.workingProgram.topics[0].lessons.push(
      {id:11,name:"ЛПР № 1. Маски",duration:2}, {id:12,name:"ПР №2. Контур",duration:2});
    const course = {...subject, name:"Дизайн/2 подгр."};
    await mountSite(page, journal, () => assert.fail("Не должно быть выдачи"), group, course);
    await page.locator(".journal-topics").click();
    const names = ["ЛПР № 1. Маски","ПР №2. Контур"];
    await expect(page.locator(".ktp-activity-name")).toHaveText(names);
    await expect(page.locator(".ktp-heading-meta")).toContainText("1 тема · 2 работы · 4 ч в плане");
    await expect(page.getByRole("button",{name:"Запланировать"})).toHaveCount(2);
    await page.getByLabel("Поиск по темам КТП").fill("Свободная работа");
    await expect(page.locator(".ktp-card:visible")).toHaveCount(0);
    await page.locator(".ktp-plus").last().click();
    await page.getByLabel("Работа по КТП").click();
    await expect(page.locator(".work-results .work-name")).toHaveText(names);
    await page.getByLabel("Найти работу").fill("Свободная");
    await expect(page.locator(".work-results .work-name")).toHaveCount(0);
  } finally {await browser.close();}
});

test("Выдать занятие без свободных пар объясняет отказ и не включает подтверждение", async () => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    await mountSite(page, {
      students: [{id: 2, lastName: "Тестова", firstName: "Анна", startDate: "2026-09-01", averageScore: 4.25}],
      lessons: [{id: 1, date: "2026-11-06", duration: 2, plannedLessons: {"9": 2}, tasks: [], markSets: {}}],
      workingProgram: {isApproved: true, topics: [{sectionIndex: 1, index: 1, name: "Графика", lessons: [
        {id: 9, name: "Занятая работа", duration: 2},
      ]}]},
    }, () => assert.fail("Сохранение не должно вызываться"));

    await page.getByRole("button", {name: "Выдать тему КТП", exact: true}).click();
    await expect(page.getByLabel("Дата занятия")).toBeDisabled();
    await expect(page.getByLabel("Работа по КТП")).toBeDisabled();
    await expect(page.locator(".dialog-status")).toHaveText(
      "В журнале нет свободных пар для выдачи. Проверьте расписание и уже выданные часы."
    );
    await expect(page.getByRole("button", {name: "Подтвердить выдачу"})).toBeDisabled();
  } finally { await browser.close(); }
});

test("Отказ портала остаётся на экране и не подменяется обычной подсказкой", async () => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    await mountSite(page, freeJournal(), () => ({
      status: 409,
      json: {error: "Пара уже заполнена, неоднозначна или изменилась. Обновите журнал."},
    }));

    await page.getByRole("button", {name: "Выдать тему КТП", exact: true}).click();
    await page.getByRole("button", {name: "Подтвердить выдачу"}).click();
    await expect(page.locator(".dialog-status")).toHaveText(
      "Пара уже заполнена, неоднозначна или изменилась. Обновите журнал."
    );
    await expect(page.getByLabel("Часы")).toBeDisabled();
    await expect(page.getByRole("button", {name: "Подтвердить выдачу"})).toBeDisabled();
    await expect(page.getByRole("button", {name: "Перечитать журнал"})).toBeEnabled();
  } finally { await browser.close(); }
});
test("План КТП хранится до подтверждения выдачи и выбирает сохранённую пару", async()=>{
  const browser = await chromium.launch({channel:"chromium"});
  try {
    const page = await browser.newPage({viewport:{width:360,height:800}});
    const journal = freeJournal();
    journal.lessons.push({...journal.lessons[1],id:3,date:"2026-12-11"});
    let writes = 0;
    await mountSite(page,journal,()=>{writes++});
    await page.locator(".ktp-heading").click();
    await page.getByRole("button",{name:"Запланировать"}).click();
    await page.getByLabel("Планируемая пара").selectOption("lesson/3");
    await page.getByText("Сохранить план").click();
    await page.getByLabel("Статус работы").selectOption("planned");
    await expect(page.locator(".ktp-plan")).toContainText("11.12.2026");
    await expect(page.locator(".issued-row")).toBeHidden();
    await page.locator("#refresh-journal").click();
    await expect(page.locator(".ktp-plan")).toContainText("11.12.2026");
    await page.locator(".ktp-assign").click();
    await expect(page.getByLabel("Дата занятия")).toHaveValue("lesson/3");
    await expect(page.getByLabel("Работа по КТП")).toContainText("Свободная работа");
    assert.equal(writes,0);
    await page.getByText("Подтвердить выдачу").click();
    await expect(page.locator("dialog")).toHaveCount(0);
    assert.equal(writes,1);
  } finally {await browser.close()}
});
test("Выбор темы на телефоне, ноутбуке и десктопе сохраняется при поиске и возврате", async () => {
  const browser = await chromium.launch({channel:"chromium"});
  try {
    const page = await browser.newPage();
    const journal = freeJournal();
    const name = "Создание электронного макета и редактирование векторных изображений в графическом редакторе";
    journal.workingProgram.topics[0].lessons.push({id:11,name,duration:4});
    for (let id=12; id<40; id++) {
      journal.workingProgram.topics[0].lessons.push({id,name:"Упражнение " + id,duration:2});
    }
    let writes = 0;
    await mountSite(page,journal,()=>{writes++});
    for (const [width,height] of [[320,568],[390,844],[768,1024],[1366,768],[1920,1080]]) {
      await page.setViewportSize({width,height});
      await page.getByRole("button",{name:"Выдать тему КТП",exact:true}).click();
      const dialog = page.getByRole("dialog");
      const save = dialog.getByRole("button",{name:"Подтвердить выдачу"});
      const choice = dialog.getByLabel("Работа по КТП");
      await expect(save).toBeDisabled();
      await choice.click();
      const search = dialog.getByLabel("Найти работу");
      await search.fill("векторных");
      await expect(dialog.locator(".work-results button")).toHaveCount(1);
      await dialog.getByText(name,{exact:true}).click();
      await expect(choice).toContainText(name);
      await expect(save).toBeEnabled();
      await choice.click();
      await search.fill("несуществующая");
      await expect(dialog.getByText(/Работы не найдены/)).toBeVisible();
      await dialog.getByText("Назад к занятию").click();
      await expect(choice).toContainText(name);
      await expect(save).toBeInViewport({ratio:1});
      assert.ok(await dialog.evaluate(el=>[el,...el.querySelectorAll(".issue-body,.issue-fields,.issue-footer,.work-choice")].every(x=>x.scrollWidth<=x.clientWidth+1)));
      await dialog.getByText("Отмена").click();
    }
    assert.equal(writes,0);
  } finally {await browser.close()}
});
