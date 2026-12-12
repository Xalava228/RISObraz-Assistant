// Independent budgets for API calls, scoped to portal accounts across sessions.
export class RequestBudget {
  #windows = new Map();

  constructor({ reads = 180, writes = 60, totalReads = 1800, totalWrites = 360, windowMs = 60_000 } = {}) {
    this.limits = { reads, writes, totalReads, totalWrites, windowMs };
  }

  retryAfter(account, writing, now = Date.now()) {
    const { reads, writes, totalReads, totalWrites, windowMs } = this.limits;
    const kind = writing ? "write" : "read";
    const bucket = key => {
      let item = this.#windows.get(key);
      if (!item || item.until <= now) {
        item = { count: 0, until: now + windowMs };
        this.#windows.set(key, item);
      }
      return item;
    };
    const total = bucket(kind);
    if (total.count >= (writing ? totalWrites : totalReads)) return Math.ceil((total.until - now) / 1000);
    const own = bucket(kind + "/" + account);
    if (own.count >= (writing ? writes : reads)) return Math.ceil((own.until - now) / 1000);
    own.count++;
    total.count++;
    return 0;
  }

  prune(now) {
    for (const [key, item] of this.#windows) if (item.until <= now) this.#windows.delete(key);
  }
}

// Bounded FIFO. Only wait for a free slot, never retry an operation.
export class RequestQueue {
  #active = 0;
  #waiting = [];

  constructor(concurrency, capacity, waitMs = 3000) {
    this.concurrency = concurrency;
    this.capacity = capacity;
    this.waitMs = waitMs;
  }

  async run(work, busy) {
    if (this.#active < this.concurrency) {
      this.#active++;
    } else {
      if (this.#waiting.length >= this.capacity) throw busy();
      await new Promise((resolve, reject) => {
        const ready = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
          this.#waiting.splice(this.#waiting.indexOf(ready), 1);
          reject(busy());
        }, this.waitMs);
        this.#waiting.push(ready);
      });
    }
    try {
      return await work();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#active--;
    }
  }
}

export function retrySeconds(header, now = Date.now()) {
  const value = header?.trim();
  if (!value) return 60;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) ? Math.max(1, seconds) : 60;
}
