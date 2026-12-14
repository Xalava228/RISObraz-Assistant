import { api } from "./session.js";
import { create, displayName, icon, normalizeName, unwrapArray } from "./ui.js";
import { academicWeek, datesBetween, formatWeekCaption, semester, shiftDay, springYear, toIsoDate, weekRange } from "./calendar.js";
import { saveSpringStart, springStart } from "./local-data.js";
import { createTimetable, firstTeachingDay, scheduleDayDate, scheduleDays } from "./timetable.js";

function roomName(room) {
  if (!room) return "";
  if (typeof room === "string") return room;
  const building = room.building?.name || room.buildingName;
  const name = room.name || room.number || "";
  return [building, name].filter(Boolean).join(" · ");
}

export function createSchedule(workspace, openScheduleJournal, onFilterChange) {
  const scheduleContent = document.querySelector("#schedule-content");
  const todayContent = document.querySelector("#today-content");
  const teacherSelect = document.querySelector("#teacher-select");
  let scheduleVersion = 0;
  let todayVersion = 0;
  let appliedTeacher = "";
  let ownTeacher = "";
  let profileId;
  let selectedDay = "";
  const termStart = document.querySelector("#term-start");
  const termMessage = document.querySelector("#term-message");
  const startForYear = year => springStart(profileId, year);
  const weekNumber = monday => academicWeek(monday, startForYear);
  let weekOffset = 0;
  const timetable = createTimetable(api);
  let displayedRequest;

  function renderSchedule(raw, from, to) {
    const rawDays = scheduleDays(raw);
    scheduleContent.replaceChildren();
    if (!rawDays) {
      scheduleContent.append(create("div", "empty", "Портал не вернул занятия на выбранные даты."));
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
        week.append(create("h3", "week-title", `Неделя ${weekNumber(date)} · ${period}`));
        grid.append(week);
      }
      const card = create("section", "day-card");
      const dateObject = new Date(`${date}T12:00:00`);
      const weekend = [0, 6].includes(dateObject.getDay());
      if (weekend) card.classList.add("weekend");
      if (date === today) card.classList.add("today");
      const heading = create("div", "day-heading");
      const weekday = create("strong", "day-weekday");
      weekday.append(create("span", "day-long", dateObject.toLocaleDateString("ru-RU", {weekday: "long"})),
        create("span", "day-short", dateObject.toLocaleDateString("ru-RU", {weekday: "short"})));
      const dateLabel = create("time", "day-date", date.split("-").reverse().join("."));
      dateLabel.dateTime = date;
      heading.append(weekday, dateLabel);
      if (date === today) heading.append(create("span", "day-today", "Сегодня"));
      const body = renderScheduleLessons(byDate.get(date), date);
      const count = body.querySelectorAll(".lesson-card").length;
      if (count) {
        const unit = {one: "пара", few: "пары", many: "пар"}[new Intl.PluralRules("ru").select(count)];
        const details = create("button", "day-details", (count > 2 ? "Все " : "") + count + " " + unit);
        details.append(icon("right"));
        details.setAttribute("aria-haspopup", "dialog");
        details.setAttribute("aria-label", "Все пары за " + dateLabel.textContent + " (" + count + ")");
        details.onclick = () => showDay(byDate.get(date), date, dateObject);
        heading.append(details);
      }
      card.append(heading, body);
      week.append(card);
    }
    scheduleContent.append(grid);
    for (const active of grid.querySelectorAll(".current-lesson")) revealLesson(active);
  }

  function revealLesson(card) {
    const body = card.parentElement;
    if (!body?.closest(".schedule-week") || !body.clientHeight) return;
    const offset = card.getBoundingClientRect().top - body.getBoundingClientRect().top;
    if (offset >= body.clientHeight || offset < 0) body.scrollTop += offset;
  }

  function showDay(entry, date, dateObject) {
    const dialog = create("dialog", "grade-dialog day-dialog");
    const title = dateObject.toLocaleDateString("ru-RU", {weekday: "long", day: "numeric", month: "long"});
    dialog.setAttribute("aria-label", title);
    const close = create("button", "secondary-button", "Закрыть");
    close.onclick = () => dialog.close();
    const header = create("div", "day-dialog-header");
    header.append(create("h2", "", title), close);
    dialog.append(header, renderScheduleLessons(entry, date, true));
    dialog.onclose = () => dialog.remove();
    workspace.append(dialog);
    dialog.showModal();
  }

  function clockMinute(value) {
    const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(String(value ?? ""));
    if (!match || Number(match[1]) > 23) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function updateLessonClock(card, today, minute) {
    const {date, start, end} = card.dataset;
    const active = date === today && minute >= Number(start) && minute < Number(end);
    if (active && !card.classList.contains("current-lesson")) revealLesson(card);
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
      if (current) card.querySelector(".day-date").after(create("span", "day-today", "Сегодня"));
      else card.querySelector(".day-today")?.remove();
    }
    if (!workspace.hidden && !document.querySelector("#home").hidden && appliedTeacher &&
        todayContent.dataset.today !== today) void loadToday();
    clockTimer = setTimeout(syncLessonClocks, 60000 - (now.getTime() % 60000));
  }

  function renderScheduleLessons(entry, date, detailed = false) {
    const body = create("div", "day-body");
    const events = Array.isArray(entry?.lessons) ? entry.lessons : [];
    const lessonRows = events.flatMap((event) => {
      const lessons = Array.isArray(event?.lessons) ? event.lessons : [];
      return lessons.filter(Boolean).map(lesson => ({ event, lesson }));
    });
    lessonRows.sort((left, right) => {
      const byTime = (clockMinute(left.event?.startTime) ?? Infinity) - (clockMinute(right.event?.startTime) ?? Infinity);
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
      const times = [event.startTime, event.endTime].filter(Boolean).map((value) => String(value).replace(/^(\d):/, "0$1:").slice(0, 5)).join("–");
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
        if (room && !/(^|\s)ауд/i.test(room) && !room.includes(" · ")) details[1] = "Ауд. " + room;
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
        button.addEventListener("click", () => {
          button.closest(".day-dialog")?.close();
          openScheduleJournal(groupId, subjectId, group, date, subject);
        });
      }
      body.append(button);
    }
    return body;
  }

  async function loadToday() {
    const version = ++todayVersion;
    const today = toIsoDate(new Date());
    const date = selectedDay || today;
    const now = new Date(date + "T12:00:00");
    const relative = date === today ? "сегодня" : date === shiftDay(today, 1) ? "завтра" :
      date === shiftDay(today, -1) ? "вчера" : "";
    document.querySelector("#home-title").textContent = relative ? "Расписание на " + relative : "Расписание на день";
    document.querySelector("#current-day").setAttribute("aria-pressed", String(date === today));
    document.querySelector("#tomorrow").setAttribute("aria-pressed", String(relative === "завтра"));
    todayContent.dataset.today = today;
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
    todayContent.replaceChildren(create("div", "empty", "Загружаем занятия…"));
    try {
      const range = weekRange(now, 0);
      const raw = await timetable.read(appliedTeacher, range.from, range.to);
      if (version !== todayVersion) return;
      let entry = firstTeachingDay(raw, date, range.to);
      if (entry && scheduleDayDate(entry) === date) {
        todayContent.replaceChildren(renderScheduleLessons(entry, date, true));
        return;
      }
      const empty = create("p", "today-empty", date === today ? "Сегодня нет пар." : "В этот день нет пар.");
      todayContent.replaceChildren(empty);
      if (date !== today) return;
      if (!entry) {
        const start = new Date(range.to + "T12:00:00");
        start.setDate(start.getDate() + 1);
        const end = new Date(now);
        end.setDate(now.getDate() + 30);
        const from = toIsoDate(start), to = toIsoDate(end);
        const loading = create("p", "today-empty", "Ищем ближайшие занятия…");
        todayContent.append(loading);
        try {
          const future = await timetable.read(appliedTeacher, from, to);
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
    const { from, to } = weekRange(new Date(), weekOffset);
    const year = springYear(shiftDay(from, 6));
    termStart.min = year + "-01-01";
    termStart.max = year + "-06-30";
    termStart.value = startForYear(year);
    termMessage.textContent = "";
    const request = appliedTeacher && timetable.read(appliedTeacher, from, to);
    if (request && request === displayedRequest) return;
    displayedRequest = request;
    const version = ++scheduleVersion;
    document.querySelector("#week-caption").textContent = formatWeekCaption(from, to);
    const weekButton = document.querySelector("#current-week");
    weekButton.textContent = `Неделя ${weekNumber(from)}`;
    weekButton.setAttribute("aria-label", `${weekButton.textContent}. Вернуться к текущей неделе`);
    if (!appliedTeacher) {
      scheduleContent.replaceChildren(create("div", "empty", "Выберите своё имя в списке преподавателей."));
      return;
    }
    scheduleContent.replaceChildren(create("div", "empty", "Загружаем расписание…"));
    try {
      const data = await request;
      if (version === scheduleVersion) renderSchedule(data, from, to);
    } catch (error) {
      if (version !== scheduleVersion) return;
      scheduleContent.replaceChildren(create("div", "error-box", error.message));
    }
  }

  function renderTeachers(raw, profile) {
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
    try { if (profile?.key) saved = localStorage.getItem("ris-teacher/" + profile.key); } catch {}
    const name = normalizeName(profile?.name);
    const matches = name ? teachers.filter(t => {
      const full = normalizeName(displayName(t));
      return full === name || full.startsWith(name + " ");
    }) : [];
    ownTeacher = matches.length === 1 ? String(matches[0].id ?? matches[0].teacherId) : "";
    teacherSelect.value = ownTeacher || (saved && [...teacherSelect.options].some(o => o.value === saved) ? saved : "");
    teacherSelect.disabled = teachers.length === 0;
    document.querySelector("#apply-teacher").disabled = teachers.length === 0;
    if (!teachers.length) scheduleContent.replaceChildren(create("div", "error-box", "Не удалось загрузить список преподавателей."));
  }

  async function start(profile) {
    profileId = profile?.key || "preview";
    try {
      renderTeachers(await api("/api/schedule/teachers"), profile);
      appliedTeacher = teacherSelect.value;
      onFilterChange();
      if (!document.querySelector("#schedule").hidden) void loadSchedule();
      await loadToday();
    } catch {
      const message = "Не удалось загрузить преподавателей. Можно открыть предмет через каталог групп.";
      scheduleContent.replaceChildren(create("div", "error-box", message));
      todayContent.replaceChildren(create("div", "error-box", message));
    }
  }

  document.addEventListener("visibilitychange", syncLessonClocks);
  window.addEventListener("pageshow", syncLessonClocks);
  syncLessonClocks();

  function moveDay(step, base = selectedDay) {
    const today = toIsoDate(new Date());
    const target = shiftDay(base || today, step);
    selectedDay = target === today ? "" : target;
    void loadToday();
  }
  document.querySelector("#previous-day").onclick = () => moveDay(-1);
  document.querySelector("#next-day").onclick = () => moveDay(1);
  document.querySelector("#current-day").onclick = () => moveDay(0, "");
  document.querySelector("#tomorrow").onclick = () => moveDay(1, "");

  function refreshCalendar() {
    displayedRequest = null;
    if (!document.querySelector("#schedule").hidden) void loadSchedule();
    onFilterChange();
  }

  document.querySelector("#term-form").onsubmit = event => {
    event.preventDefault();
    try {
      saveSpringStart(profileId, termStart.value);
      refreshCalendar();
      termMessage.textContent = "Дата сохранена в этом браузере.";
    } catch {
      termMessage.textContent = "Не удалось сохранить дату. Проверьте доступ к хранилищу браузера.";
    }
  };

  document.querySelector("#apply-teacher").addEventListener("click", () => {
    timetable.clear();
    appliedTeacher = teacherSelect.value;
    if (!ownTeacher) onFilterChange();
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

  function showCalendar() {
    if (teacherSelect.disabled) return;
    void loadSchedule();
  }

  function groupFilter() {
    const teacher = ownTeacher || appliedTeacher;
    const name = [...teacherSelect.options].find(option => option.value === teacher)?.text;
    return {teacher, name, ...semester(toIsoDate(new Date()), startForYear)};
  }

  return {
    start, showCalendar, weekNumber, refreshCalendar, groupFilter,
    showToday() { if (appliedTeacher) void loadToday(); },
  };
}
