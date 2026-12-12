import {availableSlots, suggestSlot, day, lessonKey, remainingWorks, topicCode} from "./ktp-slots.js";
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

const refreshJournal = document.querySelector("#refresh-journal");
let groupsRequested = false;
let scheduleRequested = false;

function goToSection(id, heading) {
  for (const panel of workspace.children) panel.hidden = panel.id !== id;
  if ((location.hash || "#home") !== "#" + id) {
    if (location.hash === "#journal-panel" && refreshJournal.hidden && id === "gradebook") {
      history.replaceState(null, "", "#gradebook");
    } else {
      history.pushState(null, "", "#" + id);
    }
  }
  if (id === "gradebook" && !groupsRequested) {
    groupsRequested = true;
    void loadGroups().catch(() => { groupsRequested = false; });
  }
  if (id === "schedule" && (!scheduleRequested || !timetable || timetable.expires <= Date.now()) && !teacherSelect.disabled) void loadSchedule();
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
  refreshJournal.hidden = true;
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

async function openSubject(entryId, subject, group = currentGroup, restore = false, pairDate = "", savedId = null, verifiedJournal = null, resumeGrade = null) {
  const subjectId = subject.id ?? subject.scheduleSubjectId;
  if (!entryId || !subjectId) return;
  const groupId = Number(group?.id ?? group?.studentGroupId ?? currentGroup?.id ?? currentGroup?.studentGroupId);
  const version = ++journalVersion;
  currentGroup = group;
  refreshJournal.hidden = false;
  refreshJournal.onclick = () => openSubject(entryId, subject, group, true, pairDate);
  const groupName = group ? displayName(group, "Группа") : "Группа";
  document.querySelector("#selected-group-label").textContent = groupName;
  document.querySelector("#journal-title").textContent = `${displayName(subject)} · ${groupName}`;
  if (!restore && !pairDate) goToSection("journal-panel", document.querySelector("#journal-title"));
  const content = document.querySelector("#journal-content");
  const position = restore ? content.querySelector(".gradebook-table-wrap")?.dataset : null;
  if (!restore) resetJournalControls();
  const topicsOpen = restore && content.querySelector(".ktp-read-panel")?.open;
  const statistics = restore ? content.querySelector(".lesson-statistics") : null;
  const statisticsOptions = statistics ? {
    open: statistics.open,
    groupBy: statistics.querySelector("select").value,
    search: statistics.querySelector("input").value,
  } : undefined;
  if (!restore) content.replaceChildren(create("div", "empty", "Загружаем данные журнала…"));
  try {
    const data = verifiedJournal ?? await api(`/api/gradebook/entries/${encodeURIComponent(entryId)}/subjects/${encodeURIComponent(subjectId)}`);
    if (version !== journalVersion) return;
    content.replaceChildren();
    const editable = subject.editable === true;
    const permissions = journalPanel.querySelector(".read-only-badge");
    permissions.hidden = false;
    permissions.textContent = editable ? "Оценки" : subject.isAttendanceEditable ? "Посещаемость" : "Просмотр";
    const journalTools = create("div", "journal-tools");
    journalTools.append(create("p", "read-only-note", editable ? directTip : subject.isAttendanceEditable ? "Откройте ячейку, чтобы отметить посещаемость." : "Предмет открыт для просмотра."));
    content.append(journalTools);
    const model = data?.gradebook || data?.data?.gradebook || data?.data || data;
    const recorded = recordedLessons(model);
    content.prepend(journalHoursSummary(recorded, subject), lessonStatistics(recorded, statisticsOptions));
    const attendance = subject.isAttendanceEditable === true;
    const ids = editable && model?.workingProgram?.isApproved === true &&
      [groupId, Number(entryId), Number(subjectId)].every((value) => Number.isSafeInteger(value) && value > 0)
      ? {group: groupId, entry: Number(entryId), subject: Number(subjectId)}
      : null;
    const address = {group: groupId, entry: Number(entryId), subject: Number(subjectId)};
    const context = {
      pairDate, drag: null, ids, model, address, editable, tools: journalTools,
      current: () => version === journalVersion && !journalPanel.hidden,
      refresh: (id, journal, resume) => openSubject(entryId, subject, group, true, pairDate, id, journal, resume),
    };
    renderIssueAction(model, ids, context.refresh, pairDate);
    const table = renderGradebookTable(model, editable || attendance ? (student, lesson) => {
      if (version !== journalVersion) return;
      gradeDialog(student, lesson, {
        ...address, editable, attendance,
      }, journal => context.refresh(null, journal), table.quick?.directGrade);
    } : undefined, context, position, savedId);
    activeGradebook = table;
    if (table) {
      content.append(table.wrapper);
      table.layout();
      if (resumeGrade && context.current()) table.quick?.resume(resumeGrade);
    }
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
    if (savedId && table) {
      const issued = table.wrapper.querySelector(".issued-column");
      if (issued) {
        issued.tabIndex = -1;
        issued.focus({preventScroll: true});
        issued.scrollIntoView({block: "nearest"});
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
  resetJournalControls();
  const groupInfo = {...(group || {}), id: groupId};
  subjectList.replaceChildren(create("div", "empty", "Чтобы посмотреть список предметов, выберите группу."));
  currentGroup = groupInfo;
  refreshJournal.hidden = true;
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
  if (text === "нп" || text.includes("unexcused") || text.includes("notvalid") || text.includes("withoutreason")) return "НП";
  if (text.includes("validreason") || text.includes("excused")) return "УП";
  if (text.includes("absent") || text === "нб") return "НБ";
  return String(value ?? "Отсутствие");
}

function absenceClass(value) {
  return absenceLabel(value) === "НП" ? "absence-badge absence-unexcused" : "absence-badge";
}

function canEditCell(student, lesson) {
  const date = day(lesson);
  return lesson.id && student.id &&
    (student.startDate === null || (student.startDate && date >= String(student.startDate).slice(0, 10))) &&
    (!student.endDate || date < String(student.endDate).slice(0, 10)) &&
    (lesson.markSets == null || typeof lesson.markSets === "object") &&
    (lesson.tasks || []).every(t => Number.isSafeInteger(t.id) && t.id > 0);
}

function ungradedTasks(student, lesson) {
  if (!canEditCell(student, lesson)) return [];
  const set = lesson.markSets?.[student.id];
  if (set?.absenceType) return [];
  return (lesson.tasks || []).filter(task => {
    const value = set?.marks?.[task.id]?.value;
    return value == null || value === "";
  });
}

function taskTitle(task) {
  return task?.topic || task?.name || task?.title || "";
}

async function verifiedMark(payload) {
  const result = await api("/api/gradebook/grade?journal=1", {method: "PUT", body: JSON.stringify(payload)});
  if (result.verified !== true) throw Error("Сохранение не подтверждено.");
  return result.journal;
}

const directTip = "Наведите на ячейку и нажмите 2–5 для записи. Клик откроет редактор.";
function editableField(element) {
  return element.isContentEditable || element.matches("input, textarea, select, [role=textbox]");
}

function isGradeKey(event) {
  return /^[2-5]$/.test(event.key) && !event.repeat && !event.isComposing &&
    !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
}

// Direct corrections are limited to one unambiguous numeric mark, never attendance.
function directTask(student, lesson) {
  if (lesson.tasks?.length !== 1 || !canEditCell(student, lesson)) return null;
  const [task] = lesson.tasks;
  const set = lesson.markSets?.[student.id];
  if (set?.absenceType || Object.keys(set?.marks || {}).some(key => key !== String(task.id))) return null;
  const value = set?.marks?.[task.id]?.value;
  return value == null || value === "" || /^[2-5]$/.test(markLabel(value)) ? task : null;
}

function quickEntry({tools, wrapper, table, students, lessons, labels, locate, context}) {
  const toggle = create("button", "secondary-button quick-toggle");
  const caption = create("span", "", "Панель оценок");
  toggle.append(icon("keyboard"), caption);
  toggle.setAttribute("aria-pressed", "false");
  tools.prepend(toggle);
  const bar = create("div", "quick-bar");
  bar.hidden = true;
  const info = create("div", "quick-info");
  info.setAttribute("role", "status");
  const name = create("strong");
  const hint = create("span");
  info.append(name, hint);
  const chooser = create("select");
  chooser.setAttribute("aria-label", "Задание для быстрого ввода");
  const pad = create("div", "quick-pad");
  const grades = new Map([["5", "Five"], ["4", "Four"], ["3", "Three"], ["2", "Two"]]);
  for (const [digit, value] of grades) {
    const key = create("button", gradeClass(value), digit);
    key.setAttribute("aria-label", "Поставить " + digit);
    key.onclick = () => submit(value);
    pad.append(key);
  }
  const skip = create("button", "quiet-button", "Пропустить");
  skip.onclick = () => move(1);
  pad.append(skip);
  bar.append(info, chooser, pad);
  wrapper.insertBefore(bar, table);

  let selected = null;
  let busy = false;
  // Arm hover only on real pointer movement. A redraw under a stationary mouse must
  // never move the cursor back from the next student to the just-saved mark.
  const cells = new WeakMap();
  let pointed = null;
  function forgetPointer() {
    pointed?.button.classList.remove("direct-target");
    pointed = null;
  }
  function bind(button, student, lesson) {
    cells.set(button, {student, lesson});
    button.onpointermove = event => {
      if (event.pointerType !== "mouse" || event.buttons || !bar.hidden || busy ||
          event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (pointed?.button === button) return;
      if (editableField(document.activeElement)) return;
      if (selected) clear();
      const focused = document.activeElement;
      if (table.contains(focused) && focused !== button) focused.blur();
      pointed = {button, x: event.clientX, y: event.clientY};
      button.classList.add("direct-target");
    };
    button.onpointerleave = () => {
      if (pointed?.button === button) forgetPointer();
    };
  }

  function directKey(event) {
    if (!bar.hidden || busy || !context.current() || journalPanel.inert || document.hidden ||
        document.querySelector("dialog[open]") || event.defaultPrevented) return;
    if (event.key === "Escape" || event.key === "Tab") {
      clear();
      if (event.key === "Escape" && cells.has(event.target)) event.target.blur();
      return;
    }
    if (!isGradeKey(event) || editableField(event.target)) return;
    const hovered = pointed?.button;
    if (hovered && !hovered.contains(document.elementFromPoint(pointed.x, pointed.y))) {
      forgetPointer();
      return;
    }
    const button = hovered || event.target;
    const cell = cells.get(button);
    if (!cell || !table.contains(button)) return;
    if (!hovered) {
      const rect = button.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) return;
    }
    event.preventDefault();
    const {student, lesson} = cell;
    if (!directTask(student, lesson)) {
      button.click();
      return;
    }
    directGrade(student, lesson, event.key);
  }

  function directGrade(student, lesson, digit) {
    const task = directTask(student, lesson);
    if (!task || busy || !context.current()) return;
    const current = lesson.markSets?.[student.id]?.marks?.[task.id]?.value;
    if (gradeClass(current) === gradeClass(grades.get(digit))) {
      showToast("Уже стоит " + digit + " · " + displayName(student));
      return;
    }
    clear();
    selected = {student, lesson, task};
    highlight();
    submit(grades.get(digit));
  }

  function clear(message = "Выберите пустую ячейку с заданием") {
    forgetPointer();
    selected = null;
    table.querySelector(".quick-selected")?.classList.remove("quick-selected");
    chooser.hidden = pad.hidden = true;
    name.textContent = message;
    hint.textContent = "2–5 сразу сохраняют оценку в РИСОбраз. Esc завершает ввод.";
  }
  function enable(active) {
    toggle.setAttribute("aria-pressed", String(active));
    caption.textContent = active ? "Завершить ввод" : "Панель оценок";
    tools.querySelector(".read-only-note").textContent = active
      ? "Стрелки вверх и вниз пропускают ячейку. Esc завершает ввод."
      : directTip;
    bar.hidden = !active;
    clear();
  }
  toggle.onclick = () => enable(bar.hidden);
  toggle.onkeydown = event => {
    if (event.key === "Escape" && !bar.hidden) enable(false);
  };

  function highlight() {
    if (!selected) return;
    const button = locate(selected.student, selected.lesson);
    button.classList.add("quick-selected");
    button.focus({preventScroll: true});
    button.scrollIntoView({block: "nearest"});
  }
  function select(student, lesson, task) {
    clear();
    selected = {student, lesson, task};
    name.textContent = displayName(student) + " · " + labels[lessons.indexOf(lesson)];
    if (!task) {
      hint.textContent = "На занятии несколько заданий. Выберите нужное.";
      chooser.replaceChildren(new Option("Выберите задание", ""));
      for (const item of ungradedTasks(student, lesson)) {
        chooser.append(new Option(taskTitle(item) || "Задание №" + item.id, String(item.id)));
      }
      chooser.hidden = false;
      highlight();
      chooser.focus();
      return;
    }
    const title = taskTitle(task);
    const assignment = normalizeName(title) === "не предусмотрено" ? "Оценка за занятие" : title;
    hint.textContent = (assignment || "Задание №" + task.id) + " · 2–5 сразу сохраняют оценку";
    pad.hidden = false;
    highlight();
  }
  chooser.onchange = () => {
    if (!selected) return;
    const {student, lesson} = selected;
    const task = ungradedTasks(student, lesson).find(t => String(t.id) === chooser.value);
    if (task) select(student, lesson, task);
  };

  function move(step) {
    if (!selected?.task || busy) return;
    const {student, lesson, task} = selected;
    for (let i = students.indexOf(student) + step; i >= 0 && i < students.length; i += step) {
      if (ungradedTasks(students[i], lesson).includes(task)) {
        select(students[i], lesson, task);
        return;
      }
    }
    if (step < 0) return;
    clear("До конца списка больше нет пустых ячеек для этого задания.");
    toggle.focus({preventScroll: true});
  }

  async function submit(value) {
    if (busy || !selected?.task || !context.current()) return;
    const direct = bar.hidden;
    const {student, lesson, task} = selected;
    busy = true;
    hint.textContent = "Сохраняем " + markLabel(value) + " и сверяем с РИСОбразом…";
    if (direct) {
      table.querySelector(".quick-selected")?.setAttribute("aria-busy", "true");
      showToast(hint.textContent);
    }
    journalPanel.inert = true;
    try {
      const journal = await verifiedMark({
        ...context.address, kind: "grade", lesson: lesson.id, date: day(lesson),
        student: student.id, task: task.id, title: taskTitle(task), value,
        expected: lesson.markSets?.[student.id] ?? null,
      });
      if (!context.current()) return;
      journalPanel.inert = false;
      await context.refresh(null, journal, {
        student: student.id, lesson: lesson.id, date: day(lesson), task: task.id, title: taskTitle(task), value, direct,
      });
    } catch (error) {
      if (!context.current()) return;
      bar.hidden = false;
      clear("Проверьте запись у студента " + displayName(student) + " за " + labels[lessons.indexOf(lesson)]);
      hint.textContent = error.message + " Обновите журнал перед повтором.";
      const reload = create("button", "secondary-button", "Перечитать журнал");
      reload.onclick = () => refreshJournal.click();
      bar.append(reload);
      bar.classList.add("quick-error");
      toggle.disabled = true;
      wrapper.querySelector(".journal-pages").inert = true;
      table.inert = true;
      journalPanel.inert = false;
      reload.focus();
    } finally {
      journalPanel.inert = false;
      busy = false;
    }
  }

  wrapper.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    if (bar.hidden && !selected) return;
    if (!bar.hidden && event.key === "Escape" && !toggle.disabled) {
      enable(false);
      toggle.focus();
      return;
    }
    if (!selected?.task || !event.target.closest(".quick-selected, .quick-pad")) return;
    if (!bar.hidden && grades.has(event.key)) {
      event.preventDefault();
      if (!event.repeat) submit(grades.get(event.key));
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    }
  });

  function resume(saved) {
    enable(!saved.direct);
    const student = students.find(s => s.id === saved.student);
    const lesson = lessons.find(l => l.id === saved.lesson && day(l) === saved.date);
    const task = lesson?.tasks?.find(t => t.id === saved.task && taskTitle(t) === saved.title);
    if (!student || !task || lesson.markSets?.[student.id]?.marks?.[task.id]?.value !== saved.value) {
      bar.hidden = false;
      clear("Проверьте обновлённый журнал перед продолжением.");
      return;
    }
    selected = {student, lesson, task};
    move(1);
    showToast(displayName(student) + " · оценка " + markLabel(saved.value) + " сохранена");
  }

  return {
    clear, highlight, resume, bind, directKey, directGrade, forgetPointer,
    pick(student, lesson) {
      if (bar.hidden) { clear(); return false; }
      const tasks = ungradedTasks(student, lesson);
      if (!tasks.length) {
        clear();
        return false;
      }
      select(student, lesson, lesson.tasks.length === 1 ? tasks[0] : null);
      return true;
    },
  };
}

function gradeDialog(student, lesson, ids, refresh, directGrade) {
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
  function updateRatingColor() {
    rating.className = !rating.value ? "" :
      chooser.value === "attendance" ? absenceClass(rating.value) : gradeClass(rating.value);
  }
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
    updateRatingColor();
    rating.setAttribute("aria-label", att ? "Посещаемость" : "Новая оценка");
    status.textContent = "Сейчас в журнале: " + (markLabel(current()) || "нет оценки");
    if (att) status.textContent = "Сейчас в журнале: " + (set?.absenceType ? absenceLabel(set.absenceType) : "был");
    if (!chooser.options.length) status.textContent = "На занятии ещё нет задания для оценки.";
    save.disabled = true;
  }
  chooser.onchange = choose;
  rating.onchange = reason.oninput = () => {
    updateRatingColor();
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
      const journal = await verifiedMark({
        ...ids, student:student.id, lesson:lesson.id, task:task?.id,
        title:taskTitle(task), date, value:rating.value || null, expected:set,
        kind:chooser.value === "attendance" ? "attendance" : "grade", reason:reason.value,
      });
      dialog.close();
      showToast("Запись подтверждена журналом.");
      await refresh(journal);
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
          const result=await api("/api/gradebook/task?journal=1",{method:"POST",body:JSON.stringify({...ids,lesson:lesson.id,date:lesson.date,topic:name.value.trim()})});
          if(!result.verified)throw Error("Проверьте список заданий.");
          dialog.close(); await refresh(result.journal); showToast("Задание создано. Выберите ячейку для оценки.");
        } catch(e){status.textContent=e.message;cancel.disabled=false;cancel.textContent="Перечитать журнал";cancel.onclick=()=>{dialog.close();refresh();};}
        finally{busy=false;}
      };
      dialog.append(create("h3", "", "Задание для всей группы"),
        create("p", "dialog-subtitle", "Введите название и создайте задание. Затем откройте ячейку студента для оценки."), name, add);
    }
    const a = create("a","","Открыть журнал группы и добавить задание");
    a.href = "https://prof.obramur.ru/journal/#/gradebook/" + ids.group;
    a.target = "_blank"; a.rel = "noopener noreferrer";
    dialog.append(create("p","","Для оценки нужно задание. Посещаемость можно отметить отдельно."),a);
  }
  if (directGrade && directTask(student, lesson)) {
    const shortcut = create("p", "grade-shortcut", "Нажмите 2–5, чтобы сразу сохранить оценку.");
    shortcut.tabIndex = -1;
    shortcut.autofocus = true;
    shortcut.onkeydown = event => {
      if (busy || !isGradeKey(event)) return;
      event.preventDefault();
      dialog.close();
      directGrade(student, lesson, event.key);
    };
    shortcut.onblur = () => {
      // Keep the dialog still while the pointer is pressing a form control.
      shortcut.textContent = "Проверьте запись перед сохранением.";
      shortcut.onkeydown = null;
      shortcut.removeAttribute("tabindex");
    };
    dialog.querySelector("h2").after(shortcut);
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

// The journal stays in memory. Change the visible slice without reading or writing the portal.
let activeGradebook;
window.addEventListener("resize", () => activeGradebook?.layout());
window.addEventListener("blur", () => activeGradebook?.quick?.forgetPointer());
document.addEventListener("pointerdown", () => activeGradebook?.quick?.forgetPointer(), true);
document.addEventListener("keydown", event => activeGradebook?.quick?.directKey(event));

function journalPager(name, label, previous, next, onPage) {
  const group = create("div", "journal-pager " + name);
  const select = create("select");
  select.setAttribute("aria-label", label);
  const arrow = (direction, title, step) => {
    const button = create("button", "icon-button");
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.append(icon(direction));
    button.onclick = () => onPage(select.selectedIndex + step);
    return button;
  };
  const back = arrow("left", previous, -1);
  const forward = arrow("right", next, 1);
  select.onchange = () => onPage(select.selectedIndex);
  group.append(back, select, forward);
  return {
    group,
    update(count, size, index, rangeLabel) {
      group.hidden = count <= size;
      if (group.hidden) return;
      const options = [];
      for (let first = 0; first < count; first += size) {
        const last = Math.min(first + size, count) - 1;
        options.push(new Option(rangeLabel(first, last), String(first)));
      }
      select.replaceChildren(...options);
      select.selectedIndex = Math.floor(index / size);
      back.disabled = select.selectedIndex === 0;
      forward.disabled = select.selectedIndex === options.length - 1;
    },
  };
}

function renderGradebookTable(model, edit, context, position, savedId) {
  const students = Array.isArray(model?.students) ? model.students : [];
  const lessons = Array.isArray(model?.lessons) ? [...model.lessons] : [];
  if (!students.length || !lessons.length) return null;
  lessons.sort((left, right) => {
    const byDate = day(left).localeCompare(day(right));
    if (byDate) return byDate;
    return Number(left.scheduleLessonId || left.id || 0) - Number(right.scheduleLessonId || right.id || 0);
  });

  // Availability and duplicate dates depend on the entire journal, including hidden pages.
  const availableKeys = new Set(availableSlots(lessons, null).map(slot => slot.key));
  const dates = lessons.map(day);
  const format = new Intl.DateTimeFormat("ru-RU", {day: "2-digit", month: "2-digit"});
  let ordinal = 0;
  const labels = dates.map((value, i) => {
    const date = new Date(value + "T12:00:00");
    if (!Number.isFinite(date.valueOf())) return "Дата";
    ordinal = dates[i - 1] === value ? ordinal + 1 : 1;
    const suffix = ordinal > 1 || dates[i + 1] === value ? " №" + ordinal : "";
    return format.format(date) + suffix;
  });

  let row = Math.max(0, students.findIndex(s => s.id != null && String(s.id) === position?.student));
  let column = savedId ? lessons.findIndex(l => String(l.id) === String(savedId)) : -1;
  if (column < 0 && position) column = lessons.findIndex(l => lessonKey(l) === position.lesson);
  if (column < 0) {
    const target = context.pairDate || toIsoDate(new Date());
    column = dates.findIndex(date => date >= target);
    if (column < 0) column = dates.length - 1;
  }
  const wrapper = create("div", "gradebook-table-wrap");
  const controls = create("div", "journal-pages");
  const table = create("table", "gradebook-table");
  table.setAttribute("aria-label", "Успеваемость");
  let rows = 0, columns = 0;
  const datePager = journalPager("date-pages", "Даты занятий", "Предыдущие занятия", "Следующие занятия", page => {
    quick?.clear();
    column = page * columns;
    draw();
  });
  const studentPager = journalPager("student-pages", "Студенты", "Предыдущие студенты", "Следующие студенты", page => {
    quick?.clear();
    row = page * rows;
    draw();
  });
  controls.append(datePager.group, studentPager.group);
  wrapper.append(controls, table);
  const quick = context.editable ? quickEntry({
    tools: context.tools, wrapper, table, students, lessons, labels, context,
    locate(student, lesson) {
      const next = students.indexOf(student);
      const target = lessons.indexOf(lesson);
      const pageChanged = Math.floor(next / rows) !== Math.floor(row / rows) ||
        Math.floor(target / columns) !== Math.floor(column / columns);
      row = next;
      column = target;
      if (pageChanged) draw();
      wrapper.dataset.student = student.id;
      wrapper.dataset.lesson = lessonKey(lesson);
      return table.tBodies[0].rows[row % rows].cells[1 + column % columns].querySelector(".edit-mark");
    },
  }) : null;

  function draw() {
    const first = Math.floor(column / columns) * columns;
    const start = Math.floor(row / rows) * rows;
    wrapper.dataset.student = students[row].id ?? "";
    wrapper.dataset.lesson = lessonKey(lessons[column]);
    datePager.update(lessons.length, columns, column, (a, b) =>
      a === b ? labels[a] : labels[a] + " – " + labels[b]);
    studentPager.update(students.length, rows, row, (a, b) =>
      "Студенты " + (a + 1) + (a === b ? "" : "–" + (b + 1)) + " из " + students.length);
    controls.hidden = datePager.group.hidden && studentPager.group.hidden;
    const visibleLessons = lessons.slice(first, first + columns);
    const visibleStudents = students.slice(start, start + rows);
    table.replaceChildren();
    fillGradebook(table, visibleStudents, visibleLessons, labels.slice(first, first + columns),
      availableKeys, context, edit && ((student, lesson) => {
        row = start + visibleStudents.indexOf(student);
        column = first + visibleLessons.indexOf(lesson);
        wrapper.dataset.student = student.id ?? "";
        wrapper.dataset.lesson = lessonKey(lesson);
        if (!quick?.pick(student, lesson)) edit(student, lesson);
      }), quick?.bind);
    if (savedId) {
      const issued = Array.from(table.querySelectorAll(".lesson-column")).find(th => th.dataset.lessonId === String(savedId));
      issued?.classList.add("issued-column");
    }
  }

  function layout() {
    if (!wrapper.isConnected || !wrapper.clientWidth) return;
    const styles = getComputedStyle(wrapper);
    const fixedWidth = parseFloat(styles.getPropertyValue("--student-width")) + parseFloat(styles.getPropertyValue("--average-width"));
    const nextColumns = Math.max(1, Math.floor((wrapper.clientWidth - fixedWidth) / 76));
    const mobile = window.matchMedia("(max-width: 759px)").matches;
    const nextRows = mobile
      ? Math.max(4, Math.floor((window.innerHeight - 420) / 72))
      : Math.max(4, Math.floor((window.innerHeight - 408) / 52));
    if (rows === nextRows && columns === nextColumns) return;
    rows = nextRows;
    columns = nextColumns;
    draw();
    quick?.highlight();
  }
  return {wrapper, layout, quick};
}

function fillGradebook(table, students, lessons, labels, availableKeys, context, edit, bind) {
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const studentHeader = create("th", "student-column", "Студент");
  studentHeader.scope = "col";
  headerRow.append(studentHeader);
  const today = toIsoDate(new Date());
  for (const [index, lesson] of lessons.entries()) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.className = "lesson-column";
    cell.append(create("span", "lesson-date", labels[index]));
    if (context.pairDate && day(lesson) === context.pairDate) cell.classList.add("pair-column");

    const taskNames = Array.isArray(lesson.tasks) ? lesson.tasks.map((task) => task.topic || task.name || task.title).filter(Boolean) : [];
    const title = taskNames.join(" · ") || lesson.topic || lesson.name || "";
    if (title) cell.title = String(title);
    cell.dataset.lessonId = lesson.id || "";
    if (context.ids && availableKeys.has(lessonKey(lesson))) {
      const plus=create("button","ktp-plus");
      plus.append(icon("plus"));
      const missing = day(lesson) < today && !lesson.topic &&
        !Object.values(lesson.plannedLessons || {}).some(hours => hours > 0);
      plus.classList.toggle("missing-topic", missing);
      plus.title = (missing ? "Тема КТП не указана. " : "") + "Выдать занятие на " + day(lesson);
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
        const absence = create("span", "mark-badge " + absenceClass(set.absenceType), absenceLabel(set.absenceType));
        if (set.absenceReason) absence.title = String(set.absenceReason);
        cell.append(absence);
      }
      for (const mark of markValues) {
        const badge = create("span", `mark-badge ${gradeClass(mark.value)}`, markLabel(mark.value));
        cell.append(badge);
      }
      if (!cell.childNodes.length) cell.append(create("span", "mark-empty", "—"));
      const date = String(lesson.date).slice(0,10);
      if (edit && canEditCell(student, lesson)) {
        const button = create("button", "edit-mark");
        button.setAttribute("aria-label", `Изменить оценку: ${displayName(student)}, ${date}`);
        const values = Array.from(cell.querySelectorAll(".mark-badge"), badge => badge.textContent);
        button.setAttribute("aria-description", values.join(", ") || "Нет отметок");
        button.append(...Array.from(cell.childNodes), icon("edit"));
        bind?.(button, student, lesson);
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
}

function planKey(ids, activity) {
  return ["ris-ktp", profile.key, ids.group, ids.entry, ids.subject, activity].join("/");
}

function readPlan(key) {
  try {
    const plan = JSON.parse(localStorage.getItem(key));
    return typeof plan?.key === "string" && /^\d{4}-\d{2}-\d{2}$/.test(plan.date) ? plan : null;
  } catch { return null; }
}

function planDialog(key, name, slots, changed) {
  const dialog = create("dialog", "grade-dialog");
  dialog.setAttribute("aria-label", "Планирование темы");
  const dates = create("select");
  dates.setAttribute("aria-label", "Планируемая пара");
  dates.append(new Option(slots.length ? "Выберите свободную пару" : "Свободных пар нет", ""));
  const draft = readPlan(key);
  for (const slot of slots) {
    const date = day(slot.l);
    const label = date.split("-").reverse().join(".") + " · " + formatHours(slot.free) + " ч · №" +
      (slot.l.scheduleLessonId || slot.l.id || "1");
    dates.append(new Option(label, slot.key, false, draft?.key === slot.key && draft.date === date));
  }
  const save = create("button", "primary-button", "Сохранить план");
  save.disabled = !dates.value;
  dates.onchange = () => { save.disabled = !dates.value; };
  const cancel = create("button", "secondary-button", "Отмена");
  cancel.onclick = () => dialog.close();
  const status = create("p", "dialog-hint", "План виден в этом браузере. Для записи в РИСОбраз нажмите «Выдать» и подтвердите выдачу.");
  function storePlan(slot) {
    try {
      if (slot) localStorage.setItem(key, JSON.stringify({key:slot.key, date:day(slot.l)}));
      else localStorage.removeItem(key);
    } catch {
      status.textContent = "Браузер блокирует сохранение плана.";
      return;
    }
    changed();
    dialog.close();
  }
  save.onclick = () => {
    const slot = slots.find(item => item.key === dates.value);
    if (slot) storePlan(slot);
  };
  dialog.append(create("h2", "", "Запланировать выдачу"), create("p", "", name), dates, status);
  if (draft) {
    const remove = create("button", "quiet-button", "Убрать из плана");
    remove.onclick = () => storePlan(null);
    dialog.append(remove);
  }
  const actions = create("div", "dialog-actions");
  actions.append(cancel, save);
  dialog.append(actions);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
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
  const issued = issuedHours(model);
  const dates = new Map();
  for (const lesson of model.lessons || []) {
    for (const [id, hours] of Object.entries(lesson.plannedLessons || {})) {
      if (hours > 0) dates.set(id, [...(dates.get(id) || []), String(lesson.date).slice(0,10).split("-").reverse().join(".")]);

    }
  }
  const list = create("div", "ktp-list");
  const controls = create("div", "ktp-controls");
  const search = create("input");
  search.type = "search";
  search.placeholder = "Номер темы или название работы";
  search.setAttribute("aria-label", "Поиск по темам КТП");
  const filter = create("select");
  filter.setAttribute("aria-label", "Статус работы");
  const states = [["all","Все работы"], ["new","Не выдано"], ["planned","Запланировано"], ["partial","Частично выдано"], ["issued","Выдано"]];
  const nothing = create("p", "empty", "По этим условиям работ нет.");
  controls.append(search, filter);
  section.append(controls);
  function filterRows() {
    const query = normalizeName(search.value);
    for (const card of list.children) {
      const heading = normalizeName(card.querySelector(".ktp-topic-heading").textContent);
      const rows = card.querySelectorAll("li");
      for (const row of rows) {
        const matches = heading.includes(query) || normalizeName(row.querySelector(".ktp-activity-name").textContent).includes(query);
        row.hidden = !matches || (filter.value !== "all" && !row.dataset.states.split(" ").includes(filter.value));
      }
      card.hidden = rows.length ? !card.querySelector("li:not([hidden])") : filter.value !== "all" || !heading.includes(query);
    }
    nothing.hidden = !!list.querySelector("article:not([hidden])");
  }
  function updateCounts() {
    const selected = filter.value || "all";
    filter.replaceChildren();
    for (const [key,label] of states) {
      const count = key === "all" ? allActivities.length : list.querySelectorAll('li[data-states~="' + key + '"]').length;
      filter.append(new Option(label + " · " + count, key));
    }
    filter.value = selected;
    filterRows();
  }
  search.oninput = filter.onchange = filterRows;
  const slots = availableSlots(model.lessons || [], null);
  topics.forEach((topic, index) => {
    const code = topicCode(topic, index);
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
        const status = done ? "Выдано" : actual > 0 ? "Частично выдано" : "Не выдано";
        const meta = [status, `${formatHours(actual)} из ${activity.duration ?? "?"} ч`].filter(Boolean).join(" · ");
        info.append(create("span", "ktp-activity-meta " + (done ? "issued" : actual > 0 ? "partial" : ""), meta));
        const when = dates.get(String(activity.id));
        if (when) info.append(create("small","ktp-dates",[...new Set(when)].join(" · ")));
        row.dataset.states = done ? "issued" : actual ? "partial" : "new";
        const action = create("div", "ktp-activity-action");
        if (ids && !done && program.isApproved === true && activity.id) {
          const assign = create("button","secondary-button ktp-assign","Выдать");
          assign.type = "button";
          let plannedSlot;
          if (profile?.key) {
            const key = planKey(ids, activity.id);
            const plan = create("button", "secondary-button", "Запланировать");
            const note = create("span", "ktp-plan");
            info.append(note);
            const eligible = slots.filter(slot => !(slot.l.plannedLessons?.[activity.id] > 0));
            function showPlan() {
              const draft = readPlan(key);
              plannedSlot = eligible.find(slot => slot.key === draft?.key && day(slot.l) === draft.date);
              row.dataset.states = (actual ? "partial" : "new") + (draft ? " planned" : "");
              note.hidden = !draft;
              note.textContent = draft ? "Запланировано на " + draft.date.split("-").reverse().join(".") +
                (plannedSlot ? "" : " · выберите другую пару") : "";
              plan.textContent = draft ? "Изменить план" : "Запланировать";
              assign.disabled = Boolean(draft && !plannedSlot);
            }
            showPlan();
            plan.onclick = () => planDialog(key, activityName, eligible, () => {
              showPlan();
              updateCounts();
            });
            action.append(plan);
          }
          assign.onclick = () => issueLessonDialog(model, ids, refresh, context.pairDate, activity.id, plannedSlot?.key);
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
  section.append(list, nothing);
  updateCounts();
  return section;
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

function resetJournalControls() {
  activeGradebook = null;
  journalPanel.querySelector(".journal-issue")?.remove();
  journalPanel.querySelector(".read-only-badge").hidden = true;
}

function renderIssueAction(model, ids, refresh, pairDate) {
  const actions = journalPanel.querySelector(".journal-heading-actions");
  actions.querySelector(".journal-issue")?.remove();
  if (!ids) return;
  const issue = create("button", "primary-button journal-issue", "Выдать тему КТП");
  issue.type = "button";
  issue.onclick = () => issueLessonDialog(model, ids, refresh, pairDate);
  actions.append(issue);
}

function issueLessonDialog(model, ids, refresh, pairDate = "", preferredWork = null, preferredLessonKey = "") {
  if (!ids) return;
  const dialog = create("dialog", "grade-dialog issue-dialog");
  dialog.setAttribute("aria-label", "Выдать тему КТП");
  const topics = Array.isArray(model?.workingProgram?.topics) ? model.workingProgram.topics : [];
  const issued = issuedHours(model);
  const remaining = remainingWorks(topics, issued);
  for (const item of remaining) item.searchText = normalizeName([item.code, item.heading, item.name].join(" "));
  const lessons = Array.isArray(model?.lessons) ? model.lessons : [];
  const slots = availableSlots(lessons, null);
  const fits = (slot, key) => slot && !(slot.l.plannedLessons?.[key] > 0);
  const dates = create("select");
  dates.id = "issue-lesson-date";
  dates.setAttribute("aria-label", "Дата занятия");
  const perDay = new Map();
  for (const slot of slots) perDay.set(day(slot.l), (perDay.get(day(slot.l)) || 0) + 1);
  for (const slot of slots) {
    const date = day(slot.l);
    const number = perDay.get(date) > 1 ? " · №" + (slot.l.scheduleLessonId || slot.l.id || "") : "";
    dates.append(new Option(
      date.split("-").reverse().join(".") + number + " · свободно " + formatHours(slot.free) + " ч",
      slot.key
    ));
  }
  if (!slots.length) dates.append(new Option("Нет свободных пар", ""));
  dates.disabled = !slots.length;

  const work = create("button", "work-choice");
  work.type = "button";
  work.setAttribute("aria-label", "Работа по КТП");
  const search = create("input");
  search.type = "search";
  search.placeholder = "Номер темы или название работы";
  search.setAttribute("aria-label", "Найти работу");
  const results = create("div", "work-results");
  const back = create("button", "secondary-button", "Назад к занятию");
  const body = create("div", "issue-body");
  const picker = create("div", "work-picker");
  const footer = create("div", "issue-footer");
  picker.hidden = true;
  picker.append(create("h2", "", "Выберите работу по КТП"), search, results, back);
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
  let selected;
  const currentSlot = () => slots.find(slot => slot.key === dates.value);

  function describe(item, button) {
    button.replaceChildren(
      create("span", "work-heading", item.heading),
      create("strong", "work-name", item.name),
      create("span", "work-balance", (item.used ? "Частично выдано · осталось " : "Не выдано · ") + formatHours(item.remaining) + " ч")
    );
  }

  function displayChoice() {
    work.disabled = !works.length;
    if (selected) {
      describe(selected, work);
      work.append(create("span", "work-change", "Изменить работу"));
    } else {
      work.textContent = !currentSlot() ? "Сначала выберите дату" : works.length ? "Выбрать работу по КТП" : "Нет доступных работ";
    }
  }

  function rebuildWorks(key) {
    const slot = currentSlot();
    works = remaining.filter(item => fits(slot, item.key));
    selected = works.find(item => item.key === String(key));
    if (!key && works.length === 1) selected = works[0];
    displayChoice();
  }

  function closePicker() {
    picker.hidden = true;
    body.hidden = footer.hidden = false;
    work.focus();
  }

  function listWorks() {
    const query = normalizeName(search.value);
    const items = works.filter(item => item.searchText.includes(query));
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const option = create("button", "work-choice");
      option.type = "button";
      describe(item, option);
      if (item === selected) {
        option.setAttribute("aria-current", "true");
        option.append(create("span", "work-change", "Выбрано"));
      }
      option.onclick = () => {
        selected = item;
        displayChoice();
        syncHours();
        validate();
        closePicker();
      };
      fragment.append(option);
    }
    if (!items.length) fragment.append(create("p", "empty", "Работы не найдены. Измените запрос."));
    results.replaceChildren(fragment);
    results.scrollTop = 0;
  }
  search.oninput = listWorks;
  back.onclick = closePicker;
  work.onclick = () => {
    body.hidden = footer.hidden = true;
    picker.hidden = false;
    search.value = "";
    listWorks();
    search.focus();
  };

  function maxHours() {
    const slot = currentSlot(), item = selected;
    return slot && item ? Math.max(0, Math.floor(Math.min(slot.free, item.remaining))) : 0;
  }

  function syncHours() {
    const max = maxHours();
    hours.max = String(max);
    hours.disabled = !max;
    hours.value = max ? String(max) : "";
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
    const slot = currentSlot(), item = selected, max = maxHours();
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
    status.textContent = why || (slot.l.id ? "В РИСОбраз будет выдана тема" : "В РИСОбраз будет создано занятие и выдана тема") +
      " на " + day(slot.l).split("-").reverse().join(".") + " · " + formatHours(hours.valueAsNumber) + " ч.";
    if (why && !item && works.length) status.classList.remove("error");
  }

  const field = (caption, control) => {
    const label = create("label", "dialog-field");
    label.append(create("span", "dialog-field-caption", caption), control);
    return label;
  };

  dates.onchange = () => {
    syncDeadline();
    rebuildWorks(selected?.key);
    syncHours();
    validate();
  };
  hours.oninput = deadline.oninput = validate;
  cancel.onclick = () => dialog.close();

  let busy = false;
  dialog.oncancel = event => {
    if (busy || !picker.hidden) event.preventDefault();
    if (!picker.hidden) closePicker();
  };
  dialog.onclose = () => dialog.remove();
  save.onclick = async () => {
    const slot = currentSlot(), item = selected;
    if (busy || save.disabled || !slot || !item) return;
    busy = true;
    dates.disabled = work.disabled = hours.disabled = deadline.disabled = save.disabled = cancel.disabled = true;
    status.classList.remove("error");
    status.textContent = "Выдаём и сверяем с журналом…";
    try {
      const activity = item.activity;
      const result = await api("/api/gradebook/topic?journal=1", {method: "PUT", body: JSON.stringify({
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
      if (profile?.key) {
        const key = planKey(ids, activity.id);
        const plan = readPlan(key);
        if (plan && (plan.key === slot.key || item.remaining <= hours.valueAsNumber)) {
          try { localStorage.removeItem(key); } catch {}
        }
      }
      showToast("Выдача подтверждена в РИСОбраз.");
      await refresh(result.lessonId, result.journal);
    } catch (error) {
      status.textContent = error.message;
      status.classList.add("error");
      cancel.disabled = false;
      cancel.textContent = "Перечитать журнал";
      cancel.onclick = () => { dialog.close(); refresh(); };
    } finally {
      busy = false;
    }
  };

  const eligible = preferredWork ? slots.filter(slot => fits(slot, preferredWork)) : slots;
  const matchingDay = eligible.filter(slot => day(slot.l) === pairDate);
  const suggested = matchingDay.length === 1 ? matchingDay[0] : suggestSlot(eligible, lessons, pairDate);
  const initial = preferredLessonKey ? slots.find(slot => slot.key === preferredLessonKey)
    : suggested || (eligible.length === 1 ? eligible[0] : null);
  if (!initial && slots.length) dates.prepend(new Option("Выберите дату и пару", ""));
  dates.value = initial?.key || "";
  rebuildWorks(preferredWork);
  syncDeadline();
  syncHours();
  validate();

  const actions = create("div", "dialog-actions");
  actions.append(cancel, save);
  const fields = create("div", "issue-fields");
  fields.append(field("Часы", hours), field("Срок сдачи задания", deadline));
  body.append(
    create("h2", "", "Выдать тему КТП"),
    create("p", "dialog-subtitle", document.querySelector("#journal-title").textContent),
    field("Дата занятия", dates),
    create("span", "dialog-field-caption", "Работа по КТП"), work, fields
  );
  footer.append(status, actions);
  dialog.append(body, footer, picker);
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
    const dateLabel = create("time", "day-date", date.split("-").reverse().join("."));
    dateLabel.dateTime = date;
    heading.append(weekday, dateLabel);
    if (date === today) heading.append(create("span", "day-today", "Сегодня"));
    card.append(heading, renderScheduleLessons(byDate.get(date), date));
    week.append(card);
  }
  scheduleContent.append(grid);
}

function clockMinute(value) {
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(String(value ?? ""));
  if (!match || Number(match[1]) > 23) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function updateLessonClock(card, today, minute) {
  const {date, start, end} = card.dataset;
  const active = date === today && minute >= Number(start) && minute < Number(end);
  card.classList.toggle("current-lesson", active);
  const label = card.querySelector(".lesson-live");
  label.hidden = !active;
  if (active) {
    card.setAttribute("aria-current", "time");
    label.textContent = "Идёт пара · ещё " + (Number(end) - minute) + "\u00a0мин";
  } else {
    card.removeAttribute("aria-current");
  }
}

// One clock for both views. The portal gives local wall times, like the timetable dates.
let clockTimer;
function syncLessonClocks() {
  clearTimeout(clockTimer);
  if (document.hidden) return;
  const now = new Date();
  const today = toIsoDate(now);
  const minute = now.getHours() * 60 + now.getMinutes();
  for (const card of workspace.querySelectorAll(".lesson-card[data-start]")) {
    updateLessonClock(card, today, minute);
  }
  for (const card of scheduleContent.querySelectorAll(".day-card")) {
    const current = card.querySelector("time").dateTime === today;
    if (card.classList.contains("today") === current) continue;
    card.classList.toggle("today", current);
    if (current) card.querySelector(".day-heading").append(create("span", "day-today", "Сегодня"));
    else card.querySelector(".day-today")?.remove();
  }
  if (!workspace.hidden && !document.querySelector("#home").hidden && appliedTeacher &&
      todayContent.dataset.day !== today) void loadToday();
  clockTimer = setTimeout(syncLessonClocks, 60000 - (now.getTime() % 60000));
}

function renderScheduleLessons(entry, date, detailed = false) {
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
  const now = new Date();
  const today = toIsoDate(now);
  for (const { event, lesson } of lessonRows) {
    const group = lesson.studentGroup || lesson.group;
    const subject = lesson.scheduleSubject || lesson.subject;
    const groupId = group?.id || lesson.studentGroupId;
    const subjectId = subject?.id || lesson.scheduleSubjectId;
    const button = create("button", "lesson-card");
    button.type = "button";
    button.disabled = !(groupId && subjectId);
    const times = [event.startTime, event.endTime].filter(Boolean).map((value) => String(value).slice(0, 5)).join("–");
    const clock = create("span", "lesson-clock");
    clock.append(create("span", "lesson-time", times || (event.ring ? "Пара " + event.ring : "Занятие")));
    button.append(clock);
    const start = clockMinute(event.startTime);
    const end = clockMinute(event.endTime);
    if (start !== null && end !== null && start < end) {
      Object.assign(button.dataset, {date, start, end});
      clock.append(create("span", "lesson-live"));
      updateLessonClock(button, today, now.getHours() * 60 + now.getMinutes());
    }
    button.append(create("span", "lesson-name", displayName(subject, "Предмет не указан")));
    const groupLabel = group?.name || group?.code || "Группа не указана";
    const room = roomName(lesson.classroom || lesson.room);
    const details = [groupLabel, room];
    if (detailed) {
      if (group?.name || group?.code) details[0] = "Группа " + groupLabel;
      if (room && !/^ауд/i.test(room)) details[1] = "Ауд. " + room;
      if (lesson.subgroup?.name) details.push(lesson.subgroup.name);
      if (lesson.lessonType?.name) details.push(lesson.lessonType.name);
    }
    const meta = create("span", "lesson-meta");
    if (detailed) {
      for (const [index, detail] of details.entries()) {
        if (!detail) continue;
        const part = create("span", "lesson-detail");
        if (index < 2) part.append(icon(index === 0 ? "group" : "pin"));
        part.append(detail);
        meta.append(part);
      }
    } else {
      meta.textContent = details.filter(Boolean).join(" · ");
    }
    button.append(meta);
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

// Keep only the most recent timetable and share concurrent reads for the same period.
let timetable;
function readTimetable(teacherId, from, to) {
  const path = "/api/schedule/timetable?teacherId=" + encodeURIComponent(teacherId) + "&from=" + from + "&to=" + to;
  if (timetable?.path === path && timetable.expires > Date.now()) return timetable.request;
  const entry = {path, expires: Infinity};
  entry.request = api(path).then(data => {
    if (!scheduleDays(data)) throw new Error("Портал не вернул расписание.");
    entry.expires = Date.now() + 30000;
    return data;
  }).catch(error => {
    if (timetable === entry) timetable = null;
    throw error;
  });
  timetable = entry;
  return entry.request;
}

function firstTeachingDay(data, from, to) {
  const days = scheduleDays(data).filter(entry => {
    const date = scheduleDayDate(entry);
    return date >= from && date <= to && Array.isArray(entry.lessons) &&
      entry.lessons.some(event => Array.isArray(event.lessons) && event.lessons.length);
  });
  return days.sort((a,b) => scheduleDayDate(a).localeCompare(scheduleDayDate(b)))[0];
}

async function loadToday() {
  const version = ++todayVersion;
  const now = new Date();
  const date = toIsoDate(now);
  todayContent.dataset.day = date;
  document.querySelector("#today-date").textContent = now.toLocaleDateString("ru-RU", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  if (appliedTeacher) {
    const teacher = [...teacherSelect.options].find(option => option.value === appliedTeacher);
    if (teacher) document.querySelector("#today-date").append(create("span", "today-teacher", teacher.text));
  }
  if (!appliedTeacher) {
    todayContent.replaceChildren(create("div", "empty", "Выберите преподавателя в расписании."));
    const choose = create("a", "secondary-button home-schedule-link", "Выбрать преподавателя");
    choose.href = "#schedule";
    todayContent.append(choose);
    return;
  }
  todayContent.replaceChildren(create("div", "empty", "Загружаем занятия на сегодня…"));
  try {
    const range = weekRange(now, 0);
    const raw = await readTimetable(appliedTeacher, range.from, range.to);
    if (version !== todayVersion) return;
    let entry = firstTeachingDay(raw, date, range.to);
    if (entry && scheduleDayDate(entry) === date) {
      todayContent.replaceChildren(renderScheduleLessons(entry, date, true));
      return;
    }
    const empty = create("p", "today-empty", "Сегодня нет пар.");
    todayContent.replaceChildren(empty);
    if (!entry) {
      const start = new Date(range.to + "T12:00:00");
      start.setDate(start.getDate() + 1);
      const end = new Date(now);
      end.setDate(now.getDate() + 30);
      const from = toIsoDate(start), to = toIsoDate(end);
      const loading = create("p", "today-empty", "Ищем ближайшие занятия…");
      todayContent.append(loading);
      try {
        const future = await readTimetable(appliedTeacher, from, to);
        if (version !== todayVersion) return;
        entry = firstTeachingDay(future, from, to);
      } catch {
        if (version === todayVersion) loading.textContent = "Не удалось загрузить ближайшие занятия. Откройте расписание ещё раз.";
        return;
      }
      loading.remove();
    }
    if (!entry) {
      empty.textContent = "Сегодня нет пар. На ближайшие 30 дней занятий в расписании нет.";
      return;
    }
    const next = scheduleDayDate(entry);
    const label = new Date(next + "T12:00:00").toLocaleDateString("ru-RU", {
      weekday:"long", day:"numeric", month:"long", year:"numeric"
    });
    todayContent.append(create("h2", "next-day", "Ближайшие пары · " + label), renderScheduleLessons(entry, next, true));
  } catch (error) {
    if (version === todayVersion) todayContent.replaceChildren(create("div", "error-box", error.message));
  }
}

async function loadSchedule() {
  const version = ++scheduleVersion;
  scheduleRequested = true;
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
    if (!document.querySelector("#schedule").hidden && !scheduleRequested) void loadSchedule();
    await loadToday();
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
  document.querySelector(".topbar").hidden = false;
  setConnection(true);
  if (location.hash) showSection(location.hash);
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

function showSection(hash) {
  if (hash === "#journal-panel" && !refreshJournal.hidden) {
    const returning = journalPanel.hidden;
    goToSection("journal-panel", document.querySelector("#journal-title"));
    if (returning) { activeGradebook?.layout(); refreshJournal.click(); }
  } else if (hash === "#gradebook" || hash === "#journal-panel") {
    goToSection("gradebook", document.querySelector("#catalog-title"));
  } else if (hash === "#schedule") {
    goToSection("schedule", document.querySelector("#schedule-title"));
  } else {
    goToSection("home", document.querySelector("#home-title"));
    if (appliedTeacher) void loadToday();
  }
}

document.addEventListener("click", event => {
  const link = event.target.closest("#workspace-nav a, .home-schedule-link");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  showSection(link.hash);
});
document.addEventListener("visibilitychange", syncLessonClocks);
window.addEventListener("pageshow", syncLessonClocks);
syncLessonClocks();
window.addEventListener("popstate", () => {
  if (!workspace.hidden) showSection(location.hash || "#home");
});
document.querySelector("#refresh-groups").addEventListener("click", () => {
  loadGroups().then(() => showToast("Список групп обновлён."), (error) => showToast(error.message));
});

document.querySelector("#apply-teacher").addEventListener("click", () => {
  timetable = null;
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
  location.replace(location.pathname);
});

try {
  const session = await api("/api/session");
  profile = session.profile;
  if (session.authenticated) showWorkspace();
  else {
    loginView.hidden = false;
    document.querySelector(".topbar").hidden = true;
  }
} catch {
  loginView.hidden = false;
  setConnection(false);
  connectionLabel.textContent = "Сервер недоступен";
  loginMessage.textContent = "Не удалось связаться с сервером. Обновите страницу через минуту.";
}
