import test from "node:test";
import { monday, shift, key } from "../src/model";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
test("Журнал и каталог в расширении — одинаковые даты, пустая оценка, отсутствие, смена группы и ошибка структуры", async () => {
  const path = resolve("dist");
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
    headless: true,
  });
  try {
    const column = (entries: string[]) =>
      '<div class="lesson"><ins class="head"><span class="date"><span class="day">1</span><span class="month">дек.</span></span></ins>' +
      entries.map((e) => '<ins class="mark">' + e + "</ins>").join("") +
      "</div>";
    const names = ["Тест А", "Тест Б"]
      .map(
        (n) =>
          '<div class="rowStudent"><insstudent class="name">' +
          n +
          "</insstudent></div>",
      )
      .join("");
    const topics =
      '<dl class="panel-right"><dt class="tabs"><a class="active">Темы КТП</a></dt><dd class="view"><div><p><select x-ng-model="gradebook.workingProgram.selectedTopic" onchange="this.parentNode.nextElementSibling.textContent=this.selectedIndex?&quot;Векторная графика&quot;:&quot;Растровая графика&quot;"><option>Тема 1.6 (2 из 2 ч.)</option><option>Тема 1.10 (1 из 2 ч.)</option></select></p><b>Растровая графика</b></div></dd></dl>';
    const forms =
      '<label>Оценка<select id="grade" aria-label="Оценка"><option>4</option><option>5</option></select></label><label>Пропуск<input type="checkbox" id="absent"></label><button onclick="this.nextElementSibling.textContent=document.querySelector(&quot;#grade&quot;).value+(document.querySelector(&quot;#absent&quot;).checked?&quot; Н&quot;:&quot;&quot;)">Сохранить на стенде</button><output></output><button onclick="this.nextElementSibling.textContent=document.querySelector(&quot;.panel-right b&quot;).textContent">Выдать на стенде</button><span id="assigned"></span>';
    const journal =
      '<h1>Журнал группы X</h1><div class="gradebook-layout"><div class="toolbar"><div class="gradebook-teacher"><span>Преподаватель Крахмалёв Б.Р.</span></div><dl class="subject"><dt>Демо-предмет</dt></dl></div><div class="gradebook"><div class="viewport"><div class="students">' +
      names +
      '</div><div class="days">' +
      column(["<mark>4</mark>", ""]) +
      column(["<absence>Н</absence><mark>3</mark>", "<mark>5</mark>"]) +
      "</div></div></div>" +
      topics +
      forms +
      "</div>";
    const groups =
      '<table class="grid selectable"><thead><tr><th>Название</th><th>Код группы</th><th>Образовательная программа</th></tr></thead><tbody><tr><td>Группа Х</td><td>Т-1</td><td>Макет</td></tr></tbody></table>';
    const days = Array.from(
      { length: 7 },
      (_, i) =>
        '<dl class="' +
        (i ? "empty" : "") +
        '"><dt>' +
        key(shift(monday(new Date()), i))
          .split("-")
          .reverse()
          .join(".") +
        "</dt>" +
        (!i
          ? '<dd><div class="event"><div class="time">09:00–10:30</div><div class="lessons"><div class="lesson"><span class="group">гр. X</span><span class="subject">Демо-предмет</span></div></div></div></dd>'
          : "") +
        "</dl>",
    ).join("");
    const schedule =
      '<div class="timetable"><h2>Крахмалёв Богдан Романович</h2><div class="schedule-lessons"><div class="week">' +
      days +
      "</div></div></div>";
    const catalog = '<a href="#/gradebook/999">Группа X</a>';
    const other = journal
      .replace(
        "Демо-предмет</dt>",
        "Чужой предмет</dt><dd><a>Демо-предмет</a></dd>",
      )
      .replace("Крахмалёв Б.Р.", "Другой преподаватель")
      .replace("<mark>4</mark>", "<mark>9</mark>");
    const spa =
      "<body><script>const journal=" +
      JSON.stringify(journal) +
      ";const catalog=" +
      JSON.stringify(catalog) +
      ";const other=" +
      JSON.stringify(other) +
      ';let fromCatalog=location.hash==="#/gradebook";function render(){document.body.innerHTML=location.hash==="#/gradebook"?catalog:(fromCatalog?other:journal);const choice=document.querySelector(".subject dd a");if(choice)choice.onclick=()=>{document.querySelector(".subject dt").textContent="Демо-предмет";setTimeout(()=>{document.querySelector(".gradebook-teacher span").textContent="Крахмалёв Б.Р.";document.querySelector(".days mark").textContent="4"},80)}}onhashchange=render;render()</script>';
    const paging =
      '<ul class="pager"><li class="active"><span>1</span></li><li><span>2</span></li></ul><script>document.querySelectorAll(".pager span").forEach((el,i)=>el.onclick=()=>{document.querySelector(".pager .active").classList.remove("active");el.parentNode.classList.add("active");document.querySelector("tbody td").textContent=i?"Другая группа":"Группа Х"})</script>';
    await ctx.route("https://prof.obramur.ru/**", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: route.request().url().includes("/people/")
          ? groups + paging
          : route.request().url().includes("/schedule/")
            ? schedule
            : spa,
      }),
    );
    const page = await ctx.newPage();
    await page.goto("https://prof.obramur.ru/journal/#/gradebook/999");
    await expect(
      page.getByRole("heading", { name: "Журнал успеваемости" }),
    ).toBeVisible();
    await expect(page.locator(".sheet tbody tr")).toHaveCount(2);
    await expect(
      page.locator(".sheet tbody tr").first().locator("td"),
    ).toHaveText(["4", "Отсутствие · Н / 3"]);
    await expect(page.locator(".sheet .grade-3")).toHaveText("3");
    await expect(page.locator(".sheet .grade-5")).toHaveText("5");
    await page.getByRole("searchbox").fill("Тест Б");
    await expect(page.locator(".sheet tbody td")).toHaveText(["—", "5"]);
    await page.evaluate(() =>
      document.querySelector(".days .lesson .mark")?.remove(),
    );
    await expect(page.getByText(/Строки журнала ещё/)).toBeVisible();
    await expect(page.locator(".journal .row")).toHaveCount(0);
    await page.getByRole("link", { name: "Учебные группы" }).click();
    await expect(page.locator(".group-list")).toContainText("Т-1");
    await page.getByRole("searchbox").fill("Другая");
    await expect(page.locator(".group-list")).toContainText("Другая группа");
    await page.getByRole("searchbox").fill("");
    await page.getByRole("button", { name: "2", exact: true }).click();
    await expect(page.locator(".group-list")).toContainText("Другая группа");
    await page.goto("https://prof.obramur.ru/schedule/#/timetable/teacher/336");
    await page.locator(".card summary").click();
    await expect(page.locator(".card .sheet tbody tr")).toHaveCount(2);
    await expect(
      page.locator(".card .sheet tbody tr").first().locator("td"),
    ).toHaveText(["4", "Отсутствие · Н / 3"]);
    await expect
      .poll(
        () => ctx.pages().filter((p) => p.url().includes("/journal/")).length,
      )
      .toBe(0);
    await page
      .getByRole("button", { name: "Выданные темы", exact: true })
      .click();
    await expect(
      page.getByText("Портал пока не показал список проведённых занятий."),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Выданные темы", exact: true })
      .click();
    await expect(
      page.getByText("Портал пока не показал список проведённых занятий."),
    ).toHaveCount(0);
    const topicsButton = page.getByRole("button", {
      name: "Темы КТП",
      exact: true,
    });
    await topicsButton.evaluate((b) => {
      (b as HTMLButtonElement).click();
      (b as HTMLButtonElement).click();
    });
    await expect(topicsButton).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".topic-list")).toHaveCount(0);
    await topicsButton.click();
    await expect(page.locator(".topic-list article")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "Темы КТП", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Темы КТП", exact: true }).click();
    await expect(page.locator(".topic-list")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Темы КТП", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "Темы КТП", exact: true }).click();
    await expect(page.locator(".topic-list article")).toHaveCount(2);
    await expect(page.locator(".topic.done")).toContainText(
      "Растровая графика",
    );
    await expect(page.locator(".topic.done .topic-status")).toHaveText(
      "Выдано",
    );
    await expect(page.locator(".topic.partial")).toContainText(
      "Векторная графика",
    );
    await expect(page.locator(".topic.partial .topic-status")).toHaveText(
      "Частично выдано",
    );
    await page.getByLabel("Найти тему КТП").fill("Векторная");
    await expect(page.locator(".topic-list article")).toHaveCount(1);
    await page.getByRole("button", { name: "Открыть тему в журнале" }).click();
    const frame = page.frameLocator(".native-panel iframe");
    await expect(page.locator(".native-panel iframe")).toBeVisible();
    await expect(
      frame.getByRole("heading", { name: "Журнал группы X" }),
    ).toBeVisible();
    await expect(frame.getByText("RISОбраз / Assistant")).toHaveCount(0);
    await expect(frame.locator(".panel-right b")).toHaveText(
      "Векторная графика",
    );
    await expect(frame.locator("output")).toBeEmpty();
    await frame.getByLabel("Оценка", { exact: true }).selectOption("5");
    await frame.getByLabel("Пропуск").check();
    await frame.getByRole("button", { name: "Сохранить на стенде" }).click();
    await expect(frame.locator("output")).toHaveText("5 Н");
    await expect(frame.locator("#assigned")).toBeEmpty();
    await frame.getByRole("button", { name: "Выдать на стенде" }).click();
    await expect(frame.locator("#assigned")).toHaveText("Векторная графика");
    await page.getByRole("button", { name: "Закрыть журнал" }).click();
    await expect(page.locator(".native-panel iframe")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Оценки и посещаемость" }),
    ).toHaveAttribute("aria-expanded", "false");
    await page
      .getByRole("button", { name: "Оценки и посещаемость", exact: true })
      .click();
    await expect(page.locator(".native-panel iframe")).toBeVisible();
    await page
      .getByRole("button", { name: "Оценки и посещаемость", exact: true })
      .click();
    await expect(page.locator(".native-panel iframe")).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});
