import { el, button } from "./components";
import { workspaceFrame } from "./workspace";
import { request, catalogRows, pager } from "./reader";
import { norm } from "./teacher";
export function mountGroups(
  root: ShadowRoot,
  close: () => void,
  signal: AbortSignal,
) {
  const { page: wrap } = workspaceFrame(
    root,
    "groups",
    "Учебные группы",
    close,
  );
  const search = el("input");
  search.type = "search";
  search.placeholder = "Название, код или программа";
  search.className = "group-search";
  search.setAttribute("aria-label", "Найти группу во всём каталоге");
  const list = el("div", "", "group-list"),
    pages = el("nav", "", "tabs");
  pages.setAttribute("aria-label", "Страницы групп");
  wrap.append(search, pages, list);
  let all: string[][] | undefined, pending: AbortController | undefined;
  signal.addEventListener("abort", () => pending?.abort(), { once: true });
  function draw() {
    pages.replaceChildren();
    list.replaceChildren();
    if (!navigator.onLine) {
      pending?.abort();
      all = undefined;
      list.textContent = "Нет соединения с порталом.";
      return;
    }
    const query = norm(search.value);
    if (query && !all) {
      list.textContent = "Идёт поиск по страницам каталога…";
      if (!pending) {
        const c = new AbortController();
        pending = c;
        request({ kind: "directory" }, c.signal).then(
          (result) => {
            if (c.signal.aborted) return;
            all = result.groups;
            pending = undefined;
            draw();
          },
          () => {
            if (pending === c) pending = undefined;
            if (!c.signal.aborted)
              list.replaceChildren(
                el("p", "Не удалось прочитать все страницы каталога."),
                button("Повторить", draw),
              );
          },
        );
      }
      return;
    }
    if (!query) {
      pending?.abort();
      pending = undefined;
      for (const e of pager(document)) {
        const text = e.textContent?.trim();
        if (!text) continue;
        const control = button(text, () => e.click());
        control.disabled =
          e.parentElement?.matches(".active,.disabled") || false;
        pages.append(control);
      }
    }
    const rows = query ? all : catalogRows(document);
    if (!rows) {
      list.textContent = "Каталог недоступен.";
      return;
    }
    for (const [name, code, program] of rows.filter((r) =>
      r.some((v) => norm(v).includes(query)),
    )) {
      const line = el("div", "", "row");
      line.append(
        el(
          "strong",
          [name, code !== name ? code : ""].filter(Boolean).join(" · "),
        ),
        el("span", program),
      );
      list.append(line);
    }
    if (!list.childElementCount)
      list.textContent = query ? "Совпадений нет." : "В каталоге нет групп.";
  }
  search.oninput = draw;
  draw();
  return draw;
}
