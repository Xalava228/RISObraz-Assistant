import { api } from "./session.js";
import { create, displayName, normalizeName } from "./ui.js";
import { rosterPrefix } from "./local-data.js";

const validId = id => /^[1-9]\d*$/.test(String(id));
const validNumber = n => Number.isSafeInteger(n) && n > 0;
const byName = (a, b) => displayName(a).localeCompare(displayName(b), "ru", {numeric: true});

function courseInfo(subject) {
  const name = normalizeName(displayName(subject, ""));
  const suffix = name.match(/\s*(?:\/|\()\s*(\d+)\s*подгр(?:уппа)?\.?\s*\)?$/);
  return {
    id: Number(subject.id ?? subject.scheduleSubjectId),
    name: suffix ? name.slice(0, suffix.index).trim() : name,
    number: Number(suffix?.[1]) || null,
  };
}

function rosterSource(profileId, address, subject, students, state, current) {
  const term = subject._term || {};
  const courses = (term.scheduleSubjects || term.subjects || []).map(courseInfo).filter(s => validId(s.id));
  const own = courseInfo(subject);
  let related = courses.filter(s => own.name && s.name === own.name);
  // Only link unambiguous numbered variants of the same discipline in this term.
  if (!related.length || new Set(related.map(s => s.number)).size !== related.length) related = [own];
  const prefix = rosterPrefix(profileId) + address.group + "/" + address.entry + "/";
  const keys = related.map(s => s.id).sort((a,b) => a - b).map(id => prefix + id);
  const key = keys.length === 1 ? keys[0] : keys[0] + "/shared";
  function read() {
    const original = localStorage.getItem(key);
    const roster = original === null
      ? Object.assign({}, ...keys.map(k => JSON.parse(localStorage.getItem(k) || "{}")))
      : JSON.parse(original);
    return {original, roster};
  }

  async function load(active) {
    if (state.result) return state.result;
    const people = new Map(students.map(s => [String(s.id), {id: s.id, name: displayName(s)}]));
    const memberships = new Map();
    const numbers = new Map(related.map(s => [s.id, s.number]));
    let partial = false;
    function merge(list, number) {
      for (const student of list) {
        if (!validId(student?.id)) { partial = true; continue; }
        const id = String(student.id);
        if (!people.has(id)) people.set(id, {id: student.id, name: displayName(student), outsideJournal: true});
        if (number) {
          if (!memberships.has(id)) memberships.set(id, new Set());
          memberships.get(id).add(number);
        }
      }
    }
    merge(students, own.number);
    const hasList = Array.isArray(term.students) && term.students.length > 0;
    if (hasList) merge(term.students);
    // Without a term roster, combine accessible class lists. Never request other terms or grades.
    const queue = [...new Set(courses.map(s => s.id))].filter(id =>
      id !== address.subject && (!hasList || numbers.get(id)));
    async function worker() {
      while (queue.length && current() && active()) {
        const id = queue.shift();
        try {
          const list = await api("/api/gradebook/entries/" + address.entry + "/subjects/" + id + "/students");
          merge(list, numbers.get(id));
        } catch (error) {
          partial = true;
          if ([401, 429].includes(error.status)) queue.length = 0;
        }
      }
    }
    await Promise.all([worker(), worker()]);
    const defaults = {};
    for (const [id, groups] of memberships) {
      if (groups.size === 1) defaults[id] = [...groups][0];
    }
    const result = {people: [...people.values()].sort(byName), defaults, partial,
      limited: !hasList && own.number && ![...people.values()].some(s => s.outsideJournal)};
    if (!partial && current() && active()) state.result = result;
    return result;
  }
  return {key, read, load, numbers: related.map(s => s.number).filter(validNumber)};
}

function editRoster(source, title, refresh) {
  const dialog = create("dialog", "grade-dialog roster-dialog");
  dialog.setAttribute("aria-label", "Состав подгрупп");
  const search = create("input");
  search.type = "search";
  search.placeholder = "Найти студента";
  search.setAttribute("aria-label", search.placeholder);
  const tabs = create("div", "roster-tabs");
  const pick = create("button", "quiet-button");
  pick.hidden = true;
  const rows = create("div", "roster-list");
  const status = create("p", "dialog-status", "Загружаем состав группы…");
  status.setAttribute("role", "status");
  const actions = create("div", "dialog-actions");
  const cancel = create("button", "secondary-button", "Отмена");
  const save = create("button", "primary-button", "Сохранить состав");
  const add = create("button", "quiet-button", "+ Подгруппа");
  add.setAttribute("aria-label", "Добавить подгруппу");
  save.disabled = add.disabled = true;
  cancel.onclick = () => dialog.close();
  actions.append(cancel, save);
  const toolbar = create("div", "roster-toolbar");
  toolbar.append(search, add);
  const heading = create("h2", "", "Состав подгрупп");
  heading.tabIndex = -1;
  heading.autofocus = true;
  dialog.append(heading, create("p", "dialog-subtitle", title),
    create("p", "dialog-hint", "Выберите подгруппу напротив имени. Состав сохраняется только в этом браузере."),
    toolbar, tabs, pick, rows, status, actions);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();

  let original, roster, filter = "", adding = false;
  const fields = new Map();
  const empty = create("p", "day-empty", "Студентов не найдено");
  function update() {
    const text = normalizeName(search.value);
    pick.hidden = !validId(filter);
    pick.textContent = adding ? "К составу подгруппы " + filter : "+ Добавить из группы";
    const counts = new Map();
    let visible = 0;
    for (const {row, select, previous, assign, name} of fields.values()) {
      const value = select.value || "none";
      counts.set(value, (counts.get(value) || 0) + 1);
      select.hidden = adding;
      assign.hidden = !adding;
      previous.textContent = adding ? select.selectedOptions[0].textContent : "";
      if (adding) assign.textContent = (select.value ? "Перевести в " : "Добавить в ") + filter + "-ю";
      const included = !filter || (adding ? value !== filter : value === filter);
      row.hidden = !included || !normalizeName(name).includes(text);
      if (!row.hidden) visible++;
    }
    empty.hidden = visible > 0;
    empty.textContent = adding && !text ? "Все студенты уже в этой подгруппе" : "Студентов не найдено";
    counts.set("", fields.size);
    for (const button of tabs.children) {
      button.setAttribute("aria-pressed", String(button.value === filter));
      button.lastChild.textContent = counts.get(button.value) || 0;
    }
  }
  function tab(label, value) {
    const button = create("button", "", label);
    button.value = value;
    button.append(create("span"));
    button.onclick = () => { filter = value; adding = false; update(); };
    tabs.append(button);
  }
  search.oninput = update;
  pick.onclick = () => {
    adding = !adding;
    search.value = "";
    update();
  };
  async function load() {
    try {
      const {people, defaults, partial, limited} = await source.load(() => dialog.open);
      if (!dialog.open) return;
      ({original, roster} = source.read());
      if (original === null && !Object.keys(roster).length) roster = {...defaults};
      const numbers = new Set([1, 2, ...source.numbers, ...Object.values(roster).filter(validNumber)]);
      const options = [...numbers].sort((a,b) => a - b);
      fields.clear();
      rows.replaceChildren();
      filter = "";
      adding = false;
      tabs.replaceChildren();
      tab("Вся группа", "");
      for (const n of options) tab(n + "-я", String(n));
      tab("Без подгруппы", "none");
      for (const student of people) {
        const row = create("div", "roster-row");
        const name = displayName(student);
        const select = create("select");
        select.setAttribute("aria-label", name);
        select.append(new Option("Без подгруппы", ""));
        for (const n of options) select.append(new Option("Подгруппа " + n, String(n)));
        if (numbers.has(roster[student.id])) select.value = String(roster[student.id]);
        select.onchange = update;
        const assign = create("button", "secondary-button");
        const previous = create("small", "roster-membership");
        fields.set(student.id, {row, select, previous, assign, name});
        const label = create("span", "", name);
        label.append(previous);
        assign.onclick = () => {
          select.value = filter;
          update();
        };
        row.append(label, select, assign);
        rows.append(row);
      }
      rows.append(empty);
      add.onclick = () => {
        const n = options.at(-1) + 1;
        options.push(n);
        for (const {select} of fields.values()) select.append(new Option("Подгруппа " + n, String(n)));
        tab(n + "-я", String(n));
        tabs.insertBefore(tabs.lastChild, tabs.lastChild.previousSibling);
        update();
      };
      update();
      status.textContent = partial ? "Доступны не все журналы. Список может быть неполным." :
        limited ? "Портал вернул только студентов этого журнала." :
        people.some(s => s.outsideJournal) ? "Оценки доступны только студентам открытого журнала." : "";
      save.disabled = add.disabled = !people.length;
      save.textContent = "Сохранить состав";
      save.onclick = commit;
    } catch {
      save.disabled = true;
      status.textContent = "Не удалось открыть состав. Проверьте доступ к хранилищу браузера.";
    }
  }
  function commit() {
    // Preserve assignments that are temporarily unavailable.
    for (const [id, {select}] of fields) {
      if (select.value) roster[id] = Number(select.value);
      else delete roster[id];
    }
    try {
      if (localStorage.getItem(source.key) !== original) {
        status.textContent = "Состав изменился в другой вкладке. Загрузите его заново перед правкой.";
        save.textContent = "Загрузить заново";
        save.onclick = load;
        return;
      }
      localStorage.setItem(source.key, JSON.stringify(roster));
    } catch {
      status.textContent = "Не удалось сохранить состав в браузере.";
      return;
    }
    dialog.close();
    refresh();
  }
  void load();
}

export async function subgroupControls({profileId, address, subject, rosterState, current, students, title, selected, tools, refresh}) {
  const ids = new Set(students.map(student => String(student.id)));
  if (!profileId || ids.size !== students.length || ![...ids, ...Object.values(address)].every(validId)) return students;
  const source = rosterSource(profileId, address, subject, students, rosterState, current);
  const controls = create("div", "subgroup-controls");
  const edit = create("button", "secondary-button", "Подгруппы");
  edit.setAttribute("aria-haspopup", "dialog");
  edit.onclick = () => editRoster(source, title, () => {
    rosterState.afterSave = true;
    refresh();
  });
  controls.append(edit);
  tools.append(controls);
  let roster;
  try { roster = source.read().roster; } catch { return students; }
  const numbers = new Set(Object.values(roster).filter(validNumber));
  if (rosterState.afterSave) {
    delete rosterState.afterSave;
    const own = courseInfo(subject).number;
    if (!selected && numbers.has(own)) selected = String(own);
    if (!selected && Object.keys(roster).some(id => !ids.has(id))) selected = "all";
  }
  if (!numbers.size) return students;
  const filter = create("select", "subgroup-filter");
  filter.setAttribute("aria-label", "Студенты в журнале");
  filter.append(new Option("Весь журнал", ""), new Option("Вся группа", "all"));
  for (const n of [...numbers].sort((a,b) => a - b)) filter.append(new Option("Подгруппа " + n, String(n)));
  filter.append(new Option("Без подгруппы", "none"));
  if (selected === "none" || selected === "all" || numbers.has(Number(selected))) filter.value = selected;
  filter.onchange = () => refresh();
  controls.prepend(filter);
  if (!filter.value) return students;
  const loading = create("span", "read-only-note", "Загружаем состав…");
  controls.append(loading);
  const {people, partial} = await source.load(() => controls.isConnected);
  if (partial) loading.textContent = "Список может быть неполным.";
  else loading.remove();
  const group = [...students, ...people.filter(s => s.outsideJournal && !ids.has(String(s.id)))];
  return filter.value === "all" ? group : group.filter(s => String(roster[s.id] || "none") === filter.value);
}
