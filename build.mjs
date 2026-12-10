import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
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
