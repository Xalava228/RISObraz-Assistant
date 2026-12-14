import { create, icon } from "./ui.js";

const preference = id => "parograf-clear-on-exit/" + id;
const prefix = id => "ris-ktp/" + id + "/";
export const rosterPrefix = id => "parograf-subgroups/" + id + "/";
export const termPrefix = id => "parograf-semester/" + id + "/";

export function springStart(id, year) {
  try {
    const date = id && localStorage.getItem(termPrefix(id) + year);
    if (date >= year + "-01-01" && date <= year + "-06-30" &&
        new Date(date).toISOString().slice(0, 10) === date) return date;
  } catch {}
  return year + "-01-01";
}

export function saveSpringStart(id, date) {
  const year = date.slice(0, 4);
  localStorage.setItem(termPrefix(id) + year, date);
}

function belongsTo(id, key) {
  return key.startsWith(prefix(id)) || key.startsWith(rosterPrefix(id)) ||
    key.startsWith(termPrefix(id)) || key === "ris-teacher/" + id;
}

function storedKeys(id) {
  if (!id) return [];
  return Object.keys(localStorage).filter(key => belongsTo(id, key));
}

function clear(id) {
  for (const key of storedKeys(id)) localStorage.removeItem(key);
}

export function clearOnExit(id) {
  // Never prevent session termination if the browser blocks storage.
  try { if (id && localStorage.getItem(preference(id)) === "1") clear(id); } catch {}
}

export function setupSettings(profile, refreshLocal) {
  const trigger = document.querySelector("#settings");
  if (!profile?.key || document.documentElement.hasAttribute("data-preview")) return;
  const id = profile.key;
  trigger.hidden = false;
  let refreshDialog;
  window.addEventListener("storage", event => {
    if (event.key === null || belongsTo(id, event.key) || event.key === preference(id)) {
      refreshLocal(event.key);
      refreshDialog?.();
    }
  });
  trigger.onclick = () => {
    const dialog = create("dialog", "grade-dialog settings-dialog");
    dialog.setAttribute("aria-label", "Настройки");
    const summary = create("p", "dialog-hint");
    const label = create("label", "cleanup-option");
    const checkbox = create("input");
    checkbox.type = "checkbox";
    label.append(checkbox, create("span", "", "Очищать при выходе"));
    const details = create("details", "profile-code");
    const showCode = create("summary", "", "Код профиля для поддержки");
    showCode.append(icon("down", "disclosure"));
    details.append(showCode, create("code", "", id));
    const actions = create("div", "dialog-actions");
    const remove = create("button", "secondary-button clear-local", "Очистить данные");
    const close = create("button", "secondary-button", "Готово");
    const status = create("p", "dialog-status");
    status.setAttribute("role", "status");
    actions.append(remove, close);
    dialog.append(create("h2", "", "Настройки"), create("p", "dialog-subtitle", profile.name),
      create("h3", "", "Данные в этом браузере"), summary,
      create("p", "dialog-subtitle", "Очистка удалит ваши планы КТП, составы подгрупп, даты семестров и выбор преподавателя в этом браузере."),
      label, create("p", "dialog-subtitle", "Для общего компьютера. После работы нажмите «Выйти». Закрытие вкладки не завершает сеанс."),
      details, status, actions);
    let confirming = false;
    function unavailable() {
      remove.disabled = checkbox.disabled = true;
      status.textContent = "Нет доступа к хранилищу браузера. Проверьте его настройки.";
    }
    function render() {
      confirming = false;
      remove.textContent = "Очистить данные";
      close.textContent = "Готово";
      status.textContent = "";
      try {
        const keys = storedKeys(id);
        checkbox.checked = localStorage.getItem(preference(id)) === "1";
        const plans = keys.filter(key => key.startsWith(prefix(id))).length;
        const rosters = keys.filter(key => key.startsWith(rosterPrefix(id))).length;
        summary.textContent = "Запланировано тем КТП — " + plans + " · Журналов с подгруппами — " + rosters +
          (keys.includes("ris-teacher/" + id) ? " · Преподаватель сохранён" : "");
        remove.disabled = !keys.length;
      } catch { unavailable(); }
    }
    checkbox.onchange = () => {
      try {
        if (checkbox.checked) localStorage.setItem(preference(id), "1");
        else localStorage.removeItem(preference(id));
        render();
      } catch { checkbox.checked = !checkbox.checked; unavailable(); }
    };
    remove.onclick = () => {
      if (!confirming) {
        confirming = true;
        remove.textContent = "Да, удалить";
        close.textContent = "Отмена";
        status.textContent = "Удалить локальные данные этого профиля? Восстановить их будет нельзя.";
        close.focus();
        return;
      }
      try { clear(id); } catch { unavailable(); return; }
      refreshLocal(null);
      render();
      status.textContent = "Локальные данные профиля удалены.";
      close.focus();
    };
    close.onclick = () => confirming ? render() : dialog.close();
    dialog.onclose = () => { refreshDialog = null; dialog.remove(); };
    refreshDialog = render;
    render();
    document.body.append(dialog);
    dialog.showModal();
  };
}
