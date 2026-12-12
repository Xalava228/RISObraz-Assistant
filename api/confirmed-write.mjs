import { setTimeout as delay } from "node:timers/promises";
import { PortalError } from "./portal-client.mjs";

// A lost response can follow a committed write. Only retry the read.
export async function confirmedWrite(write, check, message) {
  let receipt;
  try { receipt = await write(); }
  catch (error) { if ([401, 403, 429, 503].includes(error.status)) throw error; }
  for (const wait of [0, 250, 750]) {
    if (wait) await delay(wait);
    try {
      const match = await check(receipt);
      if (match) return match;
    } catch (error) {
      if ([401, 403].includes(error.status)) throw error;
      if (error.status === 429) throw new PortalError(message + " " + error.message, 429, error.retryAfter);
    }
  }
  throw new PortalError(message, 502);
}
