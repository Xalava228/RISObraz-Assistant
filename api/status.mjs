import { fileURLToPath } from "node:url";
import { build } from "./release.mjs";

// Use the same configuration as the scheduled task, without printing its contents.
try {
  process.loadEnvFile(fileURLToPath(new URL("./funnel.env", import.meta.url)));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

async function get(url, headers = {}) {
  const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error();
  return response;
}

async function localStatus() {
  const port = Number(process.env.RISOBRAZ_API_PORT || 4179);
  const url = "http://127.0.0.1:" + port + "/api/diagnostics?timing=1";
  try {
    const [stats, health] = await Promise.all([
      get(url, { "X-RIS-Check": "1" }), get(new URL("/api/health", url)),
    ]);
    const data = await stats.json();
    const version = await health.json();
    if (version.build !== build) {
      console.error("Сервер запущен с другой версией кода. Проверьте папку и перезапустите приложение.");
      process.exitCode = 1;
    }
    const counts = data.lastFiveMinutes;
    if (data.journal?.count) {
      const {count, unchanged, averageLoadMs, averageEncodeMs, maxMs, bytes} = data.journal;
      console.log(`Журналы за 5 мин · открытий ${count} · без изменений ${unchanged} · объём ${Math.round(bytes / 1000)} КБ`);
      console.log(`На сервере в среднем · загрузка ${averageLoadMs} мс · подготовка ответа ${averageEncodeMs} мс · максимум всего ${maxMs} мс`);
    }
    const mode = data.writesEnabled ? "запись разрешена" : "только просмотр";
    console.log(`Сервер на порту ${port} работает ${Math.floor(data.uptimeSeconds / 60)} мин, ${mode}.`);
    const { responses, failures, throttled, invalid, unconfirmed } = counts;
    if (responses + failures + throttled + invalid === 0) {
      console.log("За последние 5 минут запросов к порталу не было. Доступность портала неизвестна.");
    } else {
      console.log(`Портал за 5 мин · обычных ответов ${responses} · сбоев связи или сервера ${failures} · ограничений ${throttled} · ошибок формата ${invalid}`);
    }
    if (unconfirmed) console.log(`Нет подтверждения для ${unconfirmed} операций. Перечитайте журнал перед повторной записью.`);
    if (failures || throttled || invalid || unconfirmed) process.exitCode = 1;
  } catch {
    console.error(`Нет данных диагностики на порту ${port}. Проверьте запуск и версию сервера.`);
    process.exitCode = 1;
  }
}

async function publicStatus() {
  const origin = process.env.RISOBRAZ_PUBLIC_ORIGIN?.trim();
  if (!origin) return;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin) throw new Error();
    const [health, page] = await Promise.all([get(origin + "/api/health"), get(origin + "/")]);
    const version = await health.json();
    if (!version.ok || !(await page.text()).includes('id="login-form"')) throw new Error();
    if (version.build !== build || page.headers.get("x-ris-build") !== build) {
      console.error("Сборка по публичной ссылке отличается от файлов проекта. Проверьте порт и перезапустите приложение.");
      process.exitCode = 1;
      return;
    }
    console.log(`Публичная ссылка открывается. Страница входа и API совпадают с проектом · сборка ${version.release}.`);
  } catch {
    console.error("Не удалось проверить публичную ссылку. Проверьте адрес, интернет и HTTPS.");
    process.exitCode = 1;
  }
}

await Promise.all([localStatus(), publicStatus()]);
