import { until } from "./wait";
import { journalMatches, selectJournal } from "./select-journal";
import { openSection, readTopics, type Topic } from "./ktp";
import { assignments, groupKey } from "./teacher";
import { readJournal } from "./journal-data";
import {
  checkJournal,
  columnFor,
  lessonState,
  markCell,
  markForm,
  markState,
  type IssuedWork,
} from "./quick-source";
import { confirmDate } from "./quick-fields";
export type Job =
  | { kind: "subjects"; group: string }
  | { kind: "journal" | "ktp"; group: string; subject: string }
  | {
      kind: "entry";
      group: string;
      subject: string;
      path: string;
      date: string;
      student?: string;
      iso?: string;
    }
  | { kind: "directory" };
export type Result = {
  marks?: string;
  issued?: IssuedWork[];
  topics?: Topic[];
  subjects?: string[];
  journal?: ReturnType<typeof readJournal>;
  groups?: string[][];
};
export function catalogRows(doc: Document) {
  const t = doc.querySelector("table.grid.selectable");
  if (!t) return;
  const headers = [...t.querySelectorAll("thead th")].map((e) =>
    e.textContent?.trim(),
  );
  const indices = ["Название", "Код группы", "Образовательная программа"].map(
    (x) => headers.indexOf(x),
  );
  if (indices.includes(-1)) return;
  return [...t.querySelectorAll("tbody tr")]
    .filter((r) => r.children.length === headers.length)
    .map((r) => indices.map((i) => r.children[i].textContent?.trim() || ""))
    .filter((r) => r[0]);
}
export function pager(doc: Document) {
  return [
    ...doc.querySelectorAll<HTMLElement>(".pager li:not(.ng-hide) > span"),
  ];
}
async function directory() {
  const rows = await until(() =>
    catalogRows(document)?.length ? catalogRows(document) : undefined,
  );
  const result = [...rows!];
  for (let page = 2; ; page++) {
    const controls = pager(document);
    const next =
      controls.find((e) => e.textContent?.trim() === String(page)) ||
      controls.find(
        (e) =>
          e.textContent?.trim() === "→" &&
          !e.parentElement?.matches(".active,.disabled"),
      );
    if (!next) break;
    const before = JSON.stringify(catalogRows(document));
    next.click();
    const added = await until(() => {
      const active = pager(document).find(
        (e) =>
          e.parentElement?.matches(".active") &&
          e.textContent?.trim() === String(page),
      );
      const r = catalogRows(document);
      return active && r?.length && JSON.stringify(r) !== before
        ? r
        : undefined;
    });
    result.push(...added);
  }
  return result;
}
export async function runReader(job: Job): Promise<Result> {
  if (job.kind === "directory") return { groups: await directory() };
  if (job.kind === "subjects") {
    await until(
      () => document.querySelector(".timetable .week .lesson") || undefined,
    );
    return {
      subjects: [
        ...new Set(
          assignments(document)
            .filter((a) => a.group === groupKey(job.group))
            .map((a) => a.subject),
        ),
      ],
    };
  }
  let catalogLoaded = false;
  const matches = await until(
    () => {
      const links = Array.from(
        document.querySelectorAll<HTMLAnchorElement>('a[href^="#/gradebook/"]'),
      ).filter((a) => /^#\/gradebook\/\d+$/.test(a.hash));
      catalogLoaded ||= links.length > 0;
      const matches = links.filter(
        (a) => groupKey(a.textContent || "") === groupKey(job.group),
      );
      return matches.length ? matches : undefined;
    },
    45000,
    () =>
      catalogLoaded
        ? "В каталоге журналов не появилась группа «" +
          job.group +
          "». Проверьте раздел «Журналы групп»."
        : "Портал не открыл каталог журналов групп.",
  );
  if (matches.length > 1)
    throw Error(
      "В каталоге несколько журналов группы «" +
        job.group +
        "» (" +
        matches.length +
        "). Откройте «Журналы групп» и выберите нужный.",
    );
  location.hash = matches[0].hash;
  await selectJournal(
    document,
    job.group,
    job.subject,
    () => location.hash === matches[0].hash,
  );
  if (job.kind === "entry") {
    const guard = () => checkJournal(document, job);
    guard();
    if (!job.student)
      return { issued: await lessonState(document, job.date, guard) };
    const student = job.student;
    markCell(columnFor(document, job.date), student).click();
    const form = await until(() => {
      guard();
      return markForm(document, student);
    });
    confirmDate(form, job.date, job.iso);
    return { marks: markState(form) };
  }
  if (job.kind === "ktp") {
    openSection(document, "Темы КТП");
    await until(
      () =>
        document.querySelector(
          '.panel-right select[x-ng-model="gradebook.workingProgram.selectedTopic"] option',
        ) || undefined,
    );
    if (
      location.hash !== matches[0].hash ||
      !journalMatches(document, job.group, job.subject)
    )
      throw Error("При чтении КТП изменились группа или предмет.");
    return { topics: readTopics(document) };
  }
  let lastError = "Портал ещё не показал таблицу журнала.";
  const journal = await until(
    () => {
      if (!journalMatches(document, job.group, job.subject)) return;
      try {
        return readJournal(document);
      } catch (e) {
        if (e instanceof Error) lastError = e.message;
        return;
      }
    },
    45000,
    () => lastError,
  );
  return { journal };
}
export function request(job: Job, signal: AbortSignal): Promise<Result> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Error("Просмотр закрыт."));
      return;
    }
    const port = chrome.runtime.connect({ name: "ris-read" });
    const cancel = () => {
      port.disconnect();
      reject(Error("Просмотр закрыт."));
    };
    signal.addEventListener("abort", cancel, { once: true });
    port.onMessage.addListener((msg) => {
      signal.removeEventListener("abort", cancel);
      port.disconnect();
      if (msg.error) reject(Error(msg.error));
      else resolve(msg.result);
    });
    port.onDisconnect.addListener(() => {
      signal.removeEventListener("abort", cancel);
      reject(Error("Чтение прервано."));
    });
    port.postMessage(job);
  });
}
