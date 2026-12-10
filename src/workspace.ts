import { button, el } from "./components";
import { navigation, type Section } from "./navigation";
import css from "./ui.css";

export function workspaceFrame(
  root: ShadowRoot,
  section: Section,
  title: string,
  close: () => void,
) {
  const shell = el("div", "", "shell wrap"),
    sidebar = el("aside", "", "sidebar"),
    brand = el("div", "", "brand"),
    mark = el("span", "РИС", "brand-mark"),
    wordmark = el("div", "", "brand-wordmark"),
    main = el("div", "", "workspace"),
    topbar = el("header", "", "topbar"),
    crumb = el("div", "", "breadcrumb"),
    page = el("main", "", "page");
  mark.setAttribute("aria-hidden", "true");
  wordmark.append(el("strong", "RISОбраз"), el("small", "Assistant"));
  brand.append(mark, wordmark);
  const sectionName =
    section === "schedule"
      ? "Расписание"
      : section === "journal"
        ? "Журнал успеваемости"
        : "Учебные группы";
  sidebar.append(
    brand,
    el("div", "Рабочее", "nav-label"),
    navigation(section),
  );
  crumb.append(el("span", "RISОбраз"), el("strong", sectionName));
  const leave = button("Оригинальный интерфейс", close);
  leave.className = "portal-return";
  topbar.append(crumb, leave);
  page.append(el("h1", title));
  main.append(topbar, page);
  shell.append(sidebar, main);
  root.replaceChildren(el("style", css), shell);
  return { shell, page };
}
