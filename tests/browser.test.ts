import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { monday, shift, key } from "../src/model";
test("MV3 в изолированном Chrome — демо, чтение DOM, возврат, SPA, offline и авторизация", async () => {
  const extension = resolve("dist");
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
  try {
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;
    const p = await ctx.newPage();
    await p.goto("chrome-extension://" + id + "/demo.html");
    await expect(p.locator(".card")).toHaveCount(8);
    await p.setViewportSize({ width: 1440, height: 900 });
    const columns = () =>
      p
        .locator(".grid")
        .evaluate(
          (e) => getComputedStyle(e).gridTemplateColumns.split(" ").length,
        );
    assert.ok((await columns()) > 1);
    assert.ok((await p.locator(".wrap").boundingBox())!.width > 1380);
    await expect(
      p.getByRole("button", { name: "Демо", exact: true }),
    ).toHaveCount(0);
    const first = p.locator(".card").first();
    await first.locator("summary").click();
    const dayWidth = (await p.locator(".day:has(.card[open])").boundingBox())!
      .width;
    assert.ok(
      Math.abs(dayWidth - (await p.locator(".grid").boundingBox())!.width) < 1,
    );
    await p.setViewportSize({ width: 390, height: 844 });
    assert.equal(await columns(), 1);
    assert.ok(
      await p.locator(".shell").evaluate((e) => e.scrollWidth <= e.clientWidth),
    );
    await first.getByRole("button", { name: "Студенты", exact: true }).click();
    await first.getByRole("searchbox").fill("нет совпадений");
    await expect(first.getByText("Совпадений нет.")).toBeVisible();
    for (const name of ["Оценки", "Посещаемость", "КТП"]) {
      await first.getByRole("button", { name, exact: true }).click();
      await expect(first.locator(".panel")).not.toBeEmpty();
    }
    const range = await p.locator(".toolbar h2").innerText();
    await p.getByLabel("Следующая неделя").click();
    await expect(p.locator(".toolbar h2")).not.toHaveText(range);
    await p.getByRole("button", { name: "Сегодня", exact: true }).click();
    await expect(p.locator(".toolbar h2")).toHaveText(range);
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
        (i
          ? ""
          : '<dd><div class="event"><div class="time">09:00–10:30</div><div class="lessons"><div class="lesson"><span class="subject">Тестовая пара</span></div></div></div></dd>') +
        "</dl>",
    ).join("");
    const requests: string[] = [];
    await ctx.route("https://prof.obramur.ru/**", (route) => {
      requests.push(route.request().method());
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body:
          new URL(route.request().url()).pathname === "/schedule/"
            ? '<div class="timetable"><h2>Группа X</h2><div class="schedule-lessons"><div class="week">' +
              days +
              "</div></div></div>"
            : '<input type="password">',
      });
    });
    await p.goto(
      "https://prof.obramur.ru/schedule/#/timetable/studentGroup/123",
    );
    await expect(p.locator(".card")).toHaveCount(1);
    await expect(p.locator(".subject strong")).toHaveText("Тестовая пара");
    await p.reload();
    await expect(p.locator(".card")).toHaveCount(1);
    await p.getByLabel("Следующая неделя").click();
    await expect(
      p.getByText("Расписание недоступно", { exact: true }),
    ).toBeVisible();
    await p.getByRole("button", { name: "Сегодня", exact: true }).click();
    await ctx.setOffline(true);
    await expect(p.getByText("Нет соединения с порталом.")).toBeVisible();
    await ctx.setOffline(false);
    await expect(p.locator(".card")).toHaveCount(1);
    await p.getByRole("button", { name: /Оригинальный/ }).click();
    await expect(
      p.getByRole("button", { name: "RISОбраз Assistant" }),
    ).toBeVisible();
    await expect(p.locator(".timetable h2")).toHaveText("Группа X");
    await p.getByRole("button", { name: "RISОбраз Assistant" }).click();
    await expect(p.locator(".card")).toHaveCount(1);
    await p.evaluate(() => {
      location.hash = "/timetable";
    });
    await expect(p.locator("dialog")).toHaveCount(0);
    await p.goto("https://prof.obramur.ru/");
    await expect(p.locator("input[type=password]")).toBeVisible();
    await expect(p.locator("dialog")).toHaveCount(0);
    assert.ok(requests.every((m) => m === "GET"));
  } finally {
    await ctx.close();
  }
});
