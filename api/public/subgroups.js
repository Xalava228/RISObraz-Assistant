import { create, displayName, normalizeName } from "./ui.js";
import { rosterPrefix } from "./local-data.js";

function editRoster(key, students, title, refresh) {
  const dialog = create("dialog", "grade-dialog roster-dialog");
  dialog.setAttribute("aria-label", "Состав подгрупп");
  const search = create("input");
  search.type = "search";
  search.placeholder = "Найти студента";
  search.setAttribute("aria-label", search.placeholder);
  const rows = create("div", "roster-list");
  const status = create("p", "dialog-status");
  status.setAttribute("role", "status");
  const actions = create("div", "dialog-actions");
  const cancel = create("button", "secondary-button", "Отмена");
  const save = create("button", "primary-button", "Сохранить состав");
  cancel.onclick = () => dialog.close();
  actions.append(cancel, save);
  dialog.append(create("h2", "", "Состав подгрупп"), create("p", "dialog-subtitle", title),
    create("p", "dialog-hint", "Выберите подгруппу напротив имени. «Без подгруппы» убирает студента из неё. Состав хранится только в этом браузере и не меняет списки на портале."),
    search, rows, status, actions);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();

  let original;
  const fields = new Map();
  function load() {
    try {
      original = localStorage.getItem(key);
      const roster = JSON.parse(original || "{}");
      const numbers = new Set([1, 2]);
      for (const student of students) {
        const n = roster[student.id];
        if (Number.isSafeInteger(n) && n > 0) numbers.add(n);
      }
      const options = [...numbers].sort((a,b) => a - b);
      fields.clear();
      rows.replaceChildren();
      for (const student of students) {
        const row = create("label", "roster-row");
        const name = displayName(student);
        const select = create("select");
        select.setAttribute("aria-label", name);
        select.append(new Option("Без подгруппы", ""));
        for (const n of options) select.append(new Option("Подгруппа " + n, String(n)));
        if (numbers.has(roster[student.id])) select.value = String(roster[student.id]);
        fields.set(student.id, select);
        row.append(create("span", "", name), select);
        rows.append(row);
      }
      const add = create("button", "quiet-button", "Добавить подгруппу");
      add.onclick = () => {
        const n = options.at(-1) + 1;
        options.push(n);
        for (const select of fields.values()) select.append(new Option("Подгруппа " + n, String(n)));
        status.textContent = "Подгруппа " + n + " доступна для выбора.";
      };
      rows.append(add);
      search.value = "";
      status.textContent = "";
      save.textContent = "Сохранить состав";
      save.onclick = commit;
    } catch {
      save.disabled = true;
      status.textContent = "Не удалось открыть состав. Проверьте доступ к хранилищу браузера.";
    }
  }
  search.oninput = () => {
    const text = normalizeName(search.value);
    for (const row of rows.querySelectorAll("label")) {
      row.hidden = !normalizeName(row.firstChild.textContent).includes(text);
    }
  };
  function commit() {
    const roster = {};
    for (const [id, select] of fields) {
      if (select.value) roster[id] = Number(select.value);
    }
    try {
      if (localStorage.getItem(key) !== original) {
        status.textContent = "Состав изменился в другой вкладке. Загрузите его заново перед правкой.";
        save.textContent = "Загрузить заново";
        save.onclick = load;
        return;
      }
      if (Object.keys(roster).length) localStorage.setItem(key, JSON.stringify(roster));
      else localStorage.removeItem(key);
    } catch {
      status.textContent = "Не удалось сохранить состав в браузере.";
      return;
    }
    dialog.close();
    refresh();
  }
  load();
}

export function subgroupControls({profileId, address, students, title, selected, tools, refresh}) {
  const ids = new Set(students.map(student => String(student.id)));
  if (!profileId || !students.length || ids.size !== students.length ||
      ![...ids, ...Object.values(address)].every(id => /^[1-9]\d*$/.test(String(id)))) return students;
  const key = rosterPrefix(profileId) + [address.group, address.entry, address.subject].join("/");
  const controls = create("div", "subgroup-controls");
  const edit = create("button", "secondary-button", "Подгруппы");
  edit.setAttribute("aria-haspopup", "dialog");
  edit.onclick = () => editRoster(key, students, title, refresh);
  controls.append(edit);
  tools.append(controls);
  let roster;
  try { roster = JSON.parse(localStorage.getItem(key) || "{}"); } catch { return students; }
  const numbers = new Set(students.map(s => roster?.[s.id]).filter(n => Number.isSafeInteger(n) && n > 0));
  if (!numbers.size) return students;
  const filter = create("select", "subgroup-filter");
  filter.setAttribute("aria-label", "Студенты в журнале");
  filter.append(new Option("Все студенты", ""));
  for (const n of [...numbers].sort((a,b) => a - b)) filter.append(new Option("Подгруппа " + n, String(n)));
  filter.append(new Option("Без подгруппы", "none"));
  if (selected === "none" || numbers.has(Number(selected))) filter.value = selected;
  filter.onchange = refresh;
  controls.prepend(filter);
  if (!filter.value) return students;
  return students.filter(student => String(roster[student.id] || "none") === filter.value);
}
