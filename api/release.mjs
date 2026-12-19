import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { assetEntries } from "./public-assets.mjs";

function revision() {
  const git = (...args) => execFileSync("git", args, {
    cwd: new URL("../", import.meta.url), encoding: "utf8", windowsHide: true,
    timeout: 2000, stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  try {
    if (git("rev-parse", "--show-prefix") || git("status", "--porcelain", "--", "api")) return null;
    const head = git("rev-parse", "HEAD");
    return /^[a-f0-9]{40,64}$/.test(head) ? head.slice(0, 7) : null;
  } catch {
    return null; // A standalone deployment may not contain Git.
  }
}

const digest = createHash("sha256");
function include(name, body) {
  const bytes = body.toString("utf8").replaceAll("\r\n", "\n");
  digest.update(name).update("\0").update(bytes).update("\0");
}
for (const asset of assetEntries()) include(asset.name, asset.body);
for (const file of ["server", "portal-client", "public-assets", "release", "diagnostics", "traffic",
  "confirmed-write", "save-grade", "issue-topic", "add-task", "workspace-data", "transfer", "workspace-reads"]) {
  include(file, await readFile(new URL("./" + file + ".mjs", import.meta.url)));
}

export const build = digest.digest("hex").slice(0, 16);

// Task Scheduler may start Node with no Git in PATH. Only accept metadata
// produced for the exact files loaded by this process.
export function matchingRevision(stamp, fingerprint) {
  return stamp?.build === fingerprint && typeof stamp.release === "string" &&
    /^[a-f0-9]{7}$/.test(stamp.release) ? stamp.release : null;
}

async function preparedRevision() {
  try {
    const stamp = await readFile(new URL("../output/web-release.json", import.meta.url), "utf8");
    return matchingRevision(JSON.parse(stamp), build);
  } catch {
    return null;
  }
}

export const release = revision() ?? await preparedRevision() ?? build.slice(0, 8);
