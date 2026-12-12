import { build } from "esbuild";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { build as fingerprint, release } from "./api/release.mjs";
await mkdir("dist", { recursive: true });
await build({
  entryPoints: ["src/portal.ts", "src/demo.ts", "src/worker.ts"],
  bundle: true,
  outdir: "dist",
  loader: { ".css": "text" },
  target: "chrome110",
  format: "iife",
});
for (const file of ["manifest.json", "demo.html"])
  await copyFile(file, "dist/" + file);

await mkdir("output", { recursive: true });
await writeFile("output/web-release.json", JSON.stringify({ build: fingerprint, release }) + "\n");
console.log(`Сайт · сборка ${release} · ${fingerprint}`);
