import { runReader } from "./reader";
import { mountJournal } from "./journal";
import { mountGroups } from "./groups";
import { mount } from "./app";
import { readGroup } from "./read";
import { button } from "./components";

let host: HTMLElement | undefined;
let refresh: (() => void) | undefined;
let original = false;
let route = location.href;
let pending = 0;
let session = new AbortController();
function clear() {
  session.abort();
  session = new AbortController();
  host?.remove();
  host = undefined;
  refresh = undefined;
}
function kind() {
  if (
    location.pathname === "/journal/" &&
    /^#\/gradebook\/\d+$/.test(location.hash) &&
    document.querySelector(".gradebook-layout")
  )
    return "journal";
  if (
    location.pathname === "/people/" &&
    location.hash === "#/student-groups" &&
    document.querySelector("table.grid.selectable")
  )
    return "groups";
  if (
    location.pathname === "/" &&
    !location.hash &&
    document.querySelector('a[href="/journal/#/gradebook"]')
  )
    return "home";
  if (
    location.pathname === "/schedule/" &&
    /^#\/timetable\/(?:studentGroup|teacher)\/\d+$/.test(location.hash) &&
    document.querySelector(".schedule-lessons > .week")
  )
    return "group";
}
let mounted: ReturnType<typeof kind>;
function render() {
  clear();
  mounted = kind();
  if (!mounted) return;
  const node = document.createElement("div"),
    root = node.attachShadow({ mode: "open" });
  let activeUi: ShadowRoot | undefined;
  const toggle = () => {
    original = !original;
    void chrome.storage.local.set({ original }).catch(() => {});
    render();
    host?.shadowRoot?.querySelector("button")?.focus();
  };
  if (original) {
    const launcher = button("RISОбраз Assistant", toggle);
    launcher.style.cssText =
      "position:fixed;bottom:16px;right:16px;z-index:2147483646;background:#174d46;color:white;padding:10px 16px;border:0;border-radius:8px;cursor:pointer";
    root.append(launcher);
  } else {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "RISОбраз Assistant");
    dialog.style.cssText =
      "border:0;padding:0;max-width:none;max-height:none;width:100%;height:100%;margin:0";
    root.append(dialog);
    const surface = document.createElement("div");
    dialog.append(surface);
    const ui = surface.attachShadow({ mode: "open" });
    activeUi = ui;
    refresh =
      mounted === "journal"
        ? mountJournal(ui, toggle, session.signal)
        : mounted === "groups"
          ? mountGroups(ui, toggle, session.signal)
          : mount(
              ui,
              (week) => {
                if (mounted === "home")
                  throw new Error(
                    "Перейдите к своему расписанию, чтобы открыть журнал из пары.",
                  );
                const group = location.hash.includes("/studentGroup/")
                  ? document.querySelector(".timetable h2")?.textContent?.trim()
                  : "";
                return readGroup(document, week, group || "Группа не указана");
              },
              mounted,
              toggle,
              session.signal,
            );
    dialog.oncancel = (event) => {
      event.preventDefault();
      const active = ui.activeElement;
      if (
        active instanceof HTMLIFrameElement &&
        active.closest(".native-panel")
      )
        return;
      toggle();
    };
  }
  host = node;
  document.body.append(node);
  const dialog = root.querySelector("dialog");
  if (dialog) {
    try {
      dialog.showModal();
      activeUi
        ?.querySelector<HTMLElement>('.nav-link[aria-current="page"]')
        ?.focus({ preventScroll: true });
    } catch {
      clear();
    }
  }
}
function changed() {
  if (location.href !== route) {
    route = location.href;
    clear();
  }
  window.clearTimeout(pending);
  pending = window.setTimeout(() => {
    if (!host?.isConnected || kind() !== mounted) {
      render();
      return;
    }
    refresh?.();
  }, 120);
}
async function start() {
  if (await chrome.runtime.sendMessage({ type: "reader-role" })) {
    chrome.runtime.onMessage.addListener((m, _s, reply) => {
      if (m?.type === "reader-ready") {
        reply(true);
        return;
      }
      if (m?.type === "reader-run") {
        runReader(m.job).then(
          (result) => reply({ result }),
          (e) => reply({ error: e.message }),
        );
        return true;
      }
    });
    return;
  }
  try {
    original = (await chrome.storage.local.get("original")).original === true;
  } catch {}
  new MutationObserver((records) => {
    if (
      records.some(
        (r) =>
          r.target !== document.body ||
          [...r.addedNodes, ...r.removedNodes].some((n) => n !== host),
      )
    )
      changed();
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  window.addEventListener("hashchange", () => {
    clear();
    changed();
  });
  window.addEventListener("offline", () => refresh?.());
  window.addEventListener("online", () => refresh?.());
  render();
}
void start();
