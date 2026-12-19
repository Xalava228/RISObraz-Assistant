import { PortalError, writesEnabled } from "./portal-client.mjs";
import { entriesView, journalView } from "./workspace-data.mjs";
import { matchJournal } from "./public/journal-lookup.js";

// One instance per login. Only the projected catalogue can outlive a request.
// Save operations always use PortalClient directly, including both verification reads.
export class WorkspaceReads {
  #pending = new Map();
  #periods = new Map();
  #generation = 0;
  #client;
  #now;

  constructor(client, now = Date.now) {
    this.#client = client;
    this.#now = now;
  }

  clear() {
    this.#generation++;
    this.#pending.clear();
    this.#periods.clear();
  }

  #join(key, load) {
    if (this.#pending.has(key)) return this.#pending.get(key);
    const pending = load().finally(() => {
      if (this.#pending.get(key) === pending) this.#pending.delete(key);
    });
    this.#pending.set(key, pending);
    return pending;
  }

  prune() {
    const now = this.#now();
    for (const [id, entry] of this.#periods) {
      if (entry.expires <= now) this.#periods.delete(id);
    }
  }

  async entries(group, lesson) {
    const writable = await writesEnabled();
    this.prune();
    const cached = this.#periods.get(group);
    // A cached miss or ambiguity can mean that the timetable just changed.
    if (lesson && cached?.writable === writable &&
        matchJournal(cached.data, lesson.subject, lesson.date).subject) return cached.data;
    const generation = this.#generation;
    return this.#join("entries/" + group + "/" + writable, async () => {
      // A manual catalogue visit always requests the latest permissions.
      this.#periods.delete(group);
      const data = entriesView(await this.#client.getGroupEntries(group), writable);
      if (data.length && generation === this.#generation && this.#client.authenticated) {
        if (this.#periods.size >= 12) this.#periods.delete(this.#periods.keys().next().value);
        this.#periods.set(group, {data, writable, expires: this.#now() + 30000});
      }
      return data;
    });
  }

  journal(entry, subject, {roster = false, fresh = false} = {}) {
    const load = () => this.#client.getSubjectJournal(entry, subject);
    const raw = fresh ? load() : this.#join("journal/" + entry + "/" + subject, load);
    return raw.then(value => journalView(value, roster));
  }

  async byDate(group, subject, date) {
    const periods = await this.entries(group, {subject, date});
    const match = matchJournal(periods, subject, date);
    if (!match.subject) throw new PortalError(match.message, match.status);
    const entry = match.subject._term;
    const id = Number(entry.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new PortalError("Некорректный период журнала.");
    try {
      return {entry, journal: await this.journal(id, subject)};
    } catch (error) {
      this.#periods.delete(group);
      throw error;
    }
  }
}
