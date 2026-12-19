import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {chromium,expect} from "@playwright/test";

async function withServer(preview:boolean, run:(base:string)=>Promise<void>, readOnly=false) {
  const args=preview?["api/preview.mjs"]:["--import","./tests/fixtures/http-portal.mjs","api/server.mjs"];
  const blocked = createHash("sha256").update(JSON.stringify(["", "blocked"])).digest("hex");
  const child=spawn(process.execPath,args,{env:{...process.env,PAROGRAF_BLOCKED_PROFILES:blocked,PORT:"0",RISOBRAZ_API_PORT:"0",RISOBRAZ_READ_ONLY:readOnly?"1":"0",RENDER:"",RISOBRAZ_PUBLIC_ORIGIN:"",RISOBRAZ_PUBLIC_PROXY:""},stdio:["ignore","pipe","pipe"]});
  const exit=once(child,"exit");
  try {
    let output="";
    for await(const chunk of child.stdout) {
      output+=chunk;
      const base=output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if(base){await run(base);return;}
    }
    throw Error("Test server did not start");
  } finally {child.kill();await exit;}
}
test("Локальная диагностика не обращается к порталу и закрыта для прокси и браузерных запросов", () =>
  withServer(false, async base => {
    const url = base + "/api/diagnostics";
    const headers = {"x-ris-check":"1"};
    assert.equal((await fetch(url)).status,404);
    for (const extra of [{origin:base},{"x-forwarded-for":"127.0.0.1"},{"x-real-ip":"127.0.0.1"},{forwarded:"for=127.0.0.1"}]) {
      assert.equal((await fetch(url,{headers:{...headers,...extra}})).status,404);
    }
    const before = await (await fetch(url,{headers})).json();
    assert.equal(before.writesEnabled,false);
    assert.deepEqual(before.lastFiveMinutes,{responses:0,failures:0,invalid:0,throttled:0,unconfirmed:0});
    const auth = await signIn(base,"teacher");
    await fetch(base+"/api/gradebook/groups",{headers:auth});
    const after = await (await fetch(url,{headers})).json();
    assert.equal(after.lastFiveMinutes.responses,2);
    // Login without an explicit role also checks access to the group catalogue.
    await signIn(base,"fixture");
    const checked = await (await fetch(url,{headers})).json();
    assert.equal(checked.lastFiveMinutes.responses,4);
    assert.deepEqual(Object.keys(after).sort(),["lastFiveMinutes","uptimeSeconds","writesEnabled"]);
    const health = await (await fetch(base+"/api/health")).json();
    assert.equal(health.ok,true);
    assert.equal(health.mode,"local");
    assert.equal(health.lastFiveMinutes,undefined);
  },true));

test("Страница входа, API и модули фронтенда относятся к одной сборке", () =>
  withServer(false, async base => {
    const {release,build} = await (await fetch(base+"/api/health")).json();
    assert.match(release,/^[a-f0-9]{7,8}$/);
    assert.match(build,/^[a-f0-9]{16}$/);
    assert.equal((await (await fetch(base+"/api/session")).json()).release, release);
    const {assetEntries} = await import("../api/public-assets.mjs");
    for (const asset of assetEntries()) {
      const response = await fetch(base + "/" + (asset.name === "index.html" ? "" : asset.name));
      assert.equal(response.status,200);
      assert.equal(response.headers.get("x-ris-build"),build);
      assert.equal(response.headers.get("cache-control"),"no-store");
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),asset.body);
    }
    const browser = await chromium.launch({channel:"chromium"});
    try {
      const page = await browser.newPage({viewport:{width:320,height:680}});
      await page.goto(base);
      await expect(page.locator("#release")).toHaveText("Сборка "+release);
      await expect(page.locator("#login")).toBeVisible();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
    } finally {await browser.close();}
  }));
test("HTTP API связывает вход, сохранение оценки, проверку журнала и выход", {timeout:15000},()=>withServer(false,async base=>{
  const session=base+"/api/session";
  assert.equal((await fetch(base+"/api/gradebook/groups")).status,401);
  const headers={origin:base,"content-type":"application/json"};
  const login=await fetch(session,{method:"POST",headers,body:JSON.stringify({login:"fixture",password:"fixture"})});
  assert.equal(login.status,201);
  const cookie=login.headers.get("set-cookie")!.split(";")[0];
  const auth={...headers,cookie,"x-workspace-version":(await login.json()).version};
  const grade=await fetch(base+"/api/gradebook/grade?journal=1",{method:"PUT",headers:auth,body:JSON.stringify({kind:"grade",group:3,entry:1,subject:2,lesson:4,student:5,task:6,date:"2026-11-06",title:"Макет",value:"Five",expected:null})});
  const result = await grade.json();
  assert.equal(result.verified,true);
  assert.equal(result.journal.lessons[0].markSets[5].marks[6].value,"Five");
  const journal=await (await fetch(base+"/api/gradebook/entries/1/subjects/2",{headers:auth})).json();
  const roster=await (await fetch(base+"/api/gradebook/entries/1/subjects/2/students",{headers:auth})).json();
  assert.deepEqual(roster,[{id:5,name:"Учебный студент"}]);
  assert.equal(journal.lessons[0].markSets[5].marks[6].value,"Five");
  const expected = journal.lessons[0].markSets[5];
  assert.equal(expected.writeCount,undefined);
  assert.match(expected.revision,/^[A-Za-z0-9_-]{43}$/);
  assert.doesNotMatch(JSON.stringify([result,journal]),/hidden-data/);
  const correct = (cell:unknown) => fetch(base+"/api/gradebook/grade?journal=1",{method:"PUT",headers:auth,
    body:JSON.stringify({kind:"grade",group:3,entry:1,subject:2,lesson:4,student:5,task:6,date:"2026-11-06",title:"Макет",value:"Four",expected:cell})});
  assert.equal((await correct({...expected,revision:"stale"})).status,409);
  const updated = await (await correct(expected)).json();
  assert.equal(updated.journal.lessons[0].markSets[5].marks[6].value,"Four");
  assert.equal((await fetch(session,{method:"DELETE",headers:auth})).status,200);
  assert.equal((await fetch(base+"/api/gradebook/groups",{headers:auth})).status,401);
}));
test("Доступ без приглашений проверяет профиль и права на журналы до создания сеанса", () => withServer(false, async base => {
  for (const login of ["student","parent","empty","blocked"]) {
    const denied = await fetch(base+"/api/session", {method:"POST",
      headers:{origin:base,"content-type":"application/json"},body:JSON.stringify({login,password:"fixture",role:"Teacher"})});
    assert.equal(denied.status,403,login);
    assert.equal(denied.headers.get("set-cookie"),null);
    assert.doesNotMatch(await denied.text(),/hidden-token|hidden-data/);
  }
  for (const name of ["teacher","fixture"]) {
    const headers = await signIn(base,name);
    const url = base+"/api/gradebook/groups";
    assert.equal((await fetch(url,{headers:{cookie:headers.cookie}})).status,401);
    assert.deepEqual(await (await fetch(url,{headers})).json(),[{id:3,name:"Учебная группа"}]);
    assert.equal((await fetch(base+"/api/gradebook/settings",{headers})).status,404);
  }
}));

test("Настройки удаляют только свои планы с подтверждением и при выходе", {timeout:30000}, () =>
  withServer(false, async base => {
    const browser = await chromium.launch({channel:"chromium"});
    try {
      const page = await browser.newPage({viewport:{width:320,height:680}});
      await page.goto(base);
      await expect(page.locator("#settings")).toBeHidden();
      await page.fill("#login","fixture");
      await page.fill("#password","fixture");
      await page.click("#login-form button[type=submit]");
      await page.locator("#settings").waitFor();
      const setPlan = () => page.evaluate(async () => {
        const {profile} = await (await fetch("/api/session")).json();
        const key = "ris-ktp/" + profile.key + "/3/1/2/6";
        localStorage.setItem(key, "mine");
        localStorage.setItem("ris-teacher/" + profile.key, "3");
        localStorage.setItem("parograf-subgroups/" + profile.key + "/3/1/2", '{"5":1}');
        localStorage.setItem("parograf-subgroups/another/3/1/2", '{"5":2}');
        localStorage.setItem("parograf-semester/" + profile.key + "/2027", "2027-01-11");
        localStorage.setItem("ris-ktp/another/3/1/2/6", "theirs");
        localStorage.setItem("risobraz-theme", "light");
        return key;
      });
      const key = await setPlan();
      await page.click("#settings");
      const dialog = page.locator(".settings-dialog");
      await expect(dialog).toContainText("Запланировано тем КТП — 1");
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await dialog.getByText("Очистить данные").click();
      await dialog.getByText("Отмена").click();
      assert.equal(await page.evaluate(k => localStorage.getItem(k),key),"mine");
      await dialog.getByText("Очистить данные").click();
      await dialog.getByText("Да, удалить").click();
      await expect(dialog).toContainText("Запланировано тем КТП — 0");
      assert.equal(await page.evaluate(k => localStorage.getItem(k),key),null);
      await dialog.getByRole("checkbox").check();
      await dialog.getByText("Готово").click();
      await setPlan();
      await page.route("**/api/session", route => route.abort(), {times:1});
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", {persisted:true})));
      await expect(page.getByText("Не удалось проверить сеанс.", {exact:false})).toBeVisible();
      assert.equal(await page.evaluate(k => localStorage.getItem(k),key),"mine");
      await page.getByRole("button", {name:"Обновить", exact:true}).click();
      await page.click("#logout");
      await expect(page.locator("#login")).toBeVisible();
      const stored = await page.evaluate(() => ({...localStorage}));
      assert.equal(stored[key],undefined);
      assert.equal(stored["ris-ktp/another/3/1/2/6"],"theirs");
      assert.deepEqual(Object.keys(stored).filter(k => k.startsWith("parograf-subgroups/")), ["parograf-subgroups/another/3/1/2"]);
      assert.ok(!Object.keys(stored).some(k => k.startsWith("parograf-semester/")));
      assert.equal(stored["risobraz-theme"],"light");
      assert.ok(!Object.keys(stored).some(k=>k.startsWith("ris-teacher/")));
    } finally { await browser.close(); }
  }));

test("Предпросмотр загружает ресурсы обеих тем и открывает журнал на телефоне", {timeout:20000},()=>withServer(true,async base=>{
  const b=await chromium.launch({channel:"chromium"});
  try {
    const p=await b.newPage({viewport:{width:320,height:760}});
    const errors:string[]=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("response",r=>{if(r.status()>=400)errors.push(r.url())});
    await p.goto(base);
    await p.getByRole("button",{name:"Светлая тема"}).click();
    await expect(p.getByRole("button",{name:"Тёмная тема"})).toBeVisible();
    await p.getByRole("button",{name:/Открыть журнал/}).first().click();
    await expect(p.getByRole("rowheader").first()).toContainText("Учебный студент");
    await expect(p.locator("#logout")).toBeHidden();
    await p.goBack();
    await expect(p.locator("#home")).toBeVisible();
    await expect(p.locator("#schedule")).toBeHidden();
    await p.locator("#home a[href='#gradebook']").click();
    await expect(p.locator("#gradebook")).toBeVisible();
    await p.locator(".group-item").first().click();
    await p.locator(".subject-item").first().click();
    await expect(p.locator("#journal-panel")).toBeVisible();
    await expect(p.locator("#gradebook")).toBeHidden();
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
    assert.deepEqual(errors,[]);
  } finally {await b.close()}
}));
test("Свободная суббота показывает все пары понедельника и использует один запрос",()=>withServer(true, async base=>{
  const browser = await chromium.launch({channel:"chromium"});
  try {
    const page = await browser.newPage({viewport:{width:360,height:800}});
    await page.clock.setFixedTime(new Date(2026,11,12,12));
    let calls = 0;
    await page.route("**/api/schedule/timetable?*",route=>{
      calls++;
      const pair = (startTime:string) => ({startTime, lessons:[{studentGroup:{id:1,name:"351"},scheduleSubject:{id:2,name:"Дизайн"}}]});
      return route.fulfill({json:{days:[
        {date:"2026-12-15",lessons:[pair("11:00")]},
        {date:"2026-12-12",lessons:[{lessons:[]}]},
        {date:"2026-12-14",lessons:[pair("11:00"),pair("9:20")]}
      ]}});
    });
    await page.goto(base);
    await expect(page.locator("#today-date")).toContainText("суббота");
    await expect(page.locator(".today-empty")).toContainText("Сегодня нет пар");
    await expect(page.locator(".next-day")).toContainText("14 декабря");
    await expect(page.locator("#today-content .lesson-time")).toHaveText(["09:20","11:00"]);
    await page.locator("#next-day").click();
    await expect(page.locator("#home-title")).toHaveText("Расписание на завтра");
    await expect(page.locator("#today-date")).toContainText("13 декабря");
    await expect(page.locator("#today-content .lesson-card")).toHaveCount(0);
    await page.locator("#previous-day").click();
    await expect(page.locator("#today-date")).toContainText("12 декабря");
    await page.locator("#previous-day").click();
    await expect(page.locator("#today-date")).toContainText("11 декабря");
    await page.locator("#tomorrow").click();
    await expect(page.locator("#today-date")).toContainText("13 декабря");
    await page.locator("#current-day").click();
    await expect(page.locator("#today-date")).toContainText("12 декабря");
    await page.locator("#today-content .lesson-card").first().click();
    await expect(page.locator("#journal-panel .student-fullname").first()).toBeVisible();
    await page.locator('a[href="#schedule"]').click();
    await expect(page.locator("#schedule .lesson-card")).toHaveCount(3);
    assert.equal(calls,1);
    // The fixed mobile navigation must stay above the scrolled day headings.
    await page.setViewportSize({width:320,height:700});
    await page.evaluate(() => window.scrollTo(0,200));
    await page.locator('#workspace-nav a[href="#home"]').click({timeout:3000});
    await expect(page.locator("#home")).toBeVisible();
    await expect(page.locator("#schedule")).toBeHidden();
  } finally {await browser.close()}
}));

test("Каталог берёт группы из расписания всего семестра и учитывает дату его начала", () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    await page.clock.setFixedTime(new Date(2027, 0, 14, 12));
    await page.route("**/api/gradebook/groups", route => route.fulfill({json: [
      {id: 1, name: "351"}, {id: 2, name: "352"}, {id: 3, name: "353"},
    ]}));
    await page.route("**/api/schedule/timetable?*", route => {
      const params = new URL(route.request().url()).searchParams;
      const from = params.get("from")!, to = params.get("to")!;
      assert.equal(params.get("teacherId"), "3");
      assert.ok(Date.parse(to) - Date.parse(from) <= 30 * 86400000);
      const days = [
        {date: "2027-01-05", lessons: [{lessons: [{studentGroupId: 3}]}]},
        {date: "2027-01-14", lessons: [{lessons: [{studentGroup: {id: 1}}]}]},
        {date: "2027-06-02", lessons: [{lessons: [{studentGroupId: 2}]}]},
      ].filter(day => day.date >= from && day.date <= to);
      return route.fulfill({json: {days}});
    });
    await page.goto(base + "/#schedule");
    await expect(page.locator("#current-week")).toHaveText("Неделя 3");
    await page.locator(".term-settings summary").click();
    await page.locator("#term-start").fill("2027-01-11");
    await page.locator("#term-form button").click();
    await expect(page.locator("#current-week")).toHaveText("Неделя 1");
    await page.reload();
    await expect(page.locator("#current-week")).toHaveText("Неделя 1");
    await page.locator('#workspace-nav a[href="#gradebook"]').click();
    await page.locator("#my-groups").check();
    await expect(page.locator(".group-item .item-title")).toHaveText(["351", "352"]);
    await page.locator("#my-groups").uncheck();
    await expect(page.locator(".group-item")).toHaveCount(3);
  } finally { await browser.close(); }
}));

test("Подгруппы сохраняют состав по ID, ограничивают быстрый ввод и позволяют убрать студента", () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage({viewport: {width: 360, height: 740}});
    const students = [1, 2, 3].map(id => ({id, name: "Студент " + id, startDate: null}));
    const lesson = {id: 5, date: "2026-12-10", tasks: [{id: 6, topic: "Макет"}], markSets: {}};
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: "2000-01-01", endDate: "2099-12-31", scheduleSubjects: [{id: 2, name: "Дизайн", editable: true}]},
    ]}));
    await page.route("**/api/gradebook/entries/4/subjects/2", route => route.fulfill({json: {students, lessons: [lesson]}}));
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    const edit = page.getByRole("button", {name: "Подгруппы", exact: true});
    const save = page.getByRole("button", {name: "Сохранить состав"});
    await edit.click();
    for (const id of [1, 2, 3]) await page.getByLabel("Студент " + id, {exact: true}).selectOption(id === 2 ? "2" : "1");
    await save.click();
    await page.goto(base);
    await page.reload();
    await page.locator("#today-content .lesson-card").first().click();
    await page.locator(".subgroup-filter").selectOption("1");
    await expect(page.locator(".student-fullname")).toHaveText(["Студент 1", "Студент 3"]);
    await page.locator(".start-grade-list").click();
    await page.getByLabel("Занятие для ввода по списку").selectOption("0");
    await expect(page.locator(".grade-list .list-name")).toHaveText(["Студент 1", "Студент 3"]);
    await page.keyboard.press("Escape");
    await expect(page.locator(".grade-list")).toHaveCount(0);
    await page.locator(".quick-toggle").click();
    await page.locator(".edit-mark").first().click();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(".quick-selected")).toHaveAccessibleName(/Студент 3/);
    await edit.click();
    await page.getByLabel("Найти студента").fill("Студент 3");
    await expect(page.locator(".roster-row:visible")).toHaveCount(1);
    await page.getByLabel("Студент 3", {exact: true}).selectOption("");
    await save.click();
    await expect(page.locator(".student-fullname")).toHaveText(["Студент 1"]);
    await page.locator(".subgroup-filter").selectOption("none");
    await expect(page.locator(".student-fullname")).toHaveText(["Студент 3"]);
    assert.ok(!JSON.stringify(await page.evaluate(() => ({...localStorage}))).includes("Студент"));
  } finally { await browser.close(); }
}));

test("Подгруппы объединяют журналы одного периода и позволяют добавить студента из всей группы", {timeout: 30000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage({viewport: {width: 360, height: 740}});
    const students = [1, 2, 3].map(id => ({id, name: "Студент " + id, startDate: null}));
    const subjects = [{id: 2, name: "Дизайн/1 подгр.", editable: true},
      {id: 3, name: "Дизайн (2 подгруппа)", editable: true}, {id: 4, name: "История"}];
    let active = subjects[0];
    const reads: string[] = [];
    await page.route("**/api/schedule/timetable?*", route => {
      const date = new URL(route.request().url()).searchParams.get("from");
      const pair = {studentGroup: {id: 1, name: "351"}, scheduleSubject: active};
      return route.fulfill({json: {days: [{date, lessons: [{startTime:"08:00", lessons: [pair]}]}]}});
    });
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: "2000-01-01", endDate: "2099-12-31", scheduleSubjects: subjects},
      {id: 5, startDate: "1990-01-01", endDate: "1999-12-31", scheduleSubjects: subjects},
    ]}));
    await page.route("**/api/gradebook/entries/*/subjects/*/students", route => {
      const path = new URL(route.request().url()).pathname;
      reads.push(path);
      const id = Number(path.split("/").at(-2));
      return route.fulfill({json: id === 4 ? students : [students[id - 2]]});
    });
    await page.route("**/api/gradebook/entries/4/subjects/*", route => route.fulfill({json: {
      students: [students[active.id - 2]],
      lessons: [{id: 5, date: "2026-12-10", tasks: [{id: 6, topic: "Макет"}]}]
    }}));
    const edit = page.getByRole("button", {name: "Подгруппы", exact: true});
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    await edit.click();
    await expect(page.locator(".roster-row:visible")).toHaveCount(3);
    await expect(page.getByLabel("Студент 2", {exact: true})).toHaveValue("2");
    await page.locator(".roster-tabs button").filter({hasText: "1-я"}).click();
    await page.getByRole("button", {name: /Добавить из группы/}).click();
    await page.getByRole("button", {name: "Добавить в 1-ю"}).click();
    await page.getByRole("button", {name: "Сохранить состав"}).click();
    await expect(page.locator(".student-fullname")).toHaveText(["Студент 1", "Студент 3"]);
    await expect(page.locator(".edit-mark")).toHaveCount(1);
    await expect(page.locator(".gradebook-table .outside-journal")).toHaveText("Нет в этом журнале");
    assert.equal(reads.length, 2);
    active = subjects[1];
    await page.goto(base);
    await page.reload();
    await page.locator("#today-content .lesson-card").first().click();
    await page.locator(".subgroup-filter").selectOption("1");
    await expect(page.locator(".student-fullname")).toHaveText(["Студент 1", "Студент 3"]);
    await expect(page.locator(".edit-mark")).toHaveCount(0);
    await edit.click();
    await expect(page.getByLabel("Студент 3", {exact: true})).toHaveValue("1");
    assert.ok(reads.every(path => path.includes("/entries/4/")));
    assert.ok(!JSON.stringify(await page.evaluate(() => ({...localStorage}))).includes("Студент"));
  } finally { await browser.close(); }
}));

test("Расписание показывает все пары без прокрутки внутри дня и открывает журнал напрямую", {timeout: 30000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    await page.route("**/api/schedule/timetable?*", route => {
      const date = new URL(route.request().url()).searchParams.get("from");
      const lessons = Array.from({length: 5}, (_, i) => ({
        startTime: (8 + 2 * i) + ":00", lessons: [{studentGroup: {id:1, name:"351"},
          scheduleSubject: {id:2, name:"Графический дизайн и мультимедиа/1 подгр. " + (i + 1)}}],
      }));
      return route.fulfill({json: {days: [{date, lessons}]}});
    });
    await page.goto(base);
    await page.locator('a[href="#schedule"]').click();
    const cards = page.locator(".day-card");
    await expect(cards).toHaveCount(14);
    const lessons = cards.first().locator(".lesson-card");
    await expect(lessons).toHaveCount(5);
    for (const width of [1920, 1366, 1051, 768, 521, 360, 320]) {
      await page.setViewportSize({width, height: 760});
      const heights = await cards.evaluateAll(list => list.map(el => el.clientHeight));
      assert.ok(heights[0] > heights[1]);
      const joined = await cards.first().evaluate(day => {
        const date = day.querySelector(".day-heading")!.getBoundingClientRect();
        const rows = [...day.querySelectorAll(".lesson-card")].map(el => el.getBoundingClientRect());
        return rows.every((row, i) => row.left === date.right &&
          row.top === (i ? rows[i - 1].bottom : date.top) && row.right === day.getBoundingClientRect().right - day.clientLeft)
          && rows.at(-1)!.bottom === date.bottom;
      });
      assert.ok(joined, "Зазоры между датой и парами при ширине " + width);
      assert.ok(await cards.first().locator(".day-body, .day-date, .lesson-card, .lesson-name").evaluateAll(
        nodes => nodes.every(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)
      ), "Обрезано содержимое при ширине " + width);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await lessons.last().click();
    await expect(page.locator(".gradebook-table")).toBeVisible();
  } finally { await browser.close(); }
}));

test("В обеих темах НП и двойка красные, УП и остальные оценки различимы", {timeout: 20000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    await page.route("**/api/gradebook/entries/4/subjects/2", route => route.fulfill({json: {
      students: [{id: 1, name: "Учебный студент"}],
      lessons: [{
        id: 5, date: "2026-12-01",
        markSets: {1: {absenceType: "IsAbsentByNotValidReason", marks: {
          1: {value: "Two"}, 2: {value: "Three"}, 3: {value: "Four"}, 4: {value: "Five"}
        }}}
      }, {
        id: 6, date: "2026-12-02", markSets: {1: {absenceType: "IsAbsentByValidReason"}}
      }, {
        id: 7, date: "2026-12-03", markSets: {1: {absenceType: "unexcused"}}
      }]
    }}));
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    const badges = page.locator(".gradebook-table .mark-badge");
    await expect(badges).toHaveText(["НП", "2", "3", "4", "5", "УП", "НП"]);
    for (const theme of ["dark", "light"]) {
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const colors = await badges.evaluateAll(nodes => nodes.map(node => {
        const {color, backgroundColor} = getComputedStyle(node);
        return {color, backgroundColor};
      }));
      assert.deepEqual(colors[0], colors[1]);
      assert.deepEqual(colors[6], colors[1]);
      assert.equal(new Set(colors.map(item => item.backgroundColor)).size, 5);
      const [red, green, blue] = colors[0].color.match(/\d+/g)!.map(Number);
      assert.ok(red > green && red > blue);
      if (theme === "dark") await page.locator("#theme-toggle").click();
    }
  } finally { await browser.close(); }
}));

test("Длинный журнал открывается на дате пары и сохраняет страницу после оценки и обновления", {timeout: 30000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    await page.clock.setFixedTime(new Date(2026, 11, 12, 12));
    const subject = {id: 2, name: "Графика", editable: true, isAttendanceEditable: true};
    const group = {id: 1, name: "351"};
    const date = (n: number) => "2026-12-" + String(n).padStart(2, "0");
    const students = Array.from({length: 32}, (_, i) => ({
      id: i + 1, number: i + 1, name: "Студент " + (i + 1) + " Александрович", startDate: null, averageScore: 4.25,
    }));
    const lessons = Array.from({length: 28}, (_, i) => ({
      id: i + 1, date: date(i + 1), duration: 2, tasks: [{id: 11, topic: "Практика"}],
      markSets: {} as Record<string, unknown>,
    }));
    const journal = {students, lessons, workingProgram: {isApproved: true, topics: []}};
    let reads = 0, writes = 0;
    await page.route("**/api/schedule/timetable?*", route => route.fulfill({json: {
      days: [{date: date(12), lessons: [{lessons: [{studentGroup: group, scheduleSubject: subject}]}]}],
    }}));
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: date(1), endDate: date(31), scheduleSubjects: [subject]},
    ]}));
    await page.route("**/api/gradebook/entries/4/subjects/2", route => {
      reads++;
      return route.fulfill({json: journal});
    });
    await page.route("**/api/gradebook/grade?journal=1", route => {
      const body = route.request().postDataJSON();
      writes++;
      assert.deepEqual([body.student, body.lesson, body.date, body.value], [32, 28, date(28), "Five"]);
      lessons[27].markSets[32] = {marks: {11: {value: "Five"}}};
      return route.fulfill({json: {verified: true, journal}});
    });
    await page.goto(base + "/#schedule");
    await page.locator("#schedule .lesson-card").first().click();
    await expect(page.locator(".pair-column")).toContainText("12.12");
    const dates = page.locator(".date-pages select");
    const names = page.locator(".student-pages select");
    await page.getByRole("button", {name: "Предыдущие занятия"}).click();
    await expect(page.locator(".pair-column")).toHaveCount(0);
    await page.getByRole("button", {name: "Следующие занятия"}).click();
    await expect(page.locator(".pair-column")).toContainText("12.12");
    await page.getByRole("button", {name: "Следующие студенты"}).click();
    await expect(page.locator(".student-fullname").first()).not.toContainText("Студент 1 ");
    await dates.selectOption({index: await dates.locator("option").count() - 1});
    await names.selectOption({index: await names.locator("option").count() - 1});
    assert.equal(reads, 1);
    await page.locator(".edit-mark").last().click();
    await page.getByLabel("Новая оценка").selectOption("Five");
    await page.getByRole("button", {name: "Сохранить в журнале"}).click();
    await expect(page.locator(".edit-mark").last()).toContainText("5");
    assert.equal(writes, 1);
    await page.locator("#refresh-journal").click();
    await expect.poll(() => reads).toBe(2);
    for (const [width, height] of [[320, 700], [768, 1024], [1366, 768], [1920, 1080]]) {
      await page.setViewportSize({width, height});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(page.locator(".lesson-date").last()).toHaveText("28.12");
      await expect(page.locator(".student-fullname").last()).toContainText("Студент 32 ");
      await expect(page.locator(".edit-mark").last()).toContainText("5");
      assert.ok(await page.locator(".gradebook-table-wrap").evaluate(el =>
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
        document.documentElement.scrollWidth <= window.innerWidth));
    }
    assert.equal(reads, 2);
  } finally { await browser.close(); }
}));

test("Текущая пара подсвечена с минуты начала до окончания в обоих расписаниях", {timeout: 20000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    await page.clock.install({time: new Date(2026, 11, 12, 9, 19, 10)});
    let reads = 0;
    const lessons = [{scheduleSubject: {id: 2, name: "Графика"}, studentGroup: {id: 1, name: "351"}}];
    const events = [{ring: 5, duration: 2, startTime: "09:20:00", endTime: "10:30:00", lessons}, {startTime: "09:20", lessons}];
    await page.route("**/api/schedule/timetable?*", route => {
      reads++;
      return route.fulfill({json: {days: ["2026-12-12", "2026-12-13"].map(date => ({date, lessons: events}))}});
    });
    await page.goto(base);
    await expect(page.locator("#today-content .lesson-card")).toHaveCount(2);
    await page.locator('a[href="#schedule"]').click();
    await expect(page.locator("#schedule .lesson-card")).toHaveCount(4);
    const current = page.locator('.lesson-card[aria-current="time"]');
    await expect(current).toHaveCount(0);
    await page.clock.fastForward(60000);
    await expect(current).toHaveCount(2);
    await expect(current.locator(".lesson-number")).toHaveText(["3-я пара", "3-я пара"]);
    await expect(current.locator(".lesson-time")).toHaveText(["09:20–10:30", "09:20–10:30"]);
    await expect(page.locator("#today-content .current-lesson")).toContainText("70 мин");
    await page.clock.fastForward(69 * 60000);
    await expect(page.locator("#schedule .current-lesson")).toContainText("1 мин");
    await page.clock.fastForward(60000);
    await expect(current).toHaveCount(0);
    assert.equal(reads, 1);
  } finally { await browser.close(); }
}));

test("Ввод по списку с фамилии держит темп клавиатуры, НБ и порядок даже при медленном портале", {timeout: 30000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  try {
    const page = await browser.newPage({viewport: {width: 1366, height: 768}});
    await page.clock.setFixedTime(new Date(2026, 11, 12, 12));
    const subject = {id: 2, name: "Дизайн", editable: true, isAttendanceEditable: true};
    const students = Array.from({length: 17}, (_, i) => ({
      id: i + 1, name: "Учебный студент " + (i + 1), startDate: i === 4 ? "2027-01-01" : null,
    }));
    const markSets: Record<number, unknown> = {
      3:{marks:{11:{value:"Three"}}}, 4:{absenceType:"SickLeave"},
    };
    const lesson = {id: 71, date:"2026-12-12", duration:2, tasks:[{id:11,topic:"Макет"}],markSets};
    const journal = {students, lessons:[{...lesson,id:70,date:"2026-12-01",markSets:{}}, lesson]};
    await page.route("**/api/schedule/timetable?*", route => route.fulfill({json: {
      days:[{date:lesson.date,lessons:[{lessons:[{studentGroup:{id:1},scheduleSubject:subject}]}]}],
    }}));
    const writes: unknown[] = [];
    const smallReplies: boolean[] = [];
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: "2000-01-01", endDate: "2099-12-31", scheduleSubjects: [subject]},
    ]}));
    await page.route("**/api/gradebook/entries/4/subjects/2", route => route.fulfill({json:journal}));
    await page.route("**/api/gradebook/grade?journal=1", async route => {
      const body = route.request().postDataJSON();
      writes.push([body.student, body.lesson, body.task, body.value, body.expected]);
      if (writes.length === 1) await pending;
      markSets[body.student] = body.kind === "attendance"
        ? {absenceType:body.value} : {marks:{11:{value:body.value}}};
      const minimal = route.request().headers().prefer === "return=minimal";
      smallReplies.push(minimal);
      await route.fulfill({json: minimal ? {verified:true} : {verified:true,journal}});
    });
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    await page.locator(".student-fullname").nth(1).click();
    const modal = page.locator(".grade-list");
    const cursor = modal.locator('[aria-current="true"]');
    await expect(cursor).toContainText("Учебный студент 2");
    await page.keyboard.press("Control+5");
    await cursor.dispatchEvent("keydown",{key:"4",repeat:true});
    await page.keyboard.type("52");
    await expect(cursor).toContainText("Учебный студент 7");
    await page.keyboard.press("n");
    await page.keyboard.press("Escape");
    await expect(cursor).toContainText("Учебный студент 7");
    await cursor.dispatchEvent("keydown",{key:"н",bubbles:true,cancelable:true});
    await page.keyboard.press("1");
    await page.keyboard.type("52223545");
    await expect(cursor).toContainText("Учебный студент 16");
    await page.keyboard.press("Escape");
    await expect(modal).toBeVisible();
    await expect(modal.locator(".list-heading button")).toBeDisabled();
    await expect.poll(() => writes.length).toBe(1);
    release();
    await expect(modal.locator(".list-saved")).toHaveCount(11);
    assert.deepEqual(smallReplies, [false, ...Array(9).fill(true), false]);
    assert.deepEqual(writes, ["Five","Two","IsAbsentByNotValidReason","Five","Two","Two","Two","Three","Five","Four","Five"].map(
      (value,i) => [i === 0 ? 2 : i+5, 71, i === 2 ? undefined : 11, value, null]));
    await modal.getByRole("button",{name:"Закрыть"}).click();
    await expect(page.locator(".gradebook-table tbody tr").nth(1).locator(".edit-mark").last()).toContainText("5");
    await page.locator("button.lesson-date").last().click();
    await expect(cursor).toContainText("Учебный студент 1");
    await expect(modal.locator(".list-row .absence-unexcused")).toHaveText("НП");
    await expect(modal.locator(".list-row").nth(1).locator(".grade-five")).toHaveText("5");
    await page.keyboard.press("Escape");
  } finally {release();await browser.close();}
}));

test("Ввод по списку на телефоне различает пары, задания и не повторяет неподтверждённую запись", {timeout: 30000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  try {
    const page = await browser.newPage({viewport:{width:320,height:568}});
    await page.clock.setFixedTime(new Date(2026, 11, 12, 12));
    const subject = {id: 2, name: "Дизайн", editable:true, isAttendanceEditable:true};
    const students = Array.from({length: 9}, (_, i) => ({id: i+1, name:"Студент с длинной фамилией " + (i+1), startDate:null}));
    const tasks = [{id:10,topic:"Векторная графика"},{id:11,topic:"Макет и размещение графических объектов в редакторе"}];
    const journal = {students, lessons:[71,72].map(id=>({id,date:"2026-12-12",duration:2,tasks,markSets:{}}))};
    await page.route("**/api/schedule/timetable?*", route => route.fulfill({json: {
      days:[{date:"2026-12-12",lessons:[{lessons:[{studentGroup:{id:1},scheduleSubject:subject}]}]}],
    }}));
    const writes: unknown[] = [];
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id:4,startDate:"2000-01-01",endDate:"2099-12-31",scheduleSubjects:[subject]},
    ]}));
    await page.route("**/api/gradebook/entries/4/subjects/2", route => route.fulfill({json:journal}));
    await page.route("**/api/gradebook/grade?journal=1", async route => {
      const body = route.request().postDataJSON();
      writes.push([body.student,body.lesson,body.task,body.value]);
      await pending;
      await route.fulfill({json:{verified:false}});
    });
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    await page.locator(".student-fullname").first().click();
    const modal = page.locator(".grade-list");
    await expect(modal.locator(".list-row")).toHaveCount(0);
    await expect(modal.getByLabel("Занятие для ввода по списку")).toHaveValue("");
    await modal.getByLabel("Занятие для ввода по списку").selectOption("1");
    await expect(modal.locator(".list-row")).toHaveCount(0);
    await modal.getByLabel("Задание для ввода по списку").selectOption("11");
    for (const [width,height] of [[320,568],[390,844],[768,1024],[1366,768],[320,568]]) {
      await page.setViewportSize({width,height});
      await expect(modal.locator(".list-pad")).toBeInViewport({ratio:1});
      assert.ok(await modal.evaluate(d => d.scrollWidth<=d.clientWidth+1 && d.scrollHeight<=d.clientHeight+1));
    }
    await modal.getByRole("button",{name:"Пропустить"}).click();
    await modal.getByRole("button",{name:"4",exact:true}).click();
    await modal.getByRole("button",{name:"НБ",exact:true}).click();
    await modal.getByRole("button",{name:/Болел/}).click();
    await modal.getByRole("button",{name:"5",exact:true}).click();
    release();
    await expect(modal.locator(".list-result")).toContainText("Ввод остановлен");
    await expect(modal.locator(".list-unsaved small")).toHaveText(["Проверить","Не отправлено","Не отправлено"]);
    await page.keyboard.press("2");
    await modal.getByRole("button",{name:"Перечитать журнал"}).click();
    await expect(modal).toHaveCount(0);
    assert.deepEqual(writes,[[2,72,11,"Four"]]);
  } finally {release();await browser.close();}
}));

test("Быстрый ввод ждёт сверку, пропускает занятые ячейки и переходит на следующую страницу", {timeout: 25000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 760}});
    const subject = {id: 2, name: "Графика", editable: true};
    const students = Array.from({length: 7}, (_, i) => ({
      id: i + 1, name: "Студент " + (i + 1), startDate: i === 3 ? "2027-01-01" : null,
    }));
    const markSets: Record<number, unknown> = {
      2: {marks: {11: {value: "Four"}}},
      3: {absenceType: "IsAbsentByNotValidReason"},
      7: {marks: {11: {value: "Two"}}},
    };
    const tasks = [{id: 11, topic: "Графика"}];
    const journal = {students, lessons: [
      {id: 21, date: "2026-12-12", duration: 2, tasks, markSets},
      {id: 22, date: "2026-12-12", duration: 2, tasks: [...tasks, {id: 12, topic: "Макет"}], markSets: {}},
    ]};
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: "2000-01-01", endDate: "2099-12-31", scheduleSubjects: [subject]},
    ]}));
    await page.route("**/api/gradebook/entries/4/subjects/2", route => route.fulfill({json: journal}));
    const writes: unknown[] = [];
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/gradebook/grade?journal=1", async route => {
      const body = route.request().postDataJSON();
      writes.push([body.student, body.lesson, body.task, body.title, body.value, body.expected]);
      if (writes.length === 1) await pending;
      if (body.lesson === 22) return route.fulfill({json: {verified: false}});
      markSets[body.student] = {marks: {11: {value: body.value}}};
      return route.fulfill({json: {verified: true, journal}});
    });
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    const toggle = page.locator(".quick-toggle");
    const cursor = page.locator(".quick-selected");
    await toggle.click();
    await page.locator(".edit-mark").first().click();
    await expect(cursor).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(cursor).toHaveAccessibleName(/Студент 5/);
    await page.keyboard.press("ArrowUp");
    await expect(cursor).toHaveAccessibleName(/Студент 1/);
    await page.keyboard.press("5");
    await expect.poll(() => writes.length).toBe(1);
    await page.keyboard.press("4");
    await expect(cursor).toHaveAccessibleName(/Студент 1/);
    release();
    await expect(cursor).toHaveAccessibleName(/Студент 5/);
    await expect(cursor).toBeFocused();
    await cursor.dispatchEvent("keydown", {key: "5", repeat: true});
    await page.getByRole("button", {name: "Поставить 4"}).click();
    await expect(cursor).toHaveAccessibleName(/Студент 6/);
    await page.getByRole("button", {name: "Пропустить"}).click();
    await expect(cursor).toHaveCount(0);
    await expect(page.locator(".quick-info")).toContainText("До конца списка");
    await page.locator(".edit-mark").first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", {name: "Отмена"}).click();
    await page.locator(".edit-mark").nth(2).click();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    assert.deepEqual(writes, [[1,21,11,"Графика","Five",null], [5,21,11,"Графика","Four",null]]);

    await toggle.click();
    await page.locator(".edit-mark").nth(1).click();
    const assignment = page.getByLabel("Задание для быстрого ввода");
    await expect(assignment).toHaveValue("");
    await expect(page.locator(".quick-pad")).toBeHidden();
    await assignment.selectOption("12");
    await page.keyboard.press("3");
    await expect(page.locator(".quick-error")).toContainText("Сохранение не подтверждено");
    await page.keyboard.press("2");
    assert.deepEqual(writes[2], [5,22,12,"Макет","Three",null]);
    assert.equal(writes.length, 3);
    await page.getByRole("button", {name: "Перечитать журнал"}).click();
    await expect(toggle).toBeEnabled();
    await expect(page.locator(".quick-bar")).toBeHidden();
    await expect(page.locator(".edit-mark").first()).toContainText("4");
  } finally { await browser.close(); }
}));

test("Ввод без переключателя работает при наведении и клике, после записи курсор идёт вниз", {timeout: 20000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage({viewport: {width: 1366, height: 900}});
    const subject = {id: 2, name: "Графика", editable: true, isAttendanceEditable: true};
    const students = Array.from({length: 5}, (_, i) => ({id: i + 1, name: "Ученик " + (i + 1), startDate: null}));
    const original = {marks: {11: {value: "Four", isRequired: true}}};
    const markSets: Record<number, unknown> = {
      1: original,
      2: {absenceType: "IsAbsentByNotValidReason"},
    };
    const task = {id: 11, topic: "Графика"};
    const journal = {students, lessons: [
      {id: 21, date: "2026-12-12", duration: 2, tasks: [task], markSets},
      {id: 22, date: "2026-12-12", duration: 2, tasks: [task, {id: 12, topic: "Макет"}], markSets: {}},
    ]};
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: "2000-01-01", endDate: "2099-12-31", scheduleSubjects: [subject]},
    ]}));
    await page.route("**/api/gradebook/entries/4/subjects/2", route => route.fulfill({json: journal}));
    const writes: unknown[] = [];
    await page.route("**/api/gradebook/grade?journal=1", route => {
      const body = route.request().postDataJSON();
      writes.push([body.student, body.lesson, body.task, body.value, body.expected]);
      markSets[body.student] = {marks: {11: {value: body.value}}};
      return route.fulfill({json: {verified: true, journal}});
    });
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    const cell = (row: number, col = 0) => page.locator(".gradebook-table tbody tr").nth(row - 1).locator(".edit-mark").nth(col);
    const dialog = page.getByRole("dialog");
    await cell(1).hover();
    await expect(cell(1)).toHaveClass(/direct-target/);
    await page.keyboard.press("Control+5");
    await page.keyboard.press("4");
    await expect(page.locator("#toast")).toContainText("Уже стоит");
    assert.equal(writes.length, 0);
    await page.keyboard.press("5");
    await expect(cell(1)).toContainText("5");
    await expect(cell(3)).toBeFocused();
    await expect(page.locator(".quick-bar")).toBeHidden();
    await page.keyboard.press("4");
    await expect(cell(4)).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("3");
    assert.deepEqual(writes, [[1,21,11,"Five",original], [3,21,11,"Four",null]]);

    await cell(4).click();
    await expect(dialog.locator(".grade-shortcut")).toBeFocused();
    await page.keyboard.press("3");
    await expect(cell(5)).toBeFocused();
    await cell(2).hover();
    await page.keyboard.press("5");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".grade-shortcut")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await cell(5, 1).hover();
    await page.keyboard.press("2");
    await expect(dialog).toBeVisible();
    await page.getByLabel("Задание или посещаемость").selectOption("attendance");
    await page.getByLabel("Причина отсутствия").pressSequentially("2345");
    await page.getByRole("button", {name: "Отмена"}).click();
    await cell(5).hover();
    await page.mouse.move(1,1);
    await page.keyboard.press("2");
    assert.equal(writes.length, 3);
    await cell(5).focus();
    await page.keyboard.press("2");
    await expect(cell(5)).toContainText("2");
    assert.deepEqual(writes.slice(2), [[4,21,11,"Three",null],[5,21,11,"Two",null]]);
  } finally { await browser.close(); }
}));

test("НБ с клавиатуры и с телефона выбирает причину и переходит к следующей пустой строке", {timeout: 30000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage({viewport: {width: 1366, height: 900}});
    page.setDefaultTimeout(7000);
    await page.clock.setFixedTime(new Date(2026, 11, 12, 12));
    const subject = {id: 2, name: "Графика", editable: true, isAttendanceEditable: true};
    await page.route("**/api/schedule/timetable?*", route => route.fulfill({json: {
      days: [{date: "2026-12-12", lessons: [{lessons: [{studentGroup: {id: 1}, scheduleSubject: subject}]}]}],
    }}));
    const students = Array.from({length: 7}, (_, i) => ({id: i + 1, name: "Ученик " + (i + 1), startDate: null}));
    const task = {id: 11, topic: "Графика"};
    const lessons = [[task], [], [task, {id: 12, topic: "Цвет"}]].map((tasks, i) => ({
      id: 21 + i, date: "2026-12-12", duration: 2, tasks, markSets: {} as Record<number, unknown>,
    }));
    lessons[0].markSets[2] = {marks: {11: {value: "Five"}}};
    lessons[0].markSets[3] = {absenceType: "SickLeave", absenceReason: "Справка"};
    const journal = {students, lessons};
    const writes: unknown[] = [];
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: "2000-01-01", endDate: "2099-12-31", scheduleSubjects: [subject]},
    ]}));
    await page.route("**/api/gradebook/entries/4/subjects/2", route => route.fulfill({json: journal}));
    await page.route("**/api/gradebook/grade?journal=1", route => {
      const body = route.request().postDataJSON();
      writes.push([body.kind, body.lesson, body.student, body.value, body.reason, body.task, body.expected]);
      lessons[body.lesson - 21].markSets[body.student] = {absenceType: body.value, absenceReason: null};
      return route.fulfill({json: {verified: true, journal}});
    });
    const open = async () => {
      await page.goto(base);
      await page.locator("#today-content .lesson-card").first().click();
      await page.locator(".edit-mark").first().waitFor();
    };
    const cell = (row: number, col = 0) => page.locator(".gradebook-table tbody tr").nth(row - 1).locator(".edit-mark").nth(col);
    const picker = page.locator(".attendance-picker");
    const cursor = page.locator(".quick-selected");
    await open();
    await cell(1).hover();
    await page.keyboard.press("Control+n");
    await cell(1).dispatchEvent("keydown", {key: "н", repeat: true});
    await expect(picker).toHaveCount(0);
    await page.keyboard.press("n");
    await expect(picker).toContainText("Ученик 1");
    await page.keyboard.press("Escape");
    assert.equal(writes.length, 0);
    await cell(1).click();
    await page.locator(".grade-shortcut").dispatchEvent("keydown", {key: "н", bubbles: true, cancelable: true});
    await expect(picker).toBeVisible();
    await page.keyboard.press("1");
    await expect(cell(1)).toContainText("НП");
    await expect(cell(4)).toBeFocused();
    await page.keyboard.press("n");
    await page.keyboard.press("2");
    await expect(cell(4)).toContainText("УП");
    await expect(cell(5)).toBeFocused();
    for (const row of [2,3]) {
      await cell(row).hover();
      await page.keyboard.press("n");
      await expect(page.getByLabel("Задание или посещаемость")).toHaveValue("attendance");
      if (row === 3) await expect(page.getByLabel("Причина отсутствия")).toHaveValue("Справка");
      await page.keyboard.press("Escape");
    }
    await cell(1,2).hover();
    await page.keyboard.press("n");
    await expect(picker).toContainText("№3");
    await page.keyboard.press("4");
    await expect(cell(1,2)).toContainText("О");

    await page.setViewportSize({width: 320, height: 680});
    delete lessons[0].markSets[1];
    await open();
    await page.locator(".quick-toggle").click();
    await cell(1).click();
    await expect(page.locator(".quick-pad")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", {name: "НБ", exact: true}).click();
    await expect(picker).toBeVisible();
    await page.getByRole("button", {name: "Отмена"}).click();
    await page.keyboard.press("Escape");
    subject.editable = false;
    await open();
    await page.locator(".date-pages select").selectOption({index: 1});
    await page.locator(".quick-toggle").click();
    await cell(1).click();
    await expect(page.getByRole("button", {name: "Поставить 5"})).toHaveCount(0);
    await page.keyboard.press("5");
    await page.getByRole("button", {name: "НБ", exact: true}).click();
    await picker.getByRole("button", {name: /Болел/}).click();
    await expect(cursor).toHaveAccessibleName(/Ученик 2/);
    await expect(cell(1)).toContainText("Б");
    subject.isAttendanceEditable = false;
    subject.editable = true;
    await open();
    await cell(1).hover();
    await page.keyboard.press("n");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    assert.deepEqual(writes, [
      ["attendance",21,1,"IsAbsentByNotValidReason","",undefined,null],
      ["attendance",21,4,"IsAbsentByValidReason","",undefined,null],
      ["attendance",23,1,"IsLate","",undefined,null],
      ["attendance",22,1,"SickLeave","",undefined,null],
    ]);
  } finally { await browser.close(); }
}));

test("При конфликте НБ показывает обе версии одной пары без повторной записи", {timeout: 20000}, () => withServer(true, async base => {
  const browser = await chromium.launch({channel: "chromium"});
  try {
    const page = await browser.newPage();
    const subject = {id: 2, name: "Графика", editable: false, isAttendanceEditable: true};
    await page.route("**/api/gradebook/groups/1/entries", route => route.fulfill({json: [
      {id: 4, startDate: "2000-01-01", endDate: "2099-12-31", scheduleSubjects: [subject]},
    ]}));
    let reads = 0, writes = 0;
    await page.route("**/api/gradebook/entries/4/subjects/2", route => {
      reads++;
      return route.fulfill({json: {
        students: [{id: 1, name: "Студент", startDate: null}],
        lessons: [
          {id: 11, date: "2026-12-12", tasks: [], markSets: {1: {absenceType: "IsLate"}}},
          {id: 12, date: "2026-12-12", tasks: [], markSets: writes ? {1: {absenceType: "SickLeave"}} : {}},
        ],
      }});
    });
    await page.route("**/api/gradebook/grade?journal=1", route => {
      writes++;
      return route.fulfill({status: 409, json: {error: "Данные изменились."}});
    });
    await page.goto(base);
    await page.locator("#today-content .lesson-card").first().click();
    await page.locator(".edit-mark").last().hover();
    await page.keyboard.press("n");
    await page.keyboard.press("2");
    await expect(page.locator(".quick-error")).toContainText("В таблице было пусто. Вы выбрали УП. Сейчас в журнале Б.");
    await page.keyboard.press("4");
    assert.deepEqual([reads, writes], [2, 1]);
    await page.getByRole("button", {name: "Перечитать журнал"}).click();
    await expect(page.locator(".edit-mark").last()).toContainText("Б");
    assert.equal(writes, 1);
  } finally { await browser.close(); }
}));

async function signIn(base: string, login = "fixture", existingCookie = "") {
  const headers = {origin: base, "content-type": "application/json"};
  const response = await fetch(base + "/api/session", {
    method: "POST", headers: {...headers, cookie: existingCookie},
    body: JSON.stringify({login, password: "fixture"}),
  });
  assert.equal(response.status, 201);
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  const session = await response.json();
  assert.ok(session.version && !cookie.includes(session.version));
  return {...headers, cookie, "x-workspace-version": session.version};
}

test("Большой журнал сжимается, запрет gzip и приватность сеанса соблюдаются", () => withServer(false, async base => {
  const headers = await signIn(base);
  for (const path of ["/api/gradebook/entries/1/subjects/9","/app.js"]) {
    const read = (encoding:string) => fetch(base+path,{headers:{...headers,"accept-encoding":encoding}});
    const compressed = await read("gzip");
    const plain = await read("gzip;q=0, *;q=1");
    assert.equal(compressed.headers.get("content-encoding"),"gzip");
    assert.match(compressed.headers.get("vary")!,/Accept-Encoding/i);
    assert.equal(plain.headers.get("content-encoding"),null);
    assert.equal(compressed.headers.get("cache-control"),"no-store");
    assert.equal(await compressed.text(), await plain.text());
  }
  const session = await fetch(base+"/api/session",{headers});
  assert.equal(session.headers.get("content-encoding"),null);
  assert.equal(session.headers.get("etag"),null);
}));

test("Для фильтра по семестру API передаёт только номера групп", () => withServer(false, async base => {
  const headers = await signIn(base,"teacher");
  const url = base+"/api/schedule/timetable?teacherId=3&from=2026-11-01&to=2026-11-30";
  assert.deepEqual(await (await fetch(url+"&view=groups",{headers})).json(), {groupIds:["3"]});
  const full = await (await fetch(url,{headers})).json();
  assert.equal(full.days[0].lessons[0].lessons[0].studentGroup.name, "Учебная группа");
}));

test("Переход из расписания получает свежий журнал одним запросом, повтор экономит чтение периода и тело", () => withServer(false, async base => {
  const headers = await signIn(base,"teacher");
  const count = async () => (await (await fetch(base+"/api/diagnostics",{headers:{"x-ris-check":"1"}})).json()).lastFiveMinutes.responses;
  const url = base+"/api/gradebook/groups/3/subjects/2?date=2026-11-06";
  const first = await fetch(url,{headers});
  assert.equal(first.status,200);
  const payload = await first.json();
  assert.equal(payload.entry.id,1);
  assert.equal(payload.journal.students[0].id,5);
  assert.doesNotMatch(JSON.stringify(payload),/hidden/);
  const tag = first.headers.get("etag")!;
  assert.ok(tag);
  assert.match(first.headers.get("server-timing")!,/load;dur=/);
  const before = await count();
  const repeat = await fetch(url,{headers:{...headers,"if-none-match":tag}});
  assert.equal(repeat.status,304);
  assert.equal((await count())-before,1);
  const timingUrl = base + "/api/diagnostics?timing=1";
  assert.equal((await fetch(timingUrl,{headers:{"x-ris-check":"1",origin:base}})).status,404);
  const stats = await (await fetch(timingUrl,{headers:{"x-ris-check":"1"}})).json();
  assert.equal(stats.journal.count,2);
  assert.equal(stats.journal.unchanged,1);
  assert.ok(stats.journal.bytes > 0);
  const other = await signIn(base,"second");
  assert.equal((await fetch(url,{headers:{...other,"if-none-match":tag}})).status,200);
  assert.equal((await fetch(url.replace("2026-11","2027-01"),{headers})).status,404);
  assert.equal((await fetch(url.replace("11-06","11-32"),{headers})).status,400);
  const grade = {group:3,entry:1,subject:2,student:5,task:6,title:"Макет",date:"2026-11-06",lesson:4,expected:null,value:"Five",kind:"grade"};
  const response = await fetch(base+"/api/gradebook/grade?journal=1", {method:"PUT",
    headers:{...headers,prefer:"return=minimal"},body:JSON.stringify(grade)});
  assert.deepEqual(await response.json(),{verified:true});
  const updated = await fetch(url,{headers:{...headers,"if-none-match":tag}});
  assert.equal(updated.status,200);
  assert.equal((await updated.json()).journal.lessons[0].markSets[5].marks[6].value,"Five");
  assert.notEqual(updated.headers.get("etag"),tag);
  await fetch(base+"/api/session",{method:"DELETE",headers});
  assert.equal((await fetch(url,{headers:{...headers,"if-none-match":tag}})).status,401);
}));

test("Старая вкладка не может записать оценку или закрыть новый сеанс", () => withServer(false, async base => {
  const a = await signIn(base);
  const b = await signIn(base, "second", a.cookie);
  const mixed = {...a, cookie:b.cookie};
  const groups = base + "/api/gradebook/groups";
  assert.equal((await fetch(groups, {headers:a})).status,401);
  assert.equal((await fetch(groups, {headers:mixed})).status,401);
  for (const route of ["grade","task","topic"]) {
    const method = route === "task" ? "POST" : "PUT";
    const url = base + "/api/gradebook/" + route;
    assert.equal((await fetch(url, {method,headers:mixed})).status,401);
    assert.equal((await fetch(url, {method,headers:{origin:base,cookie:b.cookie}})).status,401);
    assert.equal((await fetch(url, {method,headers:{...b,origin:"https://another.test"}})).status,403);
  }
  assert.equal((await fetch(base+"/api/session",{method:"DELETE", headers:mixed})).status,401);
  assert.equal((await fetch(groups, {headers:b})).status,200);
}));

test("Режим просмотра блокирует все операции записи, но оставляет чтение и выход", () => withServer(false, async base => {
  const headers = await signIn(base);
  const entries = await (await fetch(base+"/api/gradebook/groups/3/entries",{headers})).json();
  assert.equal(entries[0].scheduleSubjects[0].editable,false);
  assert.equal(entries[0].scheduleSubjects[0].isAttendanceEditable,false);
  for (const route of ["grade","task","topic"]) {
    const method = route === "task" ? "POST" : "PUT";
    assert.equal((await fetch(base+"/api/gradebook/"+route,{method,headers})).status,503);
  }
  assert.equal((await fetch(base+"/api/gradebook/groups",{headers})).status,200);
  assert.equal((await fetch(base+"/api/session",{method:"DELETE",headers})).status,200);
},true));

test("Лимит записи общий для сеансов преподавателя, чтение и выход остаются доступны", () => withServer(false, async base => {
  const a = await signIn(base);
  const b = await signIn(base);
  const c = await signIn(base,"second");
  const write = (headers:typeof a) => fetch(base+"/api/gradebook/grade",{method:"PUT",headers,body:"{}"});
  for(let i=0;i<60;i++) assert.equal((await write(a)).status,400);
  const blocked = await write(b);
  assert.equal(blocked.status,429);
  assert.ok(Number(blocked.headers.get("retry-after"))>0);
  assert.equal((await write(c)).status,400);
  assert.equal((await fetch(base+"/api/gradebook/groups",{headers:b})).status,200);
  assert.equal((await fetch(base+"/api/session",{method:"DELETE",headers:b})).status,200);
}));

async function journalTabs(base:string, run:(a:import("@playwright/test").Page,b:import("@playwright/test").Page)=>Promise<void>) {
  const browser = await chromium.launch({channel:"chromium"});
  try {
    const context = await browser.newContext();
    const a = await context.newPage();
    await a.goto(base);
    await a.fill("#login","fixture");
    await a.fill("#password","fixture");
    await a.click("#login-form button[type=submit]");
    await expect(a.locator("#logout")).toBeVisible();
    const b = await context.newPage();
    await b.goto(base+"/#gradebook");
    await b.locator(".group-item").first().click();
    await b.locator(".subject-item").first().click();
    await expect(b.getByRole("rowheader").first()).toContainText("Учебный студент");
    await run(a,b);
  } finally {await browser.close();}
}

test("Выход убирает журнал из другой вкладки и возвращает обе к форме входа", {timeout:20000}, () =>
  withServer(false, base=>journalTabs(base,async(a,b)=>{
    await a.bringToFront();
    await a.click("#logout");
    await expect(a.locator("#login")).toBeVisible();
    await b.bringToFront();
    await expect(b.locator("#login")).toBeVisible();
    await expect(b.locator("body")).not.toContainText("Учебный студент");
    await b.goBack();
    await expect(b.locator("body")).not.toContainText("Учебный студент");
  })));

test("При потере сети сеанс закрыт на экране до подтверждённого выхода", {timeout:20000}, () =>
  withServer(false, base=>journalTabs(base,async(a,b)=>{
    await a.route("**/api/session",route=>route.abort(),{times:1});
    await a.click("#logout");
    await expect(a.getByText("Повторить выход")).toBeVisible();
    await expect(b.locator("body")).not.toContainText("Учебный студент");
    await b.reload();
    await expect(b.getByText("Завершить выход")).toBeVisible();
    await a.getByText("Повторить выход").click();
    await expect(b.locator("#login")).toBeVisible();
  })));

test("401 очищает уже открытый журнал, включая имена и редактор", {timeout:20000}, () =>
  withServer(false,base=>journalTabs(base,async(a,b)=>{
    await a.context().clearCookies();
    await b.click("#refresh-journal");
    await expect(b.locator("#login")).toBeVisible();
    await expect(b.locator("body")).not.toContainText("Учебный студент");
  })));

test("При восстановлении страницы проверяется версия сессии, старый журнал исчезает", {timeout:20000}, () =>
  withServer(false,base=>journalTabs(base,async(a,b)=>{
    await a.context().request.post(base+"/api/session",{headers:{origin:base},data:{login:"other",password:"fixture"}});
    await b.bringToFront();
    await b.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
    await expect(b.locator("#home")).toBeVisible();
    await expect(b.locator("body")).not.toContainText("Учебный студент");
    await expect(b.locator("#logout")).toBeVisible();
  })));

test("Неожиданный формат журнала не выводит технические поля и не разрешает запись", {timeout:20000}, () =>
  withServer(false,base=>journalTabs(base,async(_a,b)=>{
    await b.route("**/api/gradebook/entries/*/subjects/*",route=>route.fulfill({json:{internal:"private-fixture-field"}}));
    await b.click("#refresh-journal");
    await expect(b.locator("#journal-content .error-box")).toBeVisible();
    await expect(b.locator("body")).not.toContainText("private-fixture-field");
    await expect(b.locator("#journal-content button, .journal-issue")).toHaveCount(0);
  })));
