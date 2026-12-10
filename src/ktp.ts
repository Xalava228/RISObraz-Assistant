import { norm } from "./teacher";
export interface Topic {
  code: string;
  title: string;
  hours: string;
  activities: {
    name: string;
    type: string;
    hours: string;
    completed: boolean;
  }[];
}
export const topicSelector =
  '.panel-right select[x-ng-model="gradebook.workingProgram.selectedTopic"]';
export function topicNumber(label: string) {
  return label.match(/^Тема\s+(\d+(?:\.\d+)+)(?=\s|$)/i)?.[1];
}
export function selectTopic(doc: Document, code: string) {
  const select = doc.querySelector<HTMLSelectElement>(topicSelector);
  const matches = Array.from(select?.options || []).filter(
    (opt) => topicNumber(opt.text) === code,
  );
  if (!select || matches.length !== 1)
    throw Error("Тема не найдена в программе этого предмета.");
  if (select.selectedIndex !== matches[0].index) {
    select.selectedIndex = matches[0].index;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return select;
}
export function readTopics(doc: Document): Topic[] {
  const select = doc.querySelector<HTMLSelectElement>(topicSelector);
  if (!select) throw Error("Портал не показал список тем КТП.");
  const choices = Array.from(select.options).filter((o) => topicNumber(o.text));
  if (!choices.length) throw Error("В КТП нет доступных тем.");
  const view = select.closest(".view"),
    heading = select.parentElement?.nextElementSibling;
  if (!view || heading?.tagName !== "B")
    throw Error("Не удалось прочитать названия тем.");
  // Only the topic filter changes. No drag, drop, lesson edit or save is invoked.
  return choices.map((option) => {
    const code = topicNumber(option.text)!;
    selectTopic(doc, code);
    const full = (heading.textContent || "").trim();
    const activities = [
      ...view.querySelectorAll(
        'li[x-ng-repeat="plannedLesson in gradebook.workingProgram.selectedTopic.lessons"]',
      ),
    ].map((row) => ({
      type: row.querySelector(".info .label")?.textContent?.trim() || "",
      name:
        row.querySelector(".info span:not(.label)")?.textContent?.trim() || "",
      hours: row.querySelector(".suffix")?.textContent?.trim() || "",
      completed: row.classList.contains("completed"),
    }));
    return {
      code,
      title: full,
      hours: option.text.match(/\(([^()]*)\)/)?.[1] || "",
      activities,
    };
  });
}
export function openSection(doc: Document, section: string) {
  const tab = [
    ...doc.querySelectorAll<HTMLElement>(".panel-right dt.tabs a"),
  ].find((a) => norm(a.textContent || "") === norm(section));
  if (!tab) throw Error("В журнале недоступен раздел «" + section + "».");
  if (!tab.classList.contains("active")) tab.click();
}
