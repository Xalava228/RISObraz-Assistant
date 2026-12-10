import {
  groupKey,
  journalTeacher,
  norm,
  subgroupNumber,
  subjectBase,
} from "./teacher";
import { until } from "./wait";

const picker = ".gradebook-layout .toolbar .subject";
const heading = (doc: Document) => doc.querySelector("h1")?.textContent || "";
const selected = (doc: Document) =>
  norm(doc.querySelector(picker + " > dt")?.textContent || "");
const optionText = (a: Element) =>
  (a.textContent || "").replace(/\s+/g, " ").trim();
const optionLabel = (a: Element) => norm(optionText(a));
const options = (doc: Document) => [
  ...doc.querySelectorAll<HTMLElement>(picker + " dd a"),
];
const list = (values: string[]) =>
  values.slice(0, 6).join(", ") + (values.length > 6 ? ", …" : "");
function related(wanted: string, option: string) {
  return subjectBase(wanted) === subjectBase(option);
}

export function journalMatches(doc: Document, group: string, subject: string) {
  const wanted = norm(subject);
  const current = selected(doc);
  const groupNumber = subgroupNumber(group);
  const subjectNumber = subgroupNumber(subject);
  const subgroup = groupNumber || subjectNumber;
  const currentSubgroup = subgroupNumber(current);
  return (
    groupKey(heading(doc)) === groupKey(group) &&
    (current === wanted || related(wanted, current)) &&
    (!subjectNumber || !groupNumber || subjectNumber === groupNumber) &&
    (!subgroup || !currentSubgroup || currentSubgroup === subgroup) &&
    journalTeacher(doc)
  );
}
export async function selectJournal(
  doc: Document,
  group: string,
  subject: string,
  active: () => boolean,
) {
  const wanted = norm(subject);
  const groupNumber = subgroupNumber(group);
  const subjectNumber = subgroupNumber(subject);
  const subgroup = groupNumber || subjectNumber;
  if (groupNumber && subjectNumber && groupNumber !== subjectNumber)
    throw Error(
      "Номера подгрупп в группе и предмете различаются. Проверьте расписание.",
    );
  let seen = "",
    since = 0;
  const choice = await until(
    () => {
      if (!active() || groupKey(heading(doc)) !== groupKey(group)) {
        seen = "";
        since = 0;
        return;
      }
      const current = selected(doc);
      if (
        current === wanted &&
        (!subgroup || subgroupNumber(current) === subgroup)
      )
        return { button: null, label: wanted };
      const all = options(doc);
      const signature = [current, ...all.map(optionLabel)].join("\n");
      if (signature !== seen) {
        seen = signature;
        since = Date.now();
      }
      const settled = Date.now() - since >= 1000;
      if (!all.length) {
        const currentNumber = subgroupNumber(current);
        if (
          settled &&
          related(wanted, current) &&
          (!subgroup || !currentNumber || currentNumber === subgroup)
        )
          return { button: null, label: current };
        return;
      }
      const variants = all.filter((a) => related(wanted, optionLabel(a)));
      const exact = variants.filter((a) => optionLabel(a) === wanted);
      const found = !subgroup && exact.length ? exact : variants;
      let candidates = found;
      if (subgroup && found.length) {
        const matching = found.filter(
          (a) => subgroupNumber(optionText(a)) === subgroup,
        );
        const neutral = found.filter((a) => !subgroupNumber(optionText(a)));
        candidates = matching.length ? matching : neutral;
        if (!candidates.length) {
          if (!settled) return;
          throw Error(
            "В журнале нет предмета «" +
              subject +
              "» для подгруппы " +
              subgroup +
              ". Доступны: " +
              list(all.map(optionText)) +
              ".",
          );
        }
      }
      if (candidates.length > 1) {
        if (!settled) return;
        throw Error(
          "В журнале несколько вариантов предмета «" +
            subject +
            "»: " +
            list(candidates.map(optionText)) +
            ". Уточните подгруппу в расписании.",
        );
      }
      if (candidates.length === 1) {
        if (!settled && optionLabel(candidates[0]) !== wanted) return;
        const label = optionLabel(candidates[0]);
        return label === current
          ? { button: null, label }
          : { button: candidates[0], label };
      }
      if (!settled) return;
      throw Error(
        "В журнале группы «" +
          group +
          "» нет предмета «" +
          subject +
          "». Доступны: " +
          list(all.map(optionText)) +
          ".",
      );
    },
    45000,
    () => "Журнал не показал выбранную группу, предмет или подгруппу.",
  );
  const oldText = doc.querySelector(".gradebook .viewport")?.textContent;
  choice.button?.click();
  let reason = "Портал ещё не переключился на выбранный предмет.";
  await until(
    () => {
      if (
        !active() ||
        groupKey(heading(doc)) !== groupKey(group) ||
        selected(doc) !== choice.label
      )
        return;
      reason =
        "В журнале не появилась подпись преподавателя выбранного предмета.";
      if (!journalTeacher(doc)) return;
      reason = "Портал не обновил таблицу выбранного предмета.";
      const grid = doc.querySelector(".gradebook .viewport");
      if (
        !grid?.querySelector(".students .rowStudent") ||
        !grid.querySelector(".days > .lesson")
      )
        return;
      if (
        choice.button &&
        oldText !== undefined &&
        grid.textContent === oldText
      )
        return;
      return true;
    },
    45000,
    () => reason,
  );
}
