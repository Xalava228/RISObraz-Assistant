// One bucket per second. No request URLs, bodies, headers or identities.
const seconds = 300;

function counters() {
  return { responses: 0, failures: 0, throttled: 0, invalid: 0, unconfirmed: 0 };
}

export class Diagnostics {
  #buckets = new Array(seconds);

  record(event, now = Date.now()) {
    const time = Math.floor(now / 1000);
    const index = time % seconds;
    if (this.#buckets[index]?.time !== time) {
      this.#buckets[index] = { time, counts: counters() };
    }
    const { counts } = this.#buckets[index];
    if (Object.hasOwn(counts, event)) counts[event]++;
  }

  snapshot(now = Date.now()) {
    const time = Math.floor(now / 1000);
    const totals = counters();
    for (const bucket of this.#buckets) {
      if (!bucket || bucket.time <= time - seconds || bucket.time > time) continue;
      for (const key of Object.keys(totals)) totals[key] += bucket.counts[key];
    }
    return totals;
  }
}

export const diagnostics = new Diagnostics();
