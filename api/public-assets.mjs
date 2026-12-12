import { readFile } from "node:fs/promises";
import { extname } from "node:path";

const mime = {".html":"text/html", ".css":"text/css", ".js":"text/javascript", ".svg":"image/svg+xml"};
const files = new Set(["index.html","styles.css","app.js","session.js","ktp-slots.js","theme.js","brand.svg","brand-light.svg","brand-icon.svg","ui-icons.svg"]);

export async function publicAsset(pathname) {
  const name = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!files.has(name)) return null;
  return {name, type:mime[extname(name)] + "; charset=utf-8", body:await readFile(new URL("./public/"+name,import.meta.url))};
}
