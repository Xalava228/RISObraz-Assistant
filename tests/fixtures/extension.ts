import { resolve } from "node:path";
import { chromium } from "@playwright/test";

export async function launchExtension() {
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
    // The first page asks the MV3 worker to open a second, background tab.
    // A new Chromium profile can still be registering that worker on CI.
    const worker = ctx.serviceWorkers()[0] ??
      await ctx.waitForEvent("serviceworker", { timeout: 12000 });
    const id = await worker.evaluate(() => chrome.runtime.id);
    if (!id) throw new Error("Расширение не запустилось");
    return { ctx, id };
  } catch (error) {
    await ctx.close();
    throw error;
  }
}
