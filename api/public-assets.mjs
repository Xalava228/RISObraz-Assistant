import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { compressedBody } from "./transfer.mjs";

const mime = {".html":"text/html", ".css":"text/css", ".js":"text/javascript", ".svg":"image/svg+xml"};
const files = new Set([
  "index.html", "styles.css", "app.js", "session.js", "ktp-slots.js", "theme.js", "journal-lookup.js",
  "calendar.js", "schedule.js", "timetable.js", "ui.js", "attendance.js", "grade-list.js", "local-data.js", "subgroups.js",
  "brand.svg", "brand-light.svg", "brand-icon.svg", "ui-icons.svg", "waves.js",
]);

// Read the allowlist once so an edit on disk cannot mix two releases in one process.
const assets = new Map(await Promise.all([...files].map(async name => {
  const body = await readFile(new URL("./public/" + name, import.meta.url));
  const media = mime[extname(name)];
  const type = media.startsWith("text/") ? media + "; charset=utf-8" : media;
  return [name, { name, type, body, gzip: await compressedBody(body, 6) }];
})));

export function publicAsset(pathname) {
  return assets.get(pathname === "/" ? "index.html" : pathname.slice(1)) ?? null;
}

export function assetEntries() {
  return assets.values();
}
