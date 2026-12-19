import { createHmac } from "node:crypto";
import { gzip } from "node:zlib";
import { promisify } from "node:util";

const compress = promisify(gzip);
const minimum = 1024;

export function acceptsGzip(header = "") {
  let wildcard = false;
  for (const part of header.toLowerCase().split(",")) {
    const [encoding, ...parameters] = part.trim().split(/\s*;\s*/);
    const quality = parameters.find(p => /^q\s*=/.test(p));
    const accepted = quality === undefined || Number(quality.split("=")[1]) > 0;
    if (encoding === "gzip") return accepted;
    if (encoding === "*") wildcard = accepted;
  }
  return wildcard;
}

export async function compressedBody(body, level = 3) {
  if (body.length < minimum) return null;
  try {
    const result = await compress(body, {level});
    return result.length < body.length ? result : null;
  } catch {
    // An encoding failure must not turn a verified write into a failed save.
    return null;
  }
}

// Only workspace data goes through here. Login, session, diagnostics and error
// responses never carry compressed secrets or validators.
export async function sendWorkspace(response, data, {start, scope, check, report}) {
  const request = response.req;
  const loaded = performance.now();
  const raw = Buffer.from(JSON.stringify(data));
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Accept-Encoding",
  };
  if (scope) {
    // The validator is scoped to this login. Compare only after a new portal read.
    headers.ETag = 'W/"' + createHmac("sha256", scope).update(raw).digest("base64url") + '"';
  }
  const same = !!scope && request.headers["if-none-match"] === headers.ETag;
  const compressed = !same && acceptsGzip(request.headers["accept-encoding"]) && await compressedBody(raw);
  if (response.destroyed) return;
  check();
  const body = compressed || raw;
  if (compressed) headers["Content-Encoding"] = "gzip";
  if (!same) headers["Content-Length"] = body.length;
  const elapsed = performance.now() - start;
  const load = loaded - start;
  headers["Server-Timing"] = "load;dur=" + load.toFixed(1) + ", encode;dur=" + (elapsed-load).toFixed(1);
  report?.(load, elapsed, same ? 0 : body.length);
  response.writeHead(same ? 304 : 200, headers);
  response.end(same ? undefined : body);
}
