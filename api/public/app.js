import {availableSlots, suggestSlot, day, lessonKey} from "./ktp-slots.js";
const loginView = document.querySelector("#login-view");
const workspace = document.querySelector("#workspace");
const loginForm = document.querySelector("#login-form");
const loginMessage = document.querySelector("#login-message");
const groupList = document.querySelector("#groups");
const subjectList = document.querySelector("#subjects");
const journalPanel = document.querySelector("#journal-panel");
const scheduleContent = document.querySelector("#schedule-content");
const todayContent = document.querySelector("#today-content");
const teacherSelect = document.querySelector("#teacher-select");
const connectionLabel = document.querySelector("#connection-label");
const toast = document.querySelector("#toast");
const workspaceNav = document.querySelector("#workspace-nav");
const catalog = document.querySelector("#gradebook");

let currentGroup;
let profile;
const preferenceKey = () => profile?.key && "ris-teacher/" + profile.key;
const normalizeName = s => String(s || "").toLocaleLowerCase("ru").replace(/ё/g,"е").trim().replace(/\s+/g," ");
let journalVersion = 0;
let scheduleVersion = 0;
let todayVersion = 0;
let appliedTeacher = "";
let weekOffset = 0;
let toastTimer;

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос.");
  return data;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3500);
}

function setConnection(connected) {
  connectionLabel.textContent = connected ? (document.documentElement.hasAttribute("data-preview") ? "Демонстрационные данные" : "РИСОбраз подключён") : workspace.hidden ? "Вход в учётную запись" : "Не удалось подключиться";
  document.querySelector(".connection").classList.toggle("connected", connected);
}

function goToSection(id, heading) {
  for (const link of workspaceNav.querySelectorAll("a")) {
    if (link.hash === `#${id}`) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  heading.tabIndex = -1;
  heading.focus({preventScroll: true});
  document.getElementById(id).scrollIntoView({block: "start"});
}

function unwrapArray(value, preferredKeys = []) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  for (const key of [...preferredKeys, "data", "items", "results"]) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function displayName(value, fallback = "Без названия") {
  if (!value || typeof value !== "object") return String(value ?? fallback);
  const person = value.personName || ((value.lastName || value.surname) && value);
  if (person && typeof person === "object") {
    const parts = [person.lastName || person.surname, person.firstName || person.name, person.middleName || person.patronymic].filter(Boolean);
    if (parts.length) return parts.join(" ");
  }
  return String(value.name || value.title || value.groupName || value.displayName || (typeof person === "string" ? person : "") || value.code || fallback);
}

function icon(name, extra = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", ("ui-icon " + extra).trim());
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "/ui-icons.svg#" + name);
  svg.append(use);
  return svg;
}

function create(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderGroups(raw) {
  const groups = unwrapArray(raw, ["studentGroups", "groups"]);
  groupList.replaceChildren();
  document.querySelector("#group-count").textContent = String(groups.length);
  if (!groups.length) {
    groupList.append(create("div", "empty", "Портал не вернул список групп."));
    return;
  }
  for (const group of groups) {
    const id = group?.id ?? group?.studentGroupId;
    const button = create("button", "list-item group-item");
    button.type = "button";
    button.disabled = !id;
    button.append(create("span", "item-title", displayName(group)));
    const meta = [group?.code, group?.yearNumber ? `курс ${group.yearNumber}` : ""]
      .filter(Boolean)
      .join(" · ");
    button.append(create("span", "item-meta", meta || `ID ${id ?? "—"}`));
    button.addEventListener("click", () => openGroup(group));
    groupList.append(button);
  }
}

function flattenSubjects(raw) {
  const entries = unwrapArray(raw, ["entries", "terms", "studentGroupEntries"]);
  const subjects = [];
  for (const entry of entries) {
    const nested = entry?.scheduleSubjects || entry?.subjects || [];
    if (Array.isArray(nested)) {
      for (const subject of nested) subjects.push({ ...subject, _term: entry, _entryId: entry.id });
    }
  }
  return subjects;
}

async function openGroup(group) {
  const groupId = group?.id ?? group?.studentGroupId;
  if (!groupId) return;
  currentGroup = group;
  const version = ++journalVersion;
  document.querySelector("#selected-group-label").textContent = displayName(group);
  subjectList.replaceChildren(create("div", "empty", "Загружаем предметы…"));
  journalPanel.hidden = true;
  document.querySelectorAll(".group-item").forEach((item) => item.classList.remove("selected"));
  const matching = [...document.querySelectorAll(".group-item")].find((item) => item.querySelector(".item-meta")?.textContent.endsWith(`ID ${groupId}`) || item.querySelector(".item-title")?.textContent === displayName(group));
  matching?.classList.add("selected");
  try {
    const raw = await api(`/api/gradebook/groups/${encodeURIComponent(groupId)}/entries`);
    if (version !== journalVersion) return;
    const subjects = flattenSubjects(raw);
    subjectList.replaceChildren();
    if (!subjects.length) {
      subjectList.append(create("div", "empty", "В журнале не найдены предметы этой группы."));
      subjectList.append(jsonDetails(raw, "Ответ портала"));
      return;
    }
    for (const subject of subjects) {
      const subjectId = subject.id ?? subject.scheduleSubjectId;
      const button = create("button", "list-item subject-item");
      button.type = "button";
      button.disabled = !subjectId;
      const mark = create("span", "subject-mark");
      mark.append(icon("journal"));
      button.append(mark);
      const text = create("span", "subject-copy");
      text.append(create("span", "item-title", displayName(subject)));
      const details = [subject._term?.termType, subject._term?.termNumber ? `период ${subject._term.termNumber}` : ""]
        .filter(Boolean)
        .join(" · ");
      text.append(create("span", "item-meta", details || (subject.editable === false ? "Просмотр" : "Журнал предмета")));
      button.append(text);
      button.append(icon("right", "chevron"));
      button.addEventListener("click", () => openSubject(subject._entryId, subject, group));
      subjectList.append(button);
    }
  } catch (error) {
    if (version !== journalVersion) return;
    subjectList.replaceChildren(create("div", "error-box", error.message));
  }
}

async function openSubject(entryId, subject, group = currentGroup, restore = false, pairDate = "", savedId = null) {
  const subjectId = subject.id ?? subject.scheduleSubjectId;
  if (!entryId || !subjectId) return;
  const groupId = Number(group?.id ?? group?.studentGroupId ?? currentGroup?.id ?? currentGroup?.studentGroupId);
  const version = ++journalVersion;
  currentGroup = group;
  journalPanel.hidden = false;
  const groupName = group ? displayName(group, "Группа") : "Группа";
  document.querySelector("#selected-group-label").textContent = groupName;
  document.querySelector("#journal-title").textContent = `${displayName(subject)} · ${groupName}`;
  if (!restore && !pairDate) goToSection("journal-panel", document.querySelector("#journal-title"));
  const content = document.querySelector("#journal-content");
  const oldTable = content.querySelector(".gradebook-table-wrap");
  const left = restore ? oldTable?.scrollLeft || 0 : 0;
  const top = restore ? oldTable?.scrollTop || 0 : 0;
  const topicsOpen = restore && content.querySelector(".ktp-read-panel")?.open;
  const statistics = restore ? content.querySelector(".lesson-statistics") : null;
  const statisticsOptions = statistics ? {
    open: statistics.open,
    groupBy: statistics.querySelector("select").value,
    search: statistics.querySelector("input").value,
  } : undefined;
  if (!restore) content.replaceChildren(create("div", "empty", "Загружаем данные журнала…"));
  try {
    const data = await api(`/api/gradebook/entries/${encodeURIComponent(entryId)}/subjects/${encodeURIComponent(subjectId)}`);
    if (version !== journalVersion) return;
    content.replaceChildren();
    const editable = subject.editable === true;
    journalPanel.querySelector(".read-only-badge").textContent = editable ? "Оценки" : subject.isAttendanceEditable ? "Посещаемость" : "Просмотр";
    const journalTools = create("div", "journal-tools");
    journalTools.append(create("p", "read-only-note", editable ? "Откройте ячейку для редактирования отметки." : subject.isAttendanceEditable ? "Откройте ячейку, чтобы отметить посещаемость." : "Предмет открыт для просмотра."));
    content.append(journalTools);
    const model = data?.gradebook || data?.data?.gradebook || data?.data || data;
    const recorded = recordedLessons(model);
    content.prepend(journalHoursSummary(recorded, subject), lessonStatistics(recorded, statisticsOptions));
    const attendance = subject.isAttendanceEditable === true;
    const ids = editable && model?.workingProgram?.isApproved === true &&
      [groupId, Number(entryId), Number(subjectId)].every((value) => Number.isSafeInteger(value) && value > 0)
      ? {group: groupId, entry: Number(entryId), subject: Number(subjectId)}
      : null;
    const context = {pairDate, drag:null, ids, model, refresh:id=>openSubject(entryId,subject,group,true,pairDate,id)};
    renderIssueAction(model, ids, context.refresh, pairDate);
    const table = renderGradebookTable(model, editable || attendance ? (student, lesson) => {
      if (version !== journalVersion) return;
      gradeDialog(student, lesson, {
        group: groupId, entry: Number(entryId), subject: Number(subjectId), editable, attendance,
      }, () => openSubject(entryId, subject, group,true,pairDate));
    } : undefined, context);
    if (table) content.append(create("p", "table-scroll-tip", "Прокрутите таблицу вбок, чтобы увидеть другие даты."), table);
    else {
      content.append(create("div", "error-box", "Формат ответа отличается от ожидаемой таблицы журнала. Данные не преобразованы, чтобы не перепутать студентов и отметки."));
      content.append(jsonDetails(data, "Ответ портала"));
    }
    const ktp = renderKtp(model,ids,context.refresh,context);
    if (ktp) {
      ktp.open = !!topicsOpen && !savedId;
      content.append(ktp);
      const openTopics = create("button", "quiet-button journal-topics", "К темам КТП");
      openTopics.append(icon("down"));
      openTopics.type = "button";
      openTopics.onclick = () => {
        ktp.open = true;
        ktp.querySelector("summary").focus({preventScroll: true});
        ktp.scrollIntoView({block: "start"});
      };
      journalTools.append(openTopics);
    }
    if(table) {
      table.scrollLeft=left; table.scrollTop=top;
      const col = savedId && table.querySelector('[data-lesson-id="'+savedId+'"]');
      if(col) {
        col.classList.add("issued-column");
        table.scrollLeft += col.getBoundingClientRect().left - table.getBoundingClientRect().left - (table.querySelector(".student-column")?.offsetWidth || 0);
        table.scrollTop=0;
        col.tabIndex=-1; col.focus({preventScroll:true});
      }
    }
  } catch (error) {
    if (version !== journalVersion) return;
    content.replaceChildren(create("div", "error-box", error.message));
  } finally {
    if (!restore && version === journalVersion && document.activeElement?.id === "journal-title") {
      journalPanel.scrollIntoView({block: "start"});
    }
  }

}

async function openScheduleJournal(groupId, subjectId, group, lessonDate, subject) {
  const version = ++journalVersion;
  const groupInfo = {...(group || {}), id: groupId};
  subjectList.replaceChildren(create("div", "empty", "Чтобы посмотреть список предметов, выберите группу."));
  currentGroup = groupInfo;
  journalPanel.hidden = false;
  document.querySelector("#selected-group-label").textContent = displayName(groupInfo, "Группа");
  document.querySelector("#journal-title").textContent = `${displayName(subject, "Предмет")} · ${displayName(groupInfo, "Группа")}`;
  goToSection("journal-panel", document.querySelector("#journal-title"));
  const content = document.querySelector("#journal-content");
  content.replaceChildren(create("div", "empty", "Подбираем учебный период и предмет журнала…"));
  try {
    const raw = await api(`/api/gradebook/groups/${encodeURIComponent(groupId)}/entries`);
    const matches = flattenSubjects(raw).filter((subject) => String(subject.id ?? subject.scheduleSubjectId) === String(subjectId) && subject._entryId);
    if (version !== journalVersion) return;
    const dateKey = String(lessonDate || "").slice(0, 10);
    const inDateRange = matches.filter((subject) => {
      const start = String(subject._term?.startDate || "").slice(0, 10);
      const end = String(subject._term?.endDate || "").slice(0, 10);
      return dateKey && start && end && dateKey >= start && dateKey <= end;
    });
    const candidates = inDateRange;
    if (candidates.length !== 1) {
      throw new Error(candidates.length ? "Для этой пары найдено несколько подходящих периодов. Выберите период в списке журнала группы." : "Для этой пары не найден предмет в журнале группы.");
    }
    const selected = candidates[0];
    await openSubject(selected._entryId, selected, groupInfo,false,dateKey);
  } catch (error) {
    if (version !== journalVersion) return;
    content.replaceChildren(create("div", "error-box", error.message));

  }
}

function markLabel(value) {
  const text = String(value ?? "").trim();
  const map = { Two: "2", Three: "3", Four: "4", Five: "5", Success: "+", Fail: "−" };
  return map[text] || text;
}

function gradeClass(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "5" || text === "five") return "grade-five";
  if (text === "4" || text === "four") return "grade-four";
  if (text === "3" || text === "three") return "grade-three";
  if (text === "2" || text === "two") return "grade-two";
  if (["+", "success", "зачёт", "зачет"].includes(text)) return "grade-success";
  if (["-", "fail", "незачёт", "незачет"].includes(text)) return "grade-fail";
  return "grade-other";
}

function absenceLabel(value) {
  const text = String(value ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (text.includes("sickleave") || text.includes("sick")) return "Б";
  if (text.includes("islate") || text === "late") return "О";
  if (text.includes("notvalid") || text.includes("withoutreason")) return "НП";
  if (text.includes("validreason") || text.includes("excused")) return "УП";
  if (text.includes("absent") || text === "нб") return "НБ";
  return String(value ?? "Отсутствие");
}

function gradeDialog(student, lesson, ids, refresh) {
  const dialog = create("dialog", "grade-dialog");
  dialog.setAttribute("aria-label", "Оценка за задание");
  const date = String(lesson.date).slice(0,10);
  const set = lesson.markSets?.[student.id] ?? null;
  const chooser = create("select");
  chooser.setAttribute("aria-label", "Задание или посещаемость");
  const tasks = Array.isArray(lesson.tasks) ? lesson.tasks : [];
  const generalTasks = new Set();
  for (const task of (ids.editable ? tasks : [])) {
    const title = task.topic || task.name || task.title || `Задание №${task.id}`;
    const isGeneral = normalizeName(title) === "не предусмотрено";
    if (isGeneral) generalTasks.add(String(task.id));
    chooser.append(new Option(isGeneral ? "Оценка за занятие" : title, String(task.id)));
  }
  if (ids.attendance) chooser.append(new Option("Посещаемость", "attendance"));
  const reason = create("input");
  reason.setAttribute("aria-label","Причина отсутствия");
  reason.placeholder = "Причина (необязательно)"; reason.maxLength = 500;
  const rating = create("select");
  const guidance = create("p", "dialog-subtitle");
  const status = create("p", "dialog-status");
  status.setAttribute("role","status");
  const cancel = create("button", "secondary-button", "Отмена");
  const save = create("button", "primary-button", "Сохранить в RISОбраз");
  const current = () => set?.marks?.[chooser.value]?.value;
  function choose() {
    const att = chooser.value === "attendance";
    rating.replaceChildren();
    reason.hidden = !att;
    rating.hidden = !chooser.options.length;
    guidance.textContent = att ? "Выберите отметку посещаемости для студента." :
      generalTasks.has(chooser.value) ? "РИСОбраз обозначает это задание как «не предусмотрено». Здесь можно поставить оценку за занятие." :
      chooser.value ? "Выберите оценку за указанное задание." : "";
    guidance.hidden = !guidance.textContent;
    if (att) {
      for (const [v,label] of [["","Был"],["IsAbsentByNotValidReason","НП · без уважительной причины"],["IsAbsentByValidReason","УП · уважительная причина"],["SickLeave","Б · болел"],["IsLate","О · опоздал"]]) rating.append(new Option(label,v));
      rating.value = set?.absenceType || "";
      reason.value = set?.absenceReason || "";
    } else {
      rating.append(new Option("Выберите оценку",""));
      for (const v of ["Five","Four","Three","Two"]) rating.append(new Option(markLabel(v),v));
    }
    rating.setAttribute("aria-label", att ? "Посещаемость" : "Новая оценка");
    status.textContent = "Сейчас в журнале: " + (markLabel(current()) || "нет оценки");
    if (att) status.textContent = "Сейчас в журнале: " + (set?.absenceType ? absenceLabel(set.absenceType) : "был");
    if (!chooser.options.length) status.textContent = "На занятии ещё нет задания для оценки.";
    save.disabled = true;
  }
  chooser.onchange = choose;
  rating.onchange = reason.oninput = () => {
    save.disabled = chooser.value === "attendance" ? rating.value === (set?.absenceType || "") && (!rating.value || reason.value === (set?.absenceReason || "")) : !rating.value || rating.value === current() || !chooser.value;
  };
  choose();
  cancel.onclick = () => dialog.close();
  let busy = false;
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  save.onclick = async () => {
    if (busy || save.disabled) return;
    busy = true;
    save.disabled = cancel.disabled = chooser.disabled = rating.disabled = true;
    const task = tasks.find(t => String(t.id) === chooser.value);
    status.textContent = "Сохраняем и сверяем с журналом…";
    try {
      const result = await api("/api/gradebook/grade", {method:"PUT", body:JSON.stringify({
        ...ids, student:student.id, lesson:lesson.id, task:task?.id,
        title:task?.topic || task?.name || task?.title || "", date, value:rating.value || null, expected:set,
        kind:chooser.value === "attendance" ? "attendance" : "grade", reason:reason.value,
      })});
      if (result.verified !== true) throw Error("Сохранение не подтверждено.");
      dialog.close();
      showToast("Запись подтверждена журналом.");
      await refresh();
    } catch (error) {
      status.textContent = error.message;
      cancel.disabled = false;
      cancel.textContent = "Перечитать журнал";
      cancel.onclick = () => { dialog.close(); refresh(); };
    } finally { busy = false; }
  };
  const actions = create("div", "dialog-actions");
  actions.append(cancel, save);
  dialog.append(create("h2", "", displayName(student)), create("p", "dialog-subtitle", document.querySelector("#journal-title").textContent + " · " + date.split("-").reverse().join(".")));
  if (chooser.options.length) dialog.append(create("p", "dialog-field-caption", "Задание или посещаемость"), chooser);
  dialog.append(guidance, rating, reason, status);
  if (ids.editable && !tasks.length) {
    if (ids.editable && Array.isArray(lesson.tasks)) {
      const name = create("input");
      name.placeholder = "Название задания"; name.setAttribute("aria-label",name.placeholder); name.maxLength=200;
      const add = create("button","secondary-button","Создать задание для группы");
      add.disabled=true;
      name.oninput=()=>{add.disabled=busy || !name.value.trim();};
      add.onclick=async()=>{
        if (busy || add.disabled) return;
        busy=true; dialog.querySelectorAll("button,input,select").forEach(el=>{el.disabled=true;});
        try {
          const result=await api("/api/gradebook/task",{method:"POST",body:JSON.stringify({...ids,lesson:lesson.id,date:lesson.date,topic:name.value.trim()})});
          if(!result.verified)throw Error("Проверьте список заданий.");
          dialog.close(); await refresh(); showToast("Задание создано. Выберите ячейку для оценки.");
        } catch(e){status.textContent=e.message;cancel.disabled=false;cancel.textContent="Перечитать журнал";cancel.onclick=()=>{dialog.close();refresh();};}
        finally{busy=false;}
      };
      dialog.append(name,add);
    }
    const a = create("a","","Открыть журнал группы и добавить задание");
    a.href = "https://prof.obramur.ru/journal/#/gradebook/" + ids.group;
    a.target = "_blank"; a.rel = "noopener noreferrer";
    dialog.append(create("p","","Для оценки нужно задание. Посещаемость можно отметить отдельно."),a);
  }
  dialog.append(actions);
  document.body.append(dialog);
  dialog.showModal();
}

function numberOr(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function journalHoursSummary(lessons, subject) {
  const actual = lessons.reduce((sum, lesson) => sum + lesson.hours, 0);
  const planned = subject?.plannedHours == null ? null : numberOr(subject.plannedHours);
  const stats = [
    ["Проведено", actual],
    ["По плану", planned],
  ];
  const bar = create("div", "journal-hours");
  for (const [label, value] of stats) {
    const card = create("div", "journal-hour");
    const amount = create("strong", "", value == null ? "—" : value.toLocaleString("ru-RU", {maximumFractionDigits: 1}));
    amount.append(create("small", "", " ч"));
    card.append(amount, create("span", "", label));
    bar.append(card);
  }
  return bar;
}

function recordedLessons(model) {
  const today = toIsoDate(new Date());
  const lessons = Array.isArray(model?.lessons) ? model.lessons : [];
  return lessons.flatMap(lesson => {
    const date = day(lesson);
    const hours = numberOr(lesson?.duration);
    if (!lesson?.id || !date || date > today || hours <= 0) return [];
    const parsedDate = new Date(`${date}T12:00:00`);
    if (toIsoDate(parsedDate) !== date) return [];
    const tasks = Array.isArray(lesson.tasks) ? lesson.tasks : [];
    const topics = [lesson.topic, lesson.name, ...tasks.map(task => task.topic || task.name || task.title)];
    return [{date, hours, topics: topics.filter(Boolean).join(" ")}];
  }).sort((left, right) => right.date.localeCompare(left.date));
}

function lessonStatistics(lessons, options = {}) {
  const details = create("details", "lesson-statistics");
  details.open = options.open ?? false;
  const summary = create("summary", "", "Статистика занятий");
  const help = create("p", "read-only-note", "Учитываются пары с указанными часами в журнале этого предмета по сегодняшний день.");
  const controls = create("div", "statistics-controls");
  const modeLabel = create("label", "", "Группировка");
  const grouping = create("select");
  grouping.append(new Option("По неделям", "week"), new Option("По датам", "day"));
  grouping.value = options.groupBy ?? "week";
  modeLabel.append(grouping);
  const searchLabel = create("label", "", "Поиск по занятиям");
  const search = create("input");
  search.type = "search";
  search.placeholder = "Дата, номер недели или тема";
  search.value = options.search ?? "";
  searchLabel.append(search);
  controls.append(modeLabel, searchLabel);
  const status = create("p", "statistics-total");
  status.setAttribute("role", "status");
  const table = create("table", "statistics-table");
  table.setAttribute("aria-label", "Сводка проведённых занятий");
  const head = table.createTHead().insertRow();
  for (const label of ["Период", "Пар", "Часов"]) {
    const cell = create("th", "", label);
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();

  function render() {
    const query = normalizeName(search.value);
    const periods = new Map();
    let pairs = 0;
    let hours = 0;
    for (const lesson of lessons) {
      const {from, to} = weekRange(new Date(`${lesson.date}T12:00:00`), 0, 7);
      const week = `Неделя ${isoWeek(from)}`;
      const date = lesson.date.split("-").reverse().join(".");
      const range = formatWeekCaption(from, to);
      if (query && !normalizeName(`${lesson.date} ${date} ${week} ${range} ${lesson.topics}`).includes(query)) continue;
      const key = grouping.value === "week" ? from : lesson.date;
      const label = grouping.value === "week" ? `${week} · ${range}` : date;
      const period = periods.get(key) ?? {label, pairs: 0, hours: 0};
      period.pairs++;
      period.hours += lesson.hours;
      periods.set(key, period);
      pairs++;
      hours += lesson.hours;
    }
    body.replaceChildren();
    for (const period of periods.values()) {
      const row = body.insertRow();
      const label = create("th", "", period.label);
      label.scope = "row";
      row.append(label);
      row.insertCell().textContent = period.pairs;
      row.insertCell().textContent = formatHours(period.hours);
    }
    table.hidden = !pairs;
    status.textContent = pairs ? `Пар ${pairs} · Часов ${formatHours(hours)}` :
      lessons.length ? "По вашему запросу занятий не найдено." : "В журнале пока нет проведённых занятий с указанными часами.";
  }

  grouping.addEventListener("change", render);
  search.addEventListener("input", render);
  render();
  details.append(summary, help, controls, status, table);
  return details;
}

function renderGradebookTable(model, edit, context) {
  const students = Array.isArray(model?.students) ? model.students : [];
  const lessons = Array.isArray(model?.lessons) ? [...model.lessons] : [];
  if (!students.length || !lessons.length) return null;

  lessons.sort((left, right) => {
    const byDate = String(left.date || "").localeCompare(String(right.date || ""));
    if (byDate) return byDate;
    return Number(left.scheduleLessonId || left.id || 0) - Number(right.scheduleLessonId || right.id || 0);
  });

  const wrapper = create("div", "gradebook-table-wrap");
  wrapper.tabIndex = 0;
  wrapper.setAttribute("role", "region");
  wrapper.setAttribute("aria-label", "Таблица успеваемости, прокрутка по датам");
  const table = create("table", "gradebook-table");
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const studentHeader = create("th", "student-column", "Студент");
  studentHeader.scope = "col";
  headerRow.append(studentHeader);
  const availableKeys = new Set(availableSlots(lessons,null).map(x=>x.key));
  for (const lesson of lessons) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.className = "lesson-column";
    const date = lesson.date ? new Date(`${String(lesson.date).slice(0, 10)}T12:00:00`) : null;
    cell.append(create("span", "lesson-date", date && Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit" }).format(date) : "Дата"));

    const taskNames = Array.isArray(lesson.tasks) ? lesson.tasks.map((task) => task.topic || task.name || task.title).filter(Boolean) : [];
    const title = taskNames.join(" · ") || lesson.topic || lesson.name || "";
    if (title) cell.title = String(title);
    cell.dataset.lessonId = lesson.id || "";
    if (context.ids && availableKeys.has(lessonKey(lesson))) {
      const plus=create("button","ktp-plus");
      plus.append(icon("plus"));
      plus.title="Выдать занятие на " + day(lesson);
      plus.setAttribute("aria-label",plus.title);
      plus.onclick=()=>{
        issueLessonDialog(context.model, context.ids, context.refresh, day(lesson), null, lessonKey(lesson));
      };
      cell.append(plus);
      cell.ondragover=e=>{if(context.drag)e.preventDefault();};
      cell.ondrop=e=>{if(!context.drag)return;e.preventDefault();context.drag(lessonKey(lesson));};
    }
    headerRow.append(cell);
  }
  headerRow.append(create("th","average-column","Средний балл"));
  head.append(headerRow);
  table.append(head);

  const body = document.createElement("tbody");
  for (const student of students) {
    const row = document.createElement("tr");
    const nameCell = create("th", "student-column");
    nameCell.scope = "row";
    const number = student.number ? create("span", "student-number", String(student.number)) : null;
    const name = create("span", "student-fullname", displayName(student, "Студент"));
    const nameLine = create("span", "student-name");
    if (number) nameLine.append(number);
    nameLine.append(name);
    nameCell.append(nameLine);
    row.append(nameCell);

    for (const lesson of lessons) {
      const cell = create("td", "mark-cell");
      const set = lesson.markSets?.[student.id] || lesson.markSets?.[String(student.id)] || {};
      const markValues = Object.values(set.marks || {}).filter((mark) => mark && mark.value !== null && mark.value !== undefined && String(mark.value) !== "");
      if (set.absenceType) {
        const absence = create("span", "mark-badge absence-badge", absenceLabel(set.absenceType));
        if (set.absenceReason) absence.title = String(set.absenceReason);
        cell.append(absence);
      }
      for (const mark of markValues) {
        const badge = create("span", `mark-badge ${gradeClass(mark.value)}`, markLabel(mark.value));
        cell.append(badge);
      }
      if (!cell.childNodes.length) cell.append(create("span", "mark-empty", "—"));
      const date = String(lesson.date).slice(0,10);
      if (edit && lesson.id && student.id &&
          (student.startDate === null || (student.startDate && date >= String(student.startDate).slice(0,10))) && (!student.endDate || date < String(student.endDate).slice(0,10)) &&
          (lesson.markSets == null || typeof lesson.markSets === "object") && (lesson.tasks || []).every(t => Number.isSafeInteger(t.id) && t.id > 0)) {
        const button = create("button", "edit-mark");
        button.setAttribute("aria-label", `Изменить оценку: ${displayName(student)}, ${date}`);
        button.append(...Array.from(cell.childNodes), icon("edit"));
        button.onclick = () => edit(student, lesson);
        cell.append(button);
      }
      row.append(cell);
    }
    const avg = student.averageScore;
    row.append(create("td","average-column", typeof avg === "number" ? avg.toLocaleString("ru-RU",{maximumFractionDigits:2}) : "—"));
    body.append(row);
  }
  table.append(body);
  wrapper.append(table);
  return wrapper;
}

function renderKtp(model, ids, refresh, context) {
  const program = model?.workingProgram;
  const topics = Array.isArray(program?.topics) ? program.topics : [];
  if (!topics.length) return null;
  const section = create("details", "ktp-read-panel");
  const allActivities = topics.flatMap((topic) => Array.isArray(topic.lessons) ? topic.lessons : []);
  const totalHours = allActivities.reduce((sum, activity) => sum + numberOr(activity?.duration), 0);
  const summary = create("summary", "ktp-heading");
  const title = create("span", "ktp-heading-title", "Темы КТП");
  title.append(icon("down", "disclosure"));
  summary.append(title);
  if (allActivities.length) {
    summary.append(create("span", "ktp-heading-meta",
      `${topics.length} тем · ${allActivities.length} работ · ${formatHours(totalHours)} ч в плане`));
  }
  section.append(summary);
  const issued = new Map();
  const dates = new Map();
  for (const lesson of model.lessons || []) {
    for (const [id, hours] of Object.entries(lesson.plannedLessons || {})) {
      if (hours > 0) dates.set(id, [...(dates.get(id) || []), String(lesson.date).slice(0,10).split("-").reverse().join(".")]);
      if (typeof hours === "number" && hours >= 0)
        issued.set(id, (issued.get(id) || 0) + hours);
    }
  }
  const list = create("div", "ktp-list");
  topics.forEach((topic, index) => {
    const code = (topic.sectionIndex != null && topic.index != null ? topic.sectionIndex + "." + topic.index : "") || topic.code || topic.number || topic.topicNumber || String(index + 1);
    const title = topic.title || topic.name || topic.content || `Тема ${code}`;
    const activities = Array.isArray(topic.lessons) ? topic.lessons : [];
    const topicTotal = activities.length
      ? activities.reduce((sum, activity) => sum + numberOr(activity?.duration), 0)
      : numberOr(topic.duration, numberOr(topic.hours));
    const topicActual = activities.reduce((sum, activity) => sum + (issued.get(String(activity.id)) || 0), 0);
    const card = create("article", "ktp-card");
    if (topicTotal > 0 && topicActual >= topicTotal) card.classList.add("complete");
    const heading = create("div", "ktp-topic-heading");
    const copy = create("div", "ktp-topic-copy");
    copy.append(create("strong", "ktp-code", `Тема ${code}`));
    copy.append(create("span", "ktp-title", String(title)));
    heading.append(copy);
    card.append(heading);
    if (activities.length) {
      const rows = create("ul", "ktp-activities");
      for (const activity of activities) {
        const row = document.createElement("li");
        const activityName = activity.name || activity.topic || activity.content || activity.description || activity.title || "Работа без названия";
        const info = create("div", "ktp-activity-main");
        info.append(create("span", "ktp-activity-name", String(activityName)));
        const actual = issued.get(String(activity.id)) ?? 0;
        const done = activity.duration > 0 && actual >= activity.duration;
        const status = done ? "Выдано" : actual > 0 ? "Частично выдано" : "В плане";
        const meta = [status, `${formatHours(actual)} из ${activity.duration ?? "?"} ч`].filter(Boolean).join(" · ");
        info.append(create("span", "ktp-activity-meta " + (done ? "issued" : actual > 0 ? "partial" : ""), meta));
        const when = dates.get(String(activity.id));
        if (when) info.append(create("small","ktp-dates",[...new Set(when)].join(" · ")));
        const action = create("div", "ktp-activity-action");
        if (ids && !done && program.isApproved === true && activity.id) {
          const assign = create("button","secondary-button ktp-assign","Выдать");
          assign.type = "button";
          assign.onclick = () => issueLessonDialog(model, ids, refresh, context.pairDate, activity.id);
          action.append(assign);
          row.draggable=true;
          row.ondragstart=e=>{
            context.drag = key => issueLessonDialog(model, ids, refresh, "", activity.id, key);
            e.dataTransfer.setData("text/plain",activityName);
            e.dataTransfer.effectAllowed="copy";
          };
          row.ondragend=()=>{context.drag=null;};
        } else {
          action.append(create("span", "ktp-state " + (done ? "issued" : actual > 0 ? "partial" : ""), status));
        }
        row.className = done ? "issued-row" : actual ? "partial-row" : "planned-row";
        row.append(info, action);
        rows.append(row);
      }
      card.append(rows);
    }
    list.append(card);
  });
  section.append(list);
  return section;
}

function topicCode(topic, index) {
  return (topic.sectionIndex != null && topic.index != null ? topic.sectionIndex + "." + topic.index : "") ||
    topic.code || topic.number || topic.topicNumber || String(index + 1);
}

function issuedHours(model) {
  const issued = new Map();
  for (const lesson of model?.lessons || []) {
    for (const [id, hours] of Object.entries(lesson.plannedLessons || {})) {
      if (typeof hours === "number" && hours >= 0)
        issued.set(String(id), (issued.get(String(id)) || 0) + hours);
    }
  }
  return issued;
}

function formatHours(value) {
  return Number(value).toLocaleString("ru-RU", {maximumFractionDigits: 1});
}

function renderIssueAction(model, ids, refresh, pairDate) {
  const heading = journalPanel.querySelector(".journal-heading");
  if (!heading) return;
  let actions = heading.querySelector(".journal-heading-actions");
  if (!actions) {
    actions = create("div", "journal-heading-actions");
    const badge = heading.querySelector(".read-only-badge");
    if (badge) { badge.replaceWith(actions); actions.append(badge); }
    else heading.append(actions);
  }
  actions.querySelector(".journal-issue")?.remove();
  if (!ids) return;
  const issue = create("button", "primary-button journal-issue", "Выдать занятие");
  issue.type = "button";
  issue.onclick = () => issueLessonDialog(model, ids, refresh, pairDate);
  actions.append(issue);
}

function issueLessonDialog(model, ids, refresh, pairDate = "", preferredWork = null, preferredLessonKey = "") {
  if (!ids) return;
  const dialog = create("dialog", "grade-dialog issue-dialog");
  dialog.setAttribute("aria-label", "Выдать занятие");
  const topics = Array.isArray(model?.workingProgram?.topics) ? model.workingProgram.topics : [];
  const activityById = new Map();
  for (const topic of topics) {
    for (const activity of topic.lessons || []) {
      const id = Number(activity.id);
      if (Number.isSafeInteger(id) && id > 0) activityById.set(String(id), activity);
    }
  }
  const issued = issuedHours(model);
  const lessons = Array.isArray(model?.lessons) ? model.lessons : [];
  const slots = availableSlots(lessons, null);
  const slotHasWork = (slot, activityId) => {
    const activity = activityById.get(String(activityId));
    const total = Number(activity?.duration);
    return Boolean(slot && activity && Number.isFinite(total) && total > 0 &&
      (issued.get(String(activityId)) || 0) < total &&
      Number(slot.l.plannedLessons?.[String(activityId)] || 0) === 0);
  };
  const dates = create("select");
  dates.id = "issue-lesson-date";
  dates.setAttribute("aria-label", "Дата занятия");
  const perDay = new Map();
  for (const slot of slots) perDay.set(day(slot.l), (perDay.get(day(slot.l)) || 0) + 1);
  for (const slot of slots) {
    const date = day(slot.l);
    const suffix = slot.l.id ? "занятие" : "создать занятие";
    const number = perDay.get(date) > 1 ? " №" + (slot.l.scheduleLessonId || slot.l.id || "") : "";
    dates.append(new Option(
      date.split("-").reverse().join(".") + " · свободно " + formatHours(slot.free) + " ч · " + suffix + number,
      slot.key
    ));
  }
  if (!slots.length) dates.append(new Option("Нет свободных пар", ""));
  dates.disabled = !slots.length;

  const search = create("input"); search.type="search"; search.placeholder="Название работы или номер темы"; search.setAttribute("aria-label","Найти работу");
  const work = create("select"); work.size=4;
  work.id = "issue-lesson-work";
  work.setAttribute("aria-label", "Работа по КТП");
  const selectedWork = create("p", "selected-work");
  selectedWork.id = "issue-work-selection";
  work.setAttribute("aria-describedby", selectedWork.id);
  const hours = create("input");
  hours.id = "issue-lesson-hours";
  hours.type = "number";
  hours.min = "1";
  hours.step = "1";
  hours.setAttribute("aria-label", "Часы");
  const deadline = create("input");
  deadline.id = "issue-lesson-deadline";
  deadline.type = "date";
  deadline.setAttribute("aria-label", "Срок задания");
  const status = create("p", "dialog-status");
  status.id = "issue-lesson-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const cancel = create("button", "secondary-button", "Отмена");
  const save = create("button", "primary-button", "Подтвердить выдачу");
  save.setAttribute("aria-describedby", status.id);

  let works = [];
  const currentSlot = () => slots.find((slot) => slot.key === dates.value);
  const currentWork = () => works.find((item) => String(item.activity.id) === work.value);

  function rebuildWorks(preselect) {
    const slot = currentSlot();
    works = [];
    work.replaceChildren();
    for (const [index, topic] of topics.entries()) {
      const group = document.createElement("optgroup");
      group.label = "Тема " + topicCode(topic, index) + ": " + (topic.title || topic.name || "без названия");
      let added = false;
      for (const activity of topic.lessons || []) {
        if (search.value && !(group.label+" "+activity.name).toLocaleLowerCase("ru").includes(search.value.trim().toLocaleLowerCase("ru"))) continue;
        const id = Number(activity.id);
        const total = Number(activity.duration);
        if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(total) || total <= 0) continue;
        const used = issued.get(String(id)) || 0;
        if (used >= total) continue;
        if (slot && Number(slot.l.plannedLessons?.[String(id)] || 0) > 0) continue;
        group.append(new Option(
          (activity.name || "Работа без названия") + " · осталось " + formatHours(total - used) + " ч",
          String(id)
        ));
        works.push({activity, remaining: total - used});
        added = true;
      }
      if (added) work.append(group);
    }
    if (!works.length) {
      work.append(new Option("Нет доступных работ", ""));
      work.disabled = true;
      return;
    }
    work.disabled = false;
    work.value = preselect && works.some((item) => String(item.activity.id) === String(preselect))
      ? String(preselect)
      : String(works[0].activity.id);
  }

  function maxHours() {
    const slot = currentSlot(), item = currentWork();
    return slot && item ? Math.max(0, Math.floor(Math.min(slot.free, item.remaining))) : 0;
  }

  function syncHours(reset) {
    const max = maxHours();
    hours.max = String(max);
    if (reset || !hours.value || hours.valueAsNumber > max)
      hours.value = max > 0 ? String(max) : "";
  }

  function defaultDeadline(slot) {
    const base = day(slot?.l);
    if (!base) return "";
    const next = (lessons || []).map((lesson) => day(lesson)).filter((date) => date > base).sort()[0];
    if(next) return next;
    const fallback = new Date(base + "T12:00:00");
    fallback.setDate(fallback.getDate() + 7);
    return toIsoDate(fallback);
  }

  function syncDeadline() {
    const slot = currentSlot();
    if (!slot) {
      deadline.min = "";
      deadline.value = "";
      return;
    }
    deadline.min = day(slot.l);
    deadline.value = defaultDeadline(slot);
  }

  function validate() {
    const slot = currentSlot(), item = currentWork(), max = maxHours();
    selectedWork.textContent = item?.activity.name || "";
    selectedWork.hidden = !selectedWork.textContent;
    let why = "";
    if (![ids.group, ids.entry, ids.subject].every((value) => Number.isSafeInteger(value) && value > 0))
      why = "Не удалось определить группу или предмет журнала. Обновите страницу и откройте журнал заново.";
    else if (!slots.length)
      why = "В журнале нет свободных пар для выдачи. Проверьте расписание и уже выданные часы.";
    else if (!slot)
      why = "Выберите дату занятия.";
    else if (!works.length)
      why = "На выбранную дату нет подходящих работ: все работы уже выданы или стоят на этой паре.";
    else if (!item)
      why = "Выберите работу из КТП.";
    else if (max < 1)
      why = "На этой паре не осталось свободных часов.";
    else if (!Number.isInteger(hours.valueAsNumber) || hours.valueAsNumber < 1 || hours.valueAsNumber > max)
      why = "Введите целое число от 1 до " + max + " ч.";
    else if (!deadline.value || deadline.value < deadline.min)
      why = "Срок задания должен быть не раньше даты занятия.";
    save.disabled = Boolean(why);
    status.classList.toggle("error", Boolean(why));
    status.textContent = why || "Свободно на паре: " + formatHours(slot.free) + " ч. У работы осталось " + formatHours(item.remaining) + " ч.";
  }

  const field = (caption, control) => {
    const label = create("label", "dialog-field");
    label.append(create("span", "dialog-field-caption", caption), control);
    return label;
  };

  dates.onchange = () => {
    syncDeadline();
    rebuildWorks(work.value);
    syncHours(true);
    validate();
  };
  work.onchange = () => {
    syncHours(true);
    validate();
  };
  hours.oninput = deadline.oninput = validate;
  cancel.onclick = () => dialog.close();

  let busy = false;
  let failed = false;
  dialog.oncancel = (event) => { if (busy) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  save.onclick = async () => {
    const slot = currentSlot(), item = currentWork();
    if (busy || save.disabled || !slot || !item) return;
    busy = true;
    failed = false;
    dates.disabled = work.disabled = hours.disabled = deadline.disabled = save.disabled = cancel.disabled = true;
    status.classList.remove("error");
    status.textContent = "Выдаём и сверяем с журналом…";
    try {
      const activity = item.activity;
      const result = await api("/api/gradebook/topic", {method: "PUT", body: JSON.stringify({
        ...ids,
        slotKey: slot.key,
        lesson: slot.l.id,
        activity: Number(activity.id),
        name: activity.name,
        date: slot.l.date,
        expected: slot.l.plannedLessons || {},
        issued: issued.get(String(activity.id)) || 0,
        hours: hours.valueAsNumber,
        deadline: deadline.value,
      })});
      if (result.verified !== true) throw new Error("Проверьте выдачу в журнале.");
      if (dialog.isConnected) dialog.close();
      showToast("Тема выдана. Проверьте часы в журнале.");
      await refresh(result.lessonId);
    } catch (error) {
      failed = true;
      const detail = error.message === "Проверьте занятие и часы."
        ? " (group=" + ids.group + ", entry=" + ids.entry + ", subject=" + ids.subject +
          ", activity=" + Number(item?.activity?.id) + ", hours=" + hours.valueAsNumber + ")"
        : "";
      status.textContent = error.message + detail;
      status.classList.add("error");
      cancel.disabled = false;
      cancel.textContent = "Перечитать журнал";
      cancel.onclick = () => { dialog.close(); refresh(); };
    } finally {
      busy = false;
      if (dialog.isConnected && !failed) {
        dates.disabled = !slots.length;
        work.disabled = !works.length;
        hours.disabled = deadline.disabled = false;
        cancel.disabled = false;
        validate();
      }
    }
  };

  const base = (preferredLessonKey && slots.find((slot) => slot.key === preferredLessonKey)) ||
    (pairDate && slots.find((slot) => day(slot.l) === String(pairDate).slice(0, 10))) ||
    suggestSlot(slots, lessons, pairDate) || slots[0];
  const preferred = preferredWork && base && !slotHasWork(base, preferredWork)
    ? slots.find((slot) => day(slot.l) >= day(base.l) && slotHasWork(slot, preferredWork)) ||
      slots.find((slot) => slotHasWork(slot, preferredWork)) || base
    : base;
  dates.value = preferred?.key || "";
  rebuildWorks(preferredWork);
  syncDeadline();
  syncHours(true);
  validate();

  const actions = create("div", "dialog-actions");
  actions.append(cancel, save);
  search.oninput=()=>{rebuildWorks(work.value);syncHours(true);validate();};
  const hint = create("p", "dialog-hint", slots.length
    ? `Свободных пар: ${slots.length}. Сначала выберите дату — подходящие работы подберутся автоматически.`
    : "Свободных пар для выдачи нет.");
  dialog.append(
    create("h2", "", "Выдать занятие"),
    create("p", "dialog-subtitle", document.querySelector("#journal-title").textContent),
    hint,
    field("Дата занятия", dates),
    field("Поиск по КТП",search), field("Работа по КТП", work), selectedWork,
    field("Часы", hours),
    field("Срок задания · подставляется следующая дата", deadline),
    status,
    actions
  );
  document.body.append(dialog);
  dialog.showModal();
}

function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function weekRange(today = new Date(), offset = weekOffset, days = 14) {
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offset * 7);
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + days - 1);
  return { from: toIsoDate(monday), to: toIsoDate(sunday) };
}

function isoWeek(monday) {
  const thursday = new Date(`${monday}T00:00:00Z`);
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.valueOf() - yearStart) / (7 * 86400000)) + 1;
}

function formatDay(value) {
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  if (!Number.isFinite(date.valueOf())) return String(value || "День");
  return new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "short" }).format(date);
}

function datesBetween(from, to) {
  const start = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  const dates = [];
  for (let cursor = start; Number.isFinite(cursor.valueOf()) && cursor <= end; cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1)) {
    dates.push(toIsoDate(cursor));
  }
  return dates;
}

function formatWeekCaption(from, to) {
  const start = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  return new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short",year:"numeric"}).formatRange(start,end);
}

function roomName(room) {
  if (!room) return "";
  if (typeof room === "string") return room;
  const building = room.building?.name || room.buildingName;
  const name = room.name || room.number || "";
  return [building, name].filter(Boolean).join(" · ");
}

function scheduleDays(raw) {
  const days = Array.isArray(raw?.days) ? raw.days : raw?.data?.days;
  return Array.isArray(days) ? days : null;
}

function scheduleDayDate(entry) {
  return String(entry?.date || entry?.day || "").slice(0, 10);
}

function renderSchedule(raw, from, to) {
  const rawDays = scheduleDays(raw);
  scheduleContent.replaceChildren();
  if (!rawDays) {
    scheduleContent.append(create("div", "empty", "Портал не вернул занятия на выбранные даты."));
    if (raw) scheduleContent.append(jsonDetails(raw, "Ответ портала"));
    return;
  }
  const byDate = new Map();
  for (const entry of rawDays) {
    const date = scheduleDayDate(entry);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) byDate.set(date, entry);
  }
  const dates = datesBetween(from, to);
  const today = toIsoDate(new Date());
  const grid = create("div", "schedule-grid");
  let week;
  for (const [index,date] of dates.entries()) {
    if (index % 7 === 0) {
      week=create("section","schedule-week");
      const period = formatWeekCaption(date, dates[Math.min(index + 6, dates.length - 1)]);
      week.append(create("h3", "week-title", `Неделя ${isoWeek(date)} · ${period}`));
      grid.append(week);
    }
    const card = create("section", "day-card");
    const dateObject = new Date(`${date}T12:00:00`);
    const weekend = [0, 6].includes(dateObject.getDay());
    if (weekend) card.classList.add("weekend");
    if (date === today) card.classList.add("today");
    const heading = create("div", "day-heading");
    const weekday=create("strong","day-weekday",dateObject.toLocaleDateString("ru-RU",{weekday:"short"}));
    heading.append(weekday,create("time","day-date",date.split("-").reverse().join(".")));
    if (date === today) heading.append(create("span", "day-today", "Сегодня"));
    card.append(heading, renderScheduleLessons(byDate.get(date), date));
    week.append(card);
  }
  scheduleContent.append(grid);
}

function renderScheduleLessons(entry, date) {
  const body = create("div", "day-body");
  const events = Array.isArray(entry?.lessons) ? entry.lessons : [];
  const lessonRows = events.flatMap((event) => {
    const lessons = Array.isArray(event.lessons) ? event.lessons : [];
    return lessons.map((lesson) => ({ event, lesson }));
  });
  lessonRows.sort((left, right) => {
    const byTime = String(left.event?.startTime || "").localeCompare(String(right.event?.startTime || ""));
    if (byTime) return byTime;
    return displayName(left.lesson?.scheduleSubject || left.lesson?.subject || {}, "").localeCompare(
      displayName(right.lesson?.scheduleSubject || right.lesson?.subject || {}, ""), "ru");
  });
  if (!lessonRows.length) {
    body.append(create("p", "day-empty", entry?.isHoliday ? "Выходной" : "Нет занятий"));
  }
  for (const { event, lesson } of lessonRows) {
    const group = lesson.studentGroup || lesson.group;
    const subject = lesson.scheduleSubject || lesson.subject;
    const groupId = group?.id || lesson.studentGroupId;
    const subjectId = subject?.id || lesson.scheduleSubjectId;
    const button = create("button", "lesson-card");
    button.type = "button";
    button.disabled = !(groupId && subjectId);
    const times = [event.startTime, event.endTime].filter(Boolean).map((value) => String(value).slice(0, 5)).join("–");
    button.append(create("span", "lesson-time", times || (event.ring ? `Пара ${event.ring}` : "Занятие")));
    button.append(create("span", "lesson-name", displayName(subject, "Предмет не указан")));
    const groupLabel = group?.name || group?.code || "Группа не указана";
    const room = roomName(lesson.classroom || lesson.room);
    button.append(create("span", "lesson-meta", [groupLabel, room].filter(Boolean).join(" · ")));
    if (groupId && subjectId) {
      const action = create("span", "lesson-action", "Открыть журнал");
      action.append(icon("forward"));
      button.append(action);
      button.addEventListener("click", () => openScheduleJournal(groupId, subjectId, group, date, subject));
    }
    body.append(button);
  }
  return body;
}

function readTimetable(teacherId, from, to) {
  return api(`/api/schedule/timetable?teacherId=${encodeURIComponent(teacherId)}&from=${from}&to=${to}`);
}

async function loadToday() {
  const version = ++todayVersion;
  const now = new Date();
  const date = toIsoDate(now);
  document.querySelector("#today-date").textContent = now.toLocaleDateString("ru-RU", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  if (!appliedTeacher) {
    todayContent.replaceChildren(create("div", "empty", "Выберите преподавателя в расписании."));
    return;
  }
  todayContent.replaceChildren(create("div", "empty", "Загружаем занятия на сегодня…"));
  try {
    const raw = await readTimetable(appliedTeacher, date, date);
    if (version !== todayVersion) return;
    const days = scheduleDays(raw);
    if (!days) throw new Error("Портал не вернул расписание на сегодня.");
    todayContent.replaceChildren(renderScheduleLessons(days.find(entry => scheduleDayDate(entry) === date), date));
  } catch (error) {
    if (version === todayVersion) todayContent.replaceChildren(create("div", "error-box", error.message));
  }
}

async function loadSchedule() {
  const version = ++scheduleVersion;
  journalVersion++;
  journalPanel.hidden = true;
  const { from, to } = weekRange();
  document.querySelector("#week-caption").textContent = formatWeekCaption(from, to);
  const weekButton = document.querySelector("#current-week");
  weekButton.textContent = `Неделя ${isoWeek(from)}`;
  weekButton.setAttribute("aria-label", `${weekButton.textContent}. Вернуться к текущей неделе`);
  if (!appliedTeacher) {
    scheduleContent.replaceChildren(create("div", "empty", "Выберите своё имя в списке преподавателей."));
    return;
  }
  scheduleContent.replaceChildren(create("div", "empty", "Загружаем расписание…"));
  try {
    const data = await readTimetable(appliedTeacher, from, to);
    if (version === scheduleVersion) renderSchedule(data, from, to);
  } catch (error) {
    if (version !== scheduleVersion) return;
    scheduleContent.replaceChildren(create("div", "error-box", error.message));
  }
}

function renderTeachers(raw) {
  const teachers = unwrapArray(raw, ["teachers"]);
  teacherSelect.replaceChildren();
  teacherSelect.append(new Option("Выберите преподавателя", ""));
  for (const teacher of teachers) {
    const id = teacher?.id ?? teacher?.teacherId;
    if (!id) continue;
    const option = new Option(displayName(teacher, "Преподаватель"), String(id));
    teacherSelect.append(option);
  }
  let saved;
  try { saved = preferenceKey() && localStorage.getItem(preferenceKey()); } catch {}
  const name = normalizeName(profile?.name);
  const matches = name ? teachers.filter(t => {
    const full = normalizeName(displayName(t));
    return full === name || full.startsWith(name + " ");
  }) : [];
  teacherSelect.value = matches.length === 1 ? String(matches[0].id ?? matches[0].teacherId) :
    saved && [...teacherSelect.options].some(o => o.value === saved) ? saved : "";
  teacherSelect.disabled = teachers.length === 0;
  document.querySelector("#apply-teacher").disabled = teachers.length === 0;
  if (!teachers.length) scheduleContent.replaceChildren(create("div", "error-box", "Не удалось загрузить список преподавателей."));
}

function jsonDetails(value, label) {
  const details = create("details", "data-inspector");
  const summary = create("summary", "", label);
  summary.append(icon("down", "disclosure"));
  const pre = create("pre", "json-view", JSON.stringify(value, null, 2));
  details.append(summary, pre);
  return details;
}

async function loadGroups() {
  groupList.replaceChildren(create("div", "empty", "Загружаем группы…"));
  try {
    renderGroups(await api("/api/gradebook/groups"));
  } catch (error) {
    groupList.replaceChildren(create("div", "error-box", error.message));
    throw error;
  }
}

async function loadTeachers() {
  try {
    renderTeachers(await api("/api/schedule/teachers"));
    appliedTeacher = teacherSelect.value;
    await Promise.all([loadToday(), teacherSelect.options.length > 1 && loadSchedule()]);
  } catch {
    const message = "Не удалось загрузить преподавателей. Можно открыть предмет через каталог групп.";
    scheduleContent.replaceChildren(create("div", "error-box", message));
    todayContent.replaceChildren(create("div", "error-box", message));
  }
}

function showWorkspace() {
  loginView.hidden = true;
  workspace.hidden = false;
  workspaceNav.hidden = false;
  document.querySelector("#logout").hidden = document.documentElement.hasAttribute("data-preview");
  setConnection(true);
  void loadGroups().catch(() => {}); // The catalog displays its own error.
  void loadTeachers();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector("button[type=submit]");
  const fields = new FormData(loginForm);
  submit.disabled = true;
  submit.textContent = "Подключаемся…";
  loginMessage.textContent = "";
  try {
    const signed = await api("/api/session", {
      method: "POST",
      body: JSON.stringify({ login: fields.get("login"), password: fields.get("password") }),
    });
    profile = signed.profile;
    loginForm.reset();
    showWorkspace();
  } catch (error) {
    loginMessage.textContent = error.message;
  } finally {
    submit.disabled = false;
    submit.textContent = "Войти";
  }
});

workspaceNav.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (link.hash === "#home") {
    goToSection("home", document.querySelector("#home-title"));
  } else if (link.hash === "#schedule") {
    goToSection("schedule", document.querySelector("#schedule-title"));
  } else if (link.hash === "#journal-panel" && !journalPanel.hidden) {
    goToSection("journal-panel", document.querySelector("#journal-title"));
  } else {
    catalog.open = true;
    goToSection("gradebook", catalog.querySelector("summary"));
  }
});
document.querySelector(".home-schedule-link").addEventListener("click", event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  goToSection("schedule", document.querySelector("#schedule-title"));
});
document.querySelector("#refresh-groups").addEventListener("click", () => {
  loadGroups().then(() => showToast("Список групп обновлён."), (error) => showToast(error.message));
});

document.querySelector("#apply-teacher").addEventListener("click", () => {
  appliedTeacher = teacherSelect.value;
  weekOffset = 0;
  loadToday();
  loadSchedule();
});
document.querySelector("#previous-week").addEventListener("click", () => {
  weekOffset--;
  loadSchedule();
});
document.querySelector("#next-week").addEventListener("click", () => {
  weekOffset++;
  loadSchedule();
});
document.querySelector("#current-week").addEventListener("click", () => {
  weekOffset = 0;
  loadSchedule();
  loadToday();
});

document.querySelector("#logout").addEventListener("click", async () => {
  try {
    await api("/api/session", { method: "DELETE" });
  } catch (error) {
    showToast(error.message);
    return;
  }
  location.reload();
});

try {
  const health = await api("/api/health");
  if (!health.ok) throw new Error("local server unavailable");
  const session = await api("/api/session");
  profile = session.profile;
  if (session.authenticated) showWorkspace();
  else {
    loginView.hidden = false;
    setConnection(false);
  }
} catch {
  loginView.hidden = false;
  setConnection(false);
  connectionLabel.textContent = "Сервер недоступен";
  loginMessage.textContent = "Не удалось связаться с сервером. Обновите страницу через минуту.";
}
