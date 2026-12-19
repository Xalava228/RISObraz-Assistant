// Run with node tests/benchmark-journal.mjs. Only synthetic data and a loopback server.
import { fork } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "@playwright/test";
const server = fork(new URL("../api/server.mjs", import.meta.url), {
  silent: true, execArgv: ["--import",new URL("./fixtures/performance-portal.mjs", import.meta.url).href],
  env: {...process.env,PORT:"0",RISOBRAZ_API_PORT:"0",RISOBRAZ_PUBLIC_ORIGIN:"",RENDER:"",RISOBRAZ_PUBLIC_PROXY:""},
});
const calls = [];
server.on("message", k => calls.push(k));
let browser;
try {
  const first = await once(server.stdout,"data");
  const base = first[0].toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base);
  browser = await chromium.launch({channel:"chromium"});
  const page = await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(10000);
  // Keep the browser's real Performance API while selecting a repeatable teaching date.
  await page.addInitScript(() => {
    const OriginalDate = Date;
    window.Date = class extends OriginalDate {
      constructor(...args) { if (args.length) super(...args); else super(2026,11,11,9); }
    };
  });
  const network = await page.context().newCDPSession(page);
  await network.send("Network.enable");
  await network.send("Network.emulateNetworkConditions",{
    offline:false,latency:Number(process.env.BENCH_RTT ?? 80),downloadThroughput:Number(process.env.BENCH_BYTES ?? 500000),
    uploadThroughput:500000,
  });
  const click = selector => page.locator(selector).first().click();
  const card = "#today-content .lesson-card";
  await page.goto(base);
  await page.locator("#login").waitFor();
  const startup = await page.evaluate(() => {
    const resources = performance.getEntriesByType("resource");
    const session = resources.find(r => r.name.endsWith("/api/session"));
    return {loginMs:Math.round(session.responseEnd), staticBytes:resources.filter(r =>
      !r.name.includes("/api/")).reduce((total, entry) => total + entry.encodedBodySize, 0)};
  });
  console.log(JSON.stringify(startup));
  await page.locator("#login").fill("teacher");
  await page.locator("#password").fill("fixture");
  await click("#login-form button[type=submit]");
  await page.locator(card).first().waitFor();
  const results = [];
  for (const run of [1,2,3]) {
    if (run > 1) await click('#workspace-nav a[href="#home"]');
    calls.length = 0;
    await page.evaluate(() => performance.clearResourceTimings());
    await page.locator(card).first().evaluate(button => {
      const observer = new MutationObserver(() => {
        if (document.querySelector(".gradebook-table .edit-mark")) {
          observer.disconnect();
          performance.mark("ready");
        }
      });
      observer.observe(document.querySelector("#journal-content"), {childList:true,subtree:true});
      performance.mark("open");
      button.click();
    });
    await page.locator(".gradebook-table .edit-mark").first().waitFor();
    const result = await page.evaluate(() => {
      const now = performance.getEntriesByName("ready").at(-1).startTime;
      const start = performance.getEntriesByName("open").at(-1).startTime;
      const resources = performance.getEntriesByType("resource").filter(r => r.name.includes("/api/gradebook/"));
      return {ms: Math.round(now-start),requests: resources.length,
        bytes: resources.reduce((s,r)=>s+r.encodedBodySize,0),
        renderMs:Math.round(now-Math.max(start,...resources.map(r=>r.responseEnd)))};
    });
    const row = {run,...result,portal:calls.filter(k=>k==="entries" || k==="journal").length};
    results.push(row);
    console.log(JSON.stringify(row));
  }
  assert.equal(await page.locator(".ktp-card").count(),0);
  await click(".journal-topics");
  await page.locator(".ktp-card").last().waitFor();
  assert.equal(await page.locator(".ktp-card").count(),120);
  assert.ok(await page.locator(".ktp-card").first().evaluate(element =>
    element.getBoundingClientRect().bottom <= innerHeight),
    "Opening KTP should bring the first complete card into view");
  if (process.argv.includes("--check")) {
    assert.ok(results.every(row => row.requests === 1), "Each click needs one API call");
    assert.ok(results[0].bytes > 0 && results[0].portal === 2, "First opening must check period and journal");
    assert.ok(results.every(row => row.bytes < 110000), "Large journal exceeds 110 KB over the wire");
    assert.ok(results.slice(1).every(row => row.portal === 1 && row.bytes === 0),
      "Repeated opening must recheck the portal without retransmitting an unchanged journal");
    calls.length = 0;
    const refreshed = page.waitForResponse(r => r.url().includes("/api/gradebook/entries/"));
    await click("#refresh-journal");
    const response = await refreshed;
    assert.equal(response.status(),200);
    assert.equal(response.request().headers()["x-refresh"],"1");
    assert.equal((await response.json()).students.length,32);
    assert.deepEqual(calls,["journal"]);
    await page.locator(".ktp-card").last().waitFor();
  }
} finally {
  await browser?.close();
  server.kill();
}
