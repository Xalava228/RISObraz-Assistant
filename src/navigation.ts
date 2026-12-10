import { el } from "./components";
import { timetable } from "./teacher";

export type Section = "schedule" | "journal" | "groups";

const items: Array<{ id: Section; label: string; path: string; icon: string }> = [
  {
    id: "schedule",
    label: "Моё расписание",
    path: timetable,
    icon: "M7 3.75v3 M17 3.75v3 M4.5 8.5h15 M6 5.5h12a1.5 1.5 0 0 1 1.5 1.5v12h-15V7A1.5 1.5 0 0 1 6 5.5Z M8 12h2 M14 12h2 M8 15.5h2 M14 15.5h2",
  },
  {
    id: "journal",
    label: "Журналы групп",
    path: "/journal/#/gradebook",
    icon: "M7 4h8l3 3v13H6V4h1Z M15 4v4h4 M9 11h6 M9 14.5h6 M9 18h4",
  },
  {
    id: "groups",
    label: "Учебные группы",
    path: "/people/#/student-groups",
    icon: "M12 12a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5Z M5 20v-1.25a3.5 3.5 0 0 1 3.5-3.5h7a3.5 3.5 0 0 1 3.5 3.5V20H5Z M17 6.25a3.1 3.1 0 0 1 0 5.95 M19 15.75a3.2 3.2 0 0 1 2 3V20",
  },
];

function icon(d: string) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.classList.add("nav-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

export function navigation(active: Section) {
  const nav = el("nav", "", "sections");
  nav.setAttribute("aria-label", "Разделы RISОбраз Assistant");
  for (const item of items) {
    const link = el("a", "", "nav-link");
    link.href = "https://prof.obramur.ru" + item.path;
    link.title = item.label;
    link.dataset.section = item.id;
    if (item.id === active) link.setAttribute("aria-current", "page");
    link.append(icon(item.icon), el("span", item.label));
    nav.append(link);
  }
  return nav;
}
