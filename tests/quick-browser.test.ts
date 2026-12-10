import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { chromium, expect } from "@playwright/test";
import { key, monday, shift } from "../src/model";

test("Быстрый ввод из расписания, сверка изменений, НБ и выдача часов КТП", async () => {
  const extension = resolve("dist"),
    require = createRequire(import.meta.url);
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
  try {
    ctx.setDefaultTimeout(12000);
    const start = monday(new Date()),
      today = key(new Date());
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = key(shift(start, i)),
        slot = d === today;
      return (
        '<dl class="' +
        (slot ? "" : "empty") +
        '"><dt>' +
        d.split("-").reverse().join(".") +
        "</dt>" +
        (slot
          ? '<dd><div class="event"><div class="time">09:00–10:30</div><div class="lessons"><div class="lesson"><span class="group">гр. X</span><span class="subject">Дизайн</span></div></div></div></dd>'
          : "") +
        "</dl>"
      );
    }).join("");
    const schedule =
      '<div class="timetable"><h2>Крахмалёв Богдан Романович</h2><div class="schedule-lessons"><div class="week">' +
      days +
      "</div></div></div>";
    const journal = readFileSync(resolve("tests/quick-journal.html"), "utf8");
    const assets: Record<string, string> = {
      "/test-jquery.js": require.resolve("jquery/dist/jquery.js"),
      "/test-jquery-ui.js": require.resolve("jquery-ui-dist/jquery-ui.js"),
    };
    await ctx.route("https://prof.obramur.ru/**", (r) => {
      const path = new URL(r.request().url()).pathname;
      return assets[path]
        ? r.fulfill({
            path: assets[path],
            contentType: "application/javascript",
          })
        : r.fulfill({
            body: path === "/schedule/" ? schedule : journal,
            contentType: "text/html; charset=utf-8",
          });
    });
    const page = await ctx.newPage();
    await page.goto("https://prof.obramur.ru/schedule/#/timetable/teacher/336");
    await page.locator(".card summary").click();
    const target = page.getByRole("button", { name: /^Студент Б ·/ }),
      save = page.getByRole("button", { name: "Сохранить отметки" });
    const close = page.locator(".quick-editor .tabs button").nth(1);
    await target.click();
    await expect(save).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Зачёт", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Зачёт", exact: true }).click();
    await expect(page.getByLabel("Текущая оценка")).toHaveText("Зачёт");
    await page.getByRole("button", { name: "5", exact: true }).click();
    await expect(save).toBeEnabled();
    await close.click();
    await expect(close).toHaveText("Удалить черновик");
    await close.click();
    await expect(target).toHaveText("4");
    await target.click();
    await page.getByRole("button", { name: "5", exact: true }).click();
    await page
      .getByLabel("Посещаемость", { exact: true })
      .selectOption("unexcused");
    await page.getByLabel("Причина", { exact: true }).fill("Тест");
    await save.dblclick();
    await expect(target).toHaveText("Отсутствие · НБ / 5");
    const storage = () =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("test-journal") || "{}"),
      );
    expect(await storage()).toMatchObject({
      grade: "5",
      reason: "Тест",
      writes: 1,
    });
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Отметки сохранены в журнале." }),
    ).toBeVisible();
    await target.click();
    await page.getByRole("button", { name: "2", exact: true }).click();
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem("test-journal")!);
      s.reason = "Другая причина";
      localStorage.setItem("test-journal", JSON.stringify(s));
    });
    await save.click();
    await expect(page.locator(".quick-status")).toContainText(
      "Журнал изменился",
    );
    expect((await storage()).writes).toBe(1);
    await close.click();
    await expect(close).toHaveText("Удалить черновик");
    await close.click();
    await expect(target).toHaveText("Отсутствие · НБ / 5");
    await target.click();
    await page.getByRole("button", { name: "2", exact: true }).click();
    await page.evaluate(() => localStorage.setItem("test-skip-save", "1"));
    await save.click();
    await expect(page.locator(".quick-status")).toContainText("другие данные");
    await expect(save).toBeDisabled();
    await page.evaluate(() => localStorage.removeItem("test-skip-save"));
    await close.click();
    const catalog = page.getByRole("button", { name: "Темы КТП", exact: true });
    await catalog.click();
    await expect(catalog).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Назначить на занятие" }).click();
    await page.getByRole("button", { name: "Подготовить выдачу" }).click();
    const hours = page.getByLabel("Часы этой работы");
    await expect(hours).toHaveValue("2");
    const due = page.getByLabel("Срок выполнения задания");
    await expect(due).toHaveValue("10.12.2026");
    expect((await storage()).hours).toBe(0);
    await hours.fill("1");
    await due.fill("15.12.2026");
    await page
      .getByRole("button", { name: "Выдать тему", exact: true })
      .click();
    await expect(page.locator(".quick-editor")).toHaveCount(0);
    expect(await storage()).toMatchObject({
      hours: 1,
      due: "15.12.2026",
      writes: 2,
    });
    const original = await ctx.newPage();
    await original.goto("https://prof.obramur.ru/journal/#/gradebook/111");
    await expect(original.locator(".gradebook .days .topic")).toHaveText(
      "Векторная графика",
    );
    await expect(original.locator(".gradebook .days .mark")).toHaveText([
      "3",
      "НБ5",
    ]);
  } finally {
    await ctx.close();
  }
});
