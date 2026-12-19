// One bucket per second. No request URLs, bodies, headers or identities.
const seconds = 300;

function counters() {
  return { responses: 0, failures: 0, throttled: 0, invalid: 0, unconfirmed: 0 };
}

export class Diagnostics {
  #buckets = new Array(seconds);

  #bucket(now) {
    const time = Math.floor(now / 1000);
    const index = time % seconds;
    if (this.#buckets[index]?.time !== time) {
      this.#buckets[index] = { time, counts: counters() };
    }
    return this.#buckets[index];
  }

  record(event, now = Date.now()) {
    const { counts } = this.#bucket(now);
    if (Object.hasOwn(counts, event)) counts[event]++;
  }

  recordJournal(load, elapsed, bytes, now = Date.now()) {
    const bucket = this.#bucket(now);
    const stats = bucket.journal ??= {count:0, unchanged:0, load:0, encode:0, max:0, bytes:0};
    stats.count++;
    if (bytes === 0) stats.unchanged++;
    stats.load += load;
    stats.encode += elapsed - load;
    stats.max = Math.max(stats.max, elapsed);
    stats.bytes += bytes;
  }

  #recent(now) {
    const time = Math.floor(now / 1000);
    return this.#buckets.filter(bucket => bucket.time > time - seconds && bucket.time <= time);
  }

  journalTiming(now = Date.now()) {
    const stats = this.#recent(now).map(bucket => bucket.journal).filter(Boolean);
    const sum = key => stats.reduce((total, item) => total + item[key], 0);
    const count = sum("count");
    const average = key => count ? Math.round(sum(key) / count) : 0;
    return {
      count, unchanged: sum("unchanged"), averageLoadMs: average("load"), averageEncodeMs: average("encode"),
      maxMs: Math.round(Math.max(0, ...stats.map(s => s.max))), bytes: sum("bytes"),
    };
  }

  snapshot(now = Date.now()) {
    const totals = counters();
    for (const bucket of this.#recent(now)) {
      for (const key of Object.keys(totals)) totals[key] += bucket.counts[key];
    }
    return totals;
  }
}

export const diagnostics = new Diagnostics();
