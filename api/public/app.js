import { createSchedule } from "./schedule.js";
import { openGradeList } from "./grade-list.js";
import { absenceClass, absenceLabel, attendanceOptions, isAttendanceKey, pickAttendance, plainKey } from "./attendance.js";
import { create, displayName, icon, normalizeName, unwrapArray } from "./ui.js";
import { formatWeekCaption, toIsoDate, weekRange } from "./calendar.js";
import { teachingGroups } from "./timetable.js";
import { activate, api, journalByDate, logout } from "./session.js";
import { flattenSubjects, matchJournal } from "./journal-lookup.js";
import { rosterPrefix, setupSettings, termPrefix } from "./local-data.js";
import { subgroupControls } from "./subgroups.js";
import {availableSlots, suggestSlot, day, lessonKey, remainingWorks, topicCode, courseInfo, topicsForCourse} from "./ktp-slots.js";
const loginView = document.querySelector("#login-view");
const workspace = document.querySelector("#workspace");
const loginForm = document.querySelector("#login-form");
const loginMessage = document.querySelector("#login-message");
const groupList = document.querySelector("#groups");
const subjectList = document.querySelector("#subjects");
const journalPanel = document.querySelector("#journal-panel");
const connectionLabel = document.querySelector("#connection-label");
const toast = document.querySelector("#toast");
const workspaceNav = document.querySelector("#workspace-nav");

let currentGroup;
let profile;
let journalVersion = 0;
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3500);
}

function setConnection(connected) {
  connectionLabel.textContent = connected ? (document.documentElement.hasAttribute("data-preview") ? "Демонстрационные данные" : "Журнал подключён") : workspace.hidden ? "Вход в учётную запись" : "Не удалось подключиться";
  document.querySelector(".connection").classList.toggle("connected", connected);
}

const refreshJournal = document.querySelector("#refresh-journal");
let groupsRequested = false;
const myGroups = document.querySelector("#my-groups");
const filterStatus = document.querySelector("#group-filter-status");
let catalogGroups;
let catalogVersion = 0;
let filterVersion = 0;
const schedule = createSchedule(workspace, openScheduleJournal, () => {
  if (myGroups.checked && catalogGroups) void filterGroups();
});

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
  if (id === "schedule") schedule.showCalendar();
  for (const link of workspaceNav.querySelectorAll("a")) {
    if (link.hash === `#${id}`) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  heading.tabIndex = -1;
  heading.focus({preventScroll: true});
  document.getElementById(id).scrollIntoView({block: "start"});
}

async function filterGroups() {
  const version = ++filterVersion;
  const current = () => version === filterVersion;
  filterStatus.hidden = !myGroups.checked;
  if (!myGroups.checked) {
    renderGroups(catalogGroups);
    return;
  }
  const filter = schedule.groupFilter();
  document.querySelector("#group-count").textContent = "—";
  groupList.replaceChildren();
  if (!filter.teacher) {
    filterStatus.textContent = "Выберите своё имя в расписании и нажмите «Показать».";
    return;
  }
  filterStatus.textContent = "Проверяем расписание за семестр…";
  try {
    const ids = await teachingGroups(api, filter, current);
    if (!current()) return;
    const groups = catalogGroups.filter(group => ids.has(String(group.id ?? group.studentGroupId)));
    filterStatus.textContent = filter.name + " · " + formatWeekCaption(filter.from, filter.to);
    renderGroups(groups);
  } catch (error) {
    if (!current()) return;
    filterStatus.textContent = "Не удалось проверить группы за семестр. Обновите список или снимите фильтр.";
    groupList.replaceChildren(create("div", "error-box", error.message));
  }
}
myGroups.addEventListener("change", filterGroups);

function renderGroups(groups) {
  groupList.replaceChildren();
  document.querySelector("#group-count").textContent = String(groups.length);
  const selected = currentGroup?.id ?? currentGroup?.studentGroupId;
  if (selected && !groups.some(group => String(group.id ?? group.studentGroupId) === String(selected))) {
    catalogSelection++;
    document.querySelector("#selected-group-label").textContent = "Сначала выберите группу";
    subjectList.replaceChildren(create("div", "empty", "Здесь появятся предметы из журнала группы."));
  }
  if (!groups.length) {
    groupList.append(create("div", "empty", myGroups.checked ? "В расписании на этот семестр групп не найдено." : "Портал не вернул список групп."));
    return;
  }
  for (const group of groups) {
    const id = group?.id ?? group?.studentGroupId;
    const button = create("button", "list-item group-item");
    button.type = "button";
    button.disabled = !id;
    button.dataset.groupId = id;
    button.classList.toggle("selected", Boolean(selected) && String(id) === String(selected));
    button.append(create("span", "item-title", displayName(group)));
    const meta = [group?.code, group?.yearNumber ? `курс ${group.yearNumber}` : ""]
      .filter(Boolean)
      .join(" · ");
    button.append(create("span", "item-meta", meta || `ID ${id ?? "—"}`));
    button.addEventListener("click", () => openGroup(group));
    groupList.append(button);
  }
}

let catalogSelection = 0;
async function openGroup(group) {
  const groupId = group?.id ?? group?.studentGroupId;
  if (!groupId) return;
  currentGroup = group;
  const selection = ++catalogSelection;
  const version = ++journalVersion;
  document.querySelector("#selected-group-label").textContent = displayName(group);
  subjectList.replaceChildren(create("div", "empty", "Загружаем предметы…"));
  refreshJournal.hidden = true;
  document.querySelectorAll(".group-item").forEach((item) => item.classList.remove("selected"));
  const matching = [...groupList.children].find(item => item.dataset.groupId === String(groupId));
  matching?.classList.add("selected");
  try {
    const raw = await api(`/api/gradebook/groups/${encodeURIComponent(groupId)}/entries`);
    if (version !== journalVersion || selection !== catalogSelection) return;
    const subjects = flattenSubjects(raw);
    subjectList.replaceChildren();
    if (!subjects.length) {
      subjectList.append(create("div", "empty", "В журнале не найдены предметы этой группы."));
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
      text.append(create("span", "item-meta", details || (subject.editable === false && !subject.isAttendanceEditable ? "Просмотр" : "Журнал предмета")));
      button.append(text);
      button.append(icon("right", "chevron"));
      button.addEventListener("click", () => openSubject(subject._entryId, subject, group));
      subjectList.append(button);
    }
  } catch (error) {
    if (version !== journalVersion || selection !== catalogSelection) return;
    subjectList.replaceChildren(create("div", "error-box", error.message));
  }
}

async function openSubject(entryId, subject, group = currentGroup, restore = false, pairDate = "", savedId = null, verifiedJournal = null, resumeGrade = null, rosterState = {}) {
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
  const selectedSubgroup = restore ? content.querySelector(".subgroup-filter")?.value : "";
  resetJournalControls();
  const topicsOpen = restore && content.querySelector(".ktp-read-panel")?.open;
  const statistics = restore ? content.querySelector(".lesson-statistics") : null;
  const statisticsOptions = statistics ? {
    open: statistics.open,
    groupBy: statistics.querySelector("select").value,
    search: statistics.querySelector("input").value,
  } : undefined;
  if (!restore) content.replaceChildren(create("div", "empty", "Загружаем данные журнала…"));
  try {
    const data = verifiedJournal ?? await api(`/api/gradebook/entries/${encodeURIComponent(entryId)}/subjects/${encodeURIComponent(subjectId)}`,
      {journal: true, fresh: restore});
    if (version !== journalVersion) return;
    content.replaceChildren();
    const editable = subject.editable === true;
    const attendance = subject.isAttendanceEditable === true;
    const permissions = journalPanel.querySelector(".read-only-badge");
    permissions.hidden = false;
    permissions.textContent = editable ? "Оценки" : attendance ? "Посещаемость" : "Просмотр";
    const journalTools = create("div", "journal-tools");
    journalTools.append(create("p", "read-only-note", directTip(editable, attendance)));
    content.append(journalTools);
    const journal = data?.gradebook || data?.data?.gradebook || data?.data || data;
    if (!Array.isArray(journal?.students) || !Array.isArray(journal?.lessons)) {
      throw new Error("Формат журнала изменился. Для проверки откройте журнал на портале.");
    }
    const subgroup = Boolean(courseInfo(subject).number || subject._scheduleBranch);
    const program = journal.workingProgram;
    const model = {...journal, workingProgram: program && {
      ...program, subgroup, topics: topicsForCourse(program.topics, subgroup),
    }};
    const recorded = recordedLessons(model);
    content.prepend(journalHoursSummary(recorded, subject), lessonStatistics(recorded, statisticsOptions));
    const ids = editable && model?.workingProgram?.isApproved === true &&
      [groupId, Number(entryId), Number(subjectId)].every((value) => Number.isSafeInteger(value) && value > 0)
      ? {group: groupId, entry: Number(entryId), subject: Number(subjectId),
        ...(subject._scheduleBranch && {scheduleBranch: subject._scheduleBranch})}
      : null;
    const address = {group: groupId, entry: Number(entryId), subject: Number(subjectId)};
    const context = {
      pairDate, drag: null, ids, model, address, editable, attendance, tools: journalTools,
      editAttendance: (student, lesson) => gradeDialog(student, lesson, {...address, editable, attendance},
        journal => context.refresh(null, journal), null, true),
      current: () => version === journalVersion && !journalPanel.hidden,
      refresh: (id, journal, resume) => openSubject(entryId, subject, group, true, pairDate, id, journal, resume, rosterState),
    };
    const students = await subgroupControls({
      subject, rosterState, current: context.current,
      profileId: profile?.key || (document.documentElement.hasAttribute("data-preview") ? "preview" : null),
      address, students: model.students, title: document.querySelector("#journal-title").textContent,
      selected: selectedSubgroup, tools: journalTools,
      refresh: () => {
        if (!context.current()) return;
        if (content.querySelector(".quick-error")) refreshJournal.click();
        else void context.refresh(null, journal);
      },
    });
    if (version !== journalVersion) return;
    const table = renderGradebookTable({...model, students}, editable || attendance ? (student, lesson) => {
      if (version !== journalVersion) return;
      gradeDialog(student, lesson, {
        ...address, editable, attendance,
      }, journal => context.refresh(null, journal), table.quick);
    } : undefined, context, position, savedId);
    activeGradebook = table;
    renderIssueAction(model, ids, context.refresh, pairDate);
    if (table) {
      content.append(table.wrapper);
      table.layout();
      if (resumeGrade && context.current()) table.quick?.resume(resumeGrade);
    }
    else {
      const message = !model.students.length ? "В группе пока нет студентов." :
        !students.length ? "По выбранному фильтру студентов нет." : "Занятий пока нет.";
      content.append(create("div", "empty", message));
    }
    const ktp = renderKtp(model,ids,context.refresh,context);
    if (ktp) {
      ktp.open = !!topicsOpen && !savedId;
      content.append(ktp);
      const openTopics = create("button", "quiet-button journal-topics", "К темам КТП");
      openTopics.append(icon("down"));
      openTopics.type = "button";
      openTopics.onclick = () => {
        const reveal = () => {
          if (!ktp.open || !context.current()) return;
          ktp.querySelector("summary").focus({preventScroll: true});
          ktp.scrollIntoView({block: "start"});
        };
        if (ktp.open) return reveal();
        // Wait for lazy cards to give the page its final height before scrolling.
        ktp.addEventListener("toggle", reveal, {once:true});
        ktp.open = true;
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
    resetJournalControls();
    content.replaceChildren(create("div", "error-box", error.message));
  } finally {
    if (!restore && version === journalVersion && document.activeElement?.id === "journal-title") {
      journalPanel.scrollIntoView({block: "start"});
    }
  }

}

async function openScheduleJournal(groupId, subjectId, group, lessonDate, subject, source) {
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
    const dateKey = String(lessonDate || "").slice(0, 10);
    const base = `/api/gradebook/groups/${encodeURIComponent(groupId)}`;
    const bundle = journalByDate
      ? await api(`${base}/subjects/${encodeURIComponent(subjectId)}?date=${encodeURIComponent(dateKey)}`, {journal: true})
      : null;
    const raw = bundle ? [bundle.entry] : await api(base + "/entries");
    if (version !== journalVersion) return;
    const {subject: selected, message} = matchJournal(raw, subjectId, dateKey);
    if (!selected) throw new Error(message);
    const branch = courseInfo(selected).number;
    if (source?.number && branch && source.number !== branch)
      throw new Error("Подгруппы в расписании и журнале различаются. Откройте предмет через каталог.");
    if (source?.number && !branch) selected._scheduleBranch = source;
    await openSubject(selected._entryId, selected, groupInfo, false, dateKey, null, bundle?.journal);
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

function emptyForAttendance(student, lesson) {
  if (!canEditCell(student, lesson)) return false;
  const set = lesson.markSets?.[student.id];
  return !set?.absenceType && !set?.absenceReason &&
    !Object.values(set?.marks ?? {}).some(mark => mark?.value != null && mark.value !== "");
}

function canEditCell(student, lesson) {
  const date = day(lesson);
  return !student.outsideJournal && lesson.id && student.id &&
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

function describeCell(set) {
  const marks = Object.values(set?.marks ?? {}).map(item => markLabel(item?.value)).filter(Boolean);
  if (set?.absenceType) marks.unshift(absenceLabel(set.absenceType));
  return marks.join(", ") || "пусто";
}

// Resolve a stale cell by reading the same lesson ID, never by repeating the PUT.
async function describeConflict(input) {
  const data = await api(`/api/gradebook/entries/${input.entry}/subjects/${input.subject}`, {fresh: true});
  const journal = data?.gradebook || data?.data?.gradebook || data?.data || data;
  const matches = journal.lessons.filter(item => item.id === input.lesson && day(item) === input.date);
  if (matches.length !== 1 || !journal.students.some(item => item.id === input.student)) return "";
  const current = matches[0].markSets?.[input.student];
  const choice = input.kind === "attendance" ? absenceLabel(input.value || "Был") : markLabel(input.value);
  const reasonChanged = (current?.absenceReason ?? "") !== (input.expected?.absenceReason ?? "");
  return "В таблице было " + describeCell(input.expected) + ". Вы выбрали " + choice +
    ". Сейчас в журнале " + describeCell(current) + "." + (reasonChanged ? " Изменился комментарий к посещаемости." : "");
}

async function verifiedMark(payload, minimal = false) {
  try {
    const result = await api("/api/gradebook/grade?journal=1", {method: "PUT", body: JSON.stringify(payload), minimal});
    if (result.verified !== true) throw Error("Сохранение не подтверждено.");
    return result.journal;
  } catch (error) {
    if (error.status === 409) {
      const details = await describeConflict(payload).catch(() => "");
      if (details) error.message += " " + details;
    }
    throw error;
  }
}

function directTip(editable, attendance) {
  if (!editable && !attendance) return "Предмет открыт для просмотра.";
  const keys = [editable && "2–5 — оценка", attendance && "Н или N — посещаемость"].filter(Boolean);
  return "Нажмите на фамилию или дату для ввода по списку. " + keys.join(", ") + ". Клик по ячейке откроет редактор.";
}
function editableField(element) {
  return element.isContentEditable || element.matches("input, textarea, select, [role=textbox]");
}

function isGradeKey(event) {
  return /^[2-5]$/.test(event.key) && plainKey(event);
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

const grades = new Map([["5", "Five"], ["4", "Four"], ["3", "Three"], ["2", "Two"]]);

function markPayload(address, student, lesson, task, value, kind) {
  return {
    ...address, kind, lesson: lesson.id, date: day(lesson), student: student.id, value,
    ...(kind === "attendance" ? {reason: ""} : {task: task.id, title: taskTitle(task)}),
    expected: lesson.markSets?.[student.id] ?? null,
  };
}

function quickEntry({tools, wrapper, table, students, lessons, labels, locate, context}) {
  const toggle = create("button", "secondary-button quick-toggle");
  const caption = create("span", "", "Быстрый ввод");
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
  for (const [digit, value] of grades) {
    const key = create("button", gradeClass(value), digit);
    key.setAttribute("aria-label", "Поставить " + digit);
    key.onclick = () => submit(value);
    pad.append(key);
  }
  const gradeButtons = Array.from(pad.children);
  const absence = create("button", "absence-badge", "НБ");
  absence.title = "Отметить посещаемость (Н или N)";
  absence.setAttribute("aria-haspopup", "dialog");
  absence.onclick = () => {
    if (selected) directAttendance(selected.student, selected.lesson, selected.task);
  };
  if (context.attendance) pad.append(absence);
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
    const attendanceKey = context.attendance && isAttendanceKey(event);
    if ((!attendanceKey && !(context.editable && isGradeKey(event))) || editableField(event.target)) return;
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
    if (attendanceKey) {
      directAttendance(student, lesson);
      return;
    }
    if (!directTask(student, lesson)) {
      button.click();
      return;
    }
    directGrade(student, lesson, event.key);
  }

  function directGrade(student, lesson, digit) {
    const task = directTask(student, lesson);
    if (!context.editable || !task || busy || !context.current()) return;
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

  function directAttendance(student, lesson, task = null) {
    if (!context.attendance || busy || !context.current() || !canEditCell(student, lesson)) return;
    forgetPointer();
    const edit = () => context.editAttendance(student, lesson);
    if (!emptyForAttendance(student, lesson)) {
      edit();
      return;
    }
    const label = labels[lessons.indexOf(lesson)];
    pickAttendance(student, label, value => {
      if (busy || !context.current()) return;
      clear();
      selected = {student, lesson, task};
      highlight();
      submit(value, "attendance");
    }, edit);
  }

  function clear(message = "Выберите пустую ячейку") {
    forgetPointer();
    selected = null;
    table.querySelector(".quick-selected")?.classList.remove("quick-selected");
    chooser.hidden = pad.hidden = true;
    name.textContent = message;
    hint.textContent = [context.editable && "2–5 — оценка", context.attendance && "НБ — посещаемость",
      "Esc — выход"].filter(Boolean).join(" · ");
  }
  function enable(active) {
    toggle.setAttribute("aria-pressed", String(active));
    caption.textContent = active ? "Завершить ввод" : "Быстрый ввод";
    tools.querySelector(".read-only-note").textContent = active
      ? (context.attendance ? "Н или N — посещаемость. " : "") + "Стрелки вверх и вниз — переход без записи. Esc — выход."
      : directTip(context.editable, context.attendance);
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
    const allowAttendance = context.attendance && emptyForAttendance(student, lesson);
    absence.hidden = !allowAttendance;
    pad.classList.toggle("attendance-only", !task);
    for (const button of gradeButtons) button.hidden = !task;
    pad.hidden = !task && !allowAttendance;
    if (!task) {
      if (!context.editable || !lesson.tasks?.length) {
        hint.textContent = "НБ — отметить посещаемость";
        highlight();
        return;
      }
      hint.textContent = allowAttendance ? "Выберите задание для оценки или нажмите НБ." : "На занятии несколько заданий. Выберите нужное.";
      chooser.replaceChildren(new Option("Выберите задание", ""));
      for (const item of ungradedTasks(student, lesson)) {
        chooser.append(new Option(taskTitle(item) || "Задание №" + item.id, String(item.id)));
      }
      chooser.hidden = false;
      highlight();
      if (!allowAttendance) chooser.focus();
      return;
    }
    const title = taskTitle(task);
    const assignment = normalizeName(title) === "не предусмотрено" ? "Оценка за занятие" : title;
    hint.textContent = (assignment || "Задание №" + task.id) + " · 2–5 сразу сохраняют оценку";
    highlight();
  }
  chooser.onchange = () => {
    if (!selected) return;
    const {student, lesson} = selected;
    const task = ungradedTasks(student, lesson).find(t => String(t.id) === chooser.value);
    if (task) select(student, lesson, task);
  };

  function move(step, attendance = !selected?.task) {
    if (!selected || busy) return;
    const {student, lesson, task} = selected;
    for (let i = students.indexOf(student) + step; i >= 0 && i < students.length; i += step) {
      if (attendance ? context.attendance && emptyForAttendance(students[i], lesson)
        : ungradedTasks(students[i], lesson).includes(task)) {
        const nextTask = task || (context.editable && lesson.tasks?.length === 1 ? lesson.tasks[0] : null);
        select(students[i], lesson, nextTask);
        return;
      }
    }
    if (step < 0) return;
    clear("До конца списка больше нет пустых ячеек.");
    toggle.focus({preventScroll: true});
  }

  async function submit(value, kind = "grade") {
    if (busy || !selected || !context.current()) return;
    const direct = bar.hidden;
    const {student, lesson, task} = selected;
    const attendance = kind === "attendance";
    if (attendance ? !context.attendance || !emptyForAttendance(student, lesson) : !context.editable || !task) return;
    busy = true;
    hint.textContent = "Сохраняем " + (attendance ? absenceLabel(value) : markLabel(value)) + " и сверяем с журналом…";
    if (direct) {
      table.querySelector(".quick-selected")?.setAttribute("aria-busy", "true");
      showToast(hint.textContent);
    }
    journalPanel.inert = true;
    try {
      const journal = await verifiedMark(markPayload(context.address, student, lesson, task, value, kind));
      if (!context.current()) return;
      journalPanel.inert = false;
      await context.refresh(null, journal, {
        student: student.id, lesson: lesson.id, date: day(lesson), task: task?.id, title: taskTitle(task), value, direct, kind,
      });
    } catch (error) {
      if (!context.current()) return;
      bar.hidden = false;
      clear("Проверьте запись у студента " + displayName(student) + " за " + labels[lessons.indexOf(lesson)]);
      hint.textContent = error.message + (error.status === 409 ? "" : " Обновите журнал перед повтором.");
      toast.classList.remove("visible");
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
    if (!selected || !event.target.closest(".quick-selected, .quick-pad") || document.querySelector("dialog[open]")) return;
    if (!bar.hidden && context.attendance && isAttendanceKey(event)) {
      event.preventDefault();
      directAttendance(selected.student, selected.lesson, selected.task);
    } else if (!bar.hidden && selected.task && grades.has(event.key)) {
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
    const attendance = saved.kind === "attendance";
    const set = lesson?.markSets?.[student?.id];
    const confirmed = attendance ? set?.absenceType === saved.value : task && set?.marks?.[task.id]?.value === saved.value;
    if (!student || !lesson || !confirmed) {
      enable(true);
      clear("Проверьте обновлённый журнал перед продолжением.");
      return;
    }
    selected = {student, lesson, task};
    move(1, attendance);
    const label = attendance ? "отметка " + absenceLabel(saved.value) : "оценка " + markLabel(saved.value);
    showToast(displayName(student) + " · " + label + " сохранена");
  }

  return {
    clear, highlight, resume, bind, directKey, directGrade, directAttendance, forgetPointer,
    list(student, lesson) {
      if (busy || toggle.disabled || !context.current()) return;
      enable(false);
      openGradeList({
        students, lessons, labels, student, lesson, context, grades, taskTitle, gradeClass,
        available: canEditCell,
        cell(person, column, task) {
          const set = column.markSets?.[person.id];
          const value = set?.marks?.[task?.id]?.value;
          return {
            grade: context.editable && task && ungradedTasks(person, column).includes(task),
            attendance: context.attendance && emptyForAttendance(person, column),
            text: set?.absenceType ? absenceLabel(set.absenceType) : markLabel(value),
            style: set?.absenceType ? absenceClass(set.absenceType) : value ? gradeClass(value) : "",
          };
        },
        save: (person, column, task, value, kind, minimal) =>
          verifiedMark(markPayload(context.address, person, column, task, value, kind), minimal),
      });
    },
    pick(student, lesson) {
      if (bar.hidden) { clear(); return false; }
      const tasks = context.editable ? ungradedTasks(student, lesson) : [];
      if (!tasks.length && !(context.attendance && emptyForAttendance(student, lesson))) {
        clear();
        return false;
      }
      select(student, lesson, lesson.tasks?.length === 1 ? tasks[0] : null);
      return true;
    },
  };
}

function gradeDialog(student, lesson, ids, refresh, quick, startAttendance = false) {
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
  if (ids.attendance && (startAttendance || set?.absenceType)) chooser.value = "attendance";
  const reason = create("input");
  reason.setAttribute("aria-label","Причина отсутствия");
  reason.placeholder = "Причина (необязательно)"; reason.maxLength = 500;
  const rating = create("select");
  const guidance = create("p", "dialog-subtitle");
  const status = create("p", "dialog-status");
  status.setAttribute("role","status");
  const cancel = create("button", "secondary-button", "Отмена");
  const save = create("button", "primary-button", "Сохранить в журнале");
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
      generalTasks.has(chooser.value) ? "Портал обозначает это задание как «не предусмотрено». Здесь можно поставить оценку за занятие." :
      chooser.value ? "Выберите оценку за указанное задание." : "";
    guidance.hidden = !guidance.textContent;
    if (att) {
      rating.append(new Option("Был", ""));
      for (const {code, label, value} of attendanceOptions) rating.append(new Option(code + " · " + label, value));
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
    dialog.querySelectorAll("button,input,select").forEach(el => { el.disabled = true; });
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
  const canGrade = quick && ids.editable && directTask(student, lesson);
  const canAttend = quick && ids.attendance && emptyForAttendance(student, lesson);
  if (canGrade || canAttend) {
    const shortcuts = [canGrade && "2–5 — сразу поставить оценку", canAttend && "Н или N — посещаемость"];
    const shortcut = create("p", "grade-shortcut", shortcuts.filter(Boolean).join(" · "));
    shortcut.tabIndex = -1;
    shortcut.autofocus = true;
    shortcut.onkeydown = event => {
      if (busy) return;
      const attendance = canAttend && isAttendanceKey(event);
      if (!attendance && !(canGrade && isGradeKey(event))) return;
      event.preventDefault();
      dialog.close();
      if (attendance) quick.directAttendance(student, lesson);
      else quick.directGrade(student, lesson, event.key);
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
      const week = `Неделя ${schedule.weekNumber(from)}`;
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
  details.append(summary, help, controls, status);
  details.addEventListener("toggle", () => {
    if (details.open && !table.parentNode) {
      render();
      details.append(table);
    }
  });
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
  const quick = context.editable || context.attendance ? quickEntry({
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
      }), quick);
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

function fillGradebook(table, students, lessons, labels, availableKeys, context, edit, quick) {
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const studentHeader = create("th", "student-column", "Студент");
  studentHeader.scope = "col";
  if (quick && context.model.lessons.some(l => l.id && (context.attendance || l.tasks?.length))) {
    const start = create("button", "start-grade-list", "По списку");
    start.setAttribute("aria-haspopup", "dialog");
    start.title = "Начать с первой свободной строки";
    start.onclick = () => quick.list(null, null);
    studentHeader.append(start);
  }
  headerRow.append(studentHeader);
  const today = toIsoDate(new Date());
  for (const [index, lesson] of lessons.entries()) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.className = "lesson-column";
    const canList = quick && lesson.id && (context.attendance || lesson.tasks?.length);
    const dateButton = create(canList ? "button" : "span", "lesson-date", labels[index]);
    if (canList) {
      dateButton.setAttribute("aria-haspopup", "dialog");
      dateButton.setAttribute("aria-label", "Ввод по списку за " + labels[index]);
      dateButton.onclick = () => quick.list(null, lesson);
    }
    cell.append(dateButton);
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
    const byName = quick && !student.outsideJournal && student.id;
    const nameLine = create(byName ? "button" : "span", "student-name");
    if (byName) {
      nameLine.title = "Начать ввод по списку с этого студента";
      nameLine.setAttribute("aria-haspopup", "dialog");
      nameLine.setAttribute("aria-label", "Ввод по списку — " + displayName(student));
      nameLine.onclick = () => quick.list(student, null);
    }
    if (number) nameLine.append(number);
    nameLine.append(name);
    nameCell.append(nameLine);
    if (student.outsideJournal) nameCell.append(create("small", "outside-journal", "Нет в этом журнале"));
    row.append(nameCell);

    for (const lesson of lessons) {
      const cell = create("td", "mark-cell");
      const set = student.outsideJournal ? {} : lesson.markSets?.[student.id] || {};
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
        quick?.bind(button, student, lesson);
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
  const status = create("p", "dialog-hint", "План виден в этом браузере. Для записи на портале нажмите «Выдать» и подтвердите выдачу.");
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
  if (!program) return null;
  const section = create("details", "ktp-read-panel");
  const allActivities = topics.flatMap((topic) => Array.isArray(topic.lessons) ? topic.lessons : []);
  const totalHours = allActivities.reduce((sum, activity) => sum + numberOr(activity?.duration), 0);
  const summary = create("summary", "ktp-heading");
  const title = create("span", "ktp-heading-title", "Темы КТП");
  title.append(icon("down", "disclosure"));
  summary.append(title);
  const scope = program.subgroup ? "Практические работы" : "Общие занятия";
  const plurals = new Intl.PluralRules("ru");
  function count(n, one, few, many) {
    const form = plurals.select(n);
    return n + " " + (form === "one" ? one : form === "few" ? few : many);
  }
  summary.append(create("span", "ktp-heading-meta",
    [scope, count(topics.length, "тема", "темы", "тем"), count(allActivities.length, "работа", "работы", "работ"),
      formatHours(totalHours) + " ч в плане"].join(" · ")));
  section.append(summary);
  if (!topics.length) {
    section.append(create("p", "empty", program.subgroup
      ? "В КТП нет практических или лабораторных работ для подгруппы."
      : "В КТП нет тем для общих занятий."));
    return section;
  }
  section.addEventListener("toggle", () => {
    if (section.open && !section.querySelector(".ktp-list")) {
      appendKtpCards(section, model, ids, refresh, context, topics, allActivities);
    }
  });
  return section;
}

function appendKtpCards(section, model, ids, refresh, context, topics, allActivities) {
  const program = model.workingProgram;
  const planViews = [];
  section.addEventListener("plans-changed", () => {
    for (const showPlan of planViews) showPlan();
    updateCounts();
  });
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
            planViews.push(showPlan);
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
    else if (!topics.length)
      why = model.workingProgram?.subgroup ? "В КТП нет практических работ для подгруппы." : "В КТП нет общих тем.";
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
    status.textContent = why || (slot.l.id ? "В журнале будет выдана тема" : "В журнале будет создано занятие и выдана тема") +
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
      showToast("Выдача подтверждена на портале.");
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
    create("span", "dialog-field-caption", model.workingProgram?.subgroup ? "КТП · Практические работы" : "КТП · Общие занятия"), work, fields
  );
  footer.append(status, actions);
  dialog.append(body, footer, picker);
  document.body.append(dialog);
  dialog.showModal();
}

async function loadGroups() {
  const version = ++catalogVersion;
  filterVersion++;
  myGroups.disabled = true;
  filterStatus.hidden = true;
  catalogGroups = null;
  groupList.replaceChildren(create("div", "empty", "Загружаем группы…"));
  try {
    const raw = await api("/api/gradebook/groups");
    if (version !== catalogVersion) return;
    catalogGroups = unwrapArray(raw, ["studentGroups", "groups"]);
    myGroups.disabled = false;
    await filterGroups();
  } catch (error) {
    if (version !== catalogVersion) return;
    groupList.replaceChildren(create("div", "error-box", error.message));
    throw error;
  }
}

function showWorkspace() {
  loginView.hidden = true;
  workspace.hidden = false;
  workspaceNav.hidden = false;
  document.querySelector("#logout").hidden = document.documentElement.hasAttribute("data-preview");
  setupSettings(profile, key => {
    document.querySelector(".ktp-read-panel")?.dispatchEvent(new Event("plans-changed"));
    if ((key === null || key.startsWith(rosterPrefix(profile.key))) && !journalPanel.hidden && !journalPanel.inert &&
        !document.querySelector("dialog.roster-dialog[open]")) refreshJournal.click();
    if (key === null || key.startsWith(termPrefix(profile.key))) {
      schedule.refreshCalendar();
      document.querySelector(".lesson-statistics select")?.dispatchEvent(new Event("change"));
    }
  });
  document.querySelector(".topbar").hidden = false;
  setConnection(true);
  if (location.hash) showSection(location.hash);
  void schedule.start(profile);
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector("button[type=submit]");
  const fields = new FormData(loginForm);
  loginForm.querySelector("#password").value = "";
  submit.disabled = true;
  submit.textContent = "Подключаемся…";
  loginMessage.textContent = "";
  try {
    const signed = await api("/api/session", {
      method: "POST",
      body: JSON.stringify({ login: fields.get("login"), password: fields.get("password") }),
    });
    loginForm.reset();
    if (!activate(signed, true)) return;
    profile = signed.profile;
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
    schedule.showToday();
  }
}

document.addEventListener("click", event => {
  const link = event.target.closest("#workspace-nav a, .home-schedule-link");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  showSection(link.hash);
});
window.addEventListener("popstate", () => {
  if (!workspace.hidden) showSection(location.hash || "#home");
});
document.querySelector("#refresh-groups").addEventListener("click", () => {
  loadGroups().then(() => showToast("Список групп обновлён."), (error) => showToast(error.message));
});

document.querySelector("#logout").addEventListener("click", logout);

try {
  const session = await api("/api/session");
  if (session.release) {
    const label = "Сборка " + session.release;
    connectionLabel.title = label;
    const release = document.querySelector("#release");
    release.textContent = label;
    release.hidden = false;
  }
  profile = session.profile;
  if (session.authenticated) {
    if (activate(session)) showWorkspace();
  }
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
