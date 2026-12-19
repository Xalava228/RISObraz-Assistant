import { create, displayName } from "./ui.js";
import { attendanceOptions, absenceClass, isAttendanceKey, plainKey } from "./attendance.js";
import { day } from "./ktp-slots.js";

// One session covers one lesson and one assignment. Bind the student at keydown,
// never by looking up the cursor after the previous network request returns.
export function openGradeList({students, lessons, labels, student, lesson, context, grades,
  taskTitle, gradeClass, available, cell, save}) {
  const dialog = create("dialog", "grade-dialog grade-list");
  dialog.setAttribute("aria-label", "Ввод по списку");
  const heading = create("div", "list-heading");
  const close = create("button", "secondary-button", "Закрыть");
  heading.append(create("h2", "", "Ввод по списку"), close);
  const fields = create("div", "list-fields");
  const dates = create("select");
  dates.setAttribute("aria-label", "Занятие для ввода по списку");
  const tasks = create("select");
  tasks.setAttribute("aria-label", "Задание для ввода по списку");
  const locked = create("div", "list-locked");
  locked.hidden = true;
  fields.append(dates, tasks, locked);
  const hint = create("div", "list-hint");
  hint.setAttribute("aria-live", "polite");
  const list = create("div", "list-students");
  const pad = create("div", "list-pad");
  const reasons = create("div", "list-reasons");
  reasons.hidden = true;
  const status = create("div", "list-result");
  status.setAttribute("role", "status");
  dialog.append(heading, fields, hint, list, pad, reasons, status);

  const choices = lessons.filter(l => l.id && (context.attendance || l.tasks?.length));
  const matching = lessons.filter(l => day(l) === context.pairDate);
  const initial = lesson || (context.pairDate
    ? (matching.length === 1 && choices.includes(matching[0]) ? matching[0] : null)
    : (choices.length === 1 ? choices[0] : null));
  dates.append(new Option(choices.length ? "Выберите занятие" : "Нет доступных занятий", ""));
  for (const l of choices) {
    const index = lessons.indexOf(l);
    const title = l.topic || l.name || (choices.length > 1 && taskTitle(l.tasks?.[0]));
    dates.append(new Option([labels[index], title].filter(Boolean).join(" · "), String(index)));
  }
  dates.value = initial ? String(lessons.indexOf(initial)) : "";
  dates.disabled = !choices.length;

  let column, task, cursor;
  let rows = [];
  let saved = 0;
  let failed = false;
  let journal;
  const queue = [];
  const gradeKeys = [];
  if (context.editable) {
    for (const [digit, value] of grades) {
      const key = create("button", gradeClass(value), digit);
      key.onclick = () => putGrade(digit);
      gradeKeys.push(key);
      pad.append(key);
    }
  }
  const absence = create("button", "absence-badge", "НБ");
  absence.setAttribute("aria-expanded", "false");
  absence.onclick = () => showReasons(true);
  if (context.attendance) pad.append(absence);
  const skip = create("button", "quiet-button", "Пропустить");
  skip.onclick = () => move(1);
  pad.append(skip);

  for (const option of attendanceOptions) {
    const key = create("button", absenceClass(option.value));
    key.title = option.label;
    key.setAttribute("aria-label", option.key + " — " + option.label);
    key.append(create("kbd", "", option.key), option.code);
    key.onclick = () => putAbsence(option);
    reasons.append(key);
  }
  const back = create("button", "quiet-button", "Назад");
  back.onclick = () => showReasons(false);
  reasons.append(back);

  function chooseLesson() {
    column = dates.value === "" ? null : lessons[Number(dates.value)];
    const assignments = context.editable ? column?.tasks || [] : [];
    tasks.replaceChildren();
    if (assignments.length > 1) tasks.append(new Option("Выберите задание", ""));
    for (const assignment of assignments) {
      tasks.append(new Option(taskTitle(assignment) || "Задание №" + assignment.id, String(assignment.id)));
    }
    if (context.attendance) tasks.append(new Option("Только посещаемость", "attendance"));
    tasks.hidden = !column;
    tasks.disabled = tasks.options.length < 2;
    draw();
  }

  function draw() {
    reasons.hidden = true;
    list.inert = false;
    absence.setAttribute("aria-expanded", "false");
    task = column?.tasks?.find(t => String(t.id) === tasks.value);
    const ready = column && (task || tasks.value === "attendance");
    list.replaceChildren();
    rows = [];
    pad.hidden = list.hidden = !ready;
    if (!ready) {
      hint.textContent = !choices.length ? "Сначала создайте занятие или задание в журнале."
        : !column ? "Выберите дату и пару." : "У пары несколько заданий. Выберите нужное.";
      (column ? tasks : dates).focus();
      return;
    }
    for (const person of students) {
      const rights = cell(person, column, task);
      const button = create("button", "list-row");
      button.tabIndex = -1;
      const badge = create("span", "mark-badge " + rights.style, rights.text || "—");
      const note = create("small");
      button.disabled = !available(person, column) || !(task ? rights.grade : rights.attendance);
      if (button.disabled && !rights.text) note.textContent = "Недоступно";
      button.append(create("span", "list-number", String(person.number || rows.length + 1)),
        create("span", "list-name", displayName(person)), note, badge);
      const row = {person, button, badge, note, ...rights};
      button.onclick = () => select(row);
      list.append(button);
      rows.push(row);
    }
    const start = student ? rows.find(r => r.person === student) : rows.find(r => !r.button.disabled);
    if (start?.button.disabled) {
      select(null);
      hint.textContent = displayName(student) + " · ячейка занята или недоступна. Выберите другую строку.";
      start.button.scrollIntoView({block: "nearest"});
    } else select(start);
  }
  dates.onchange = chooseLesson;
  tasks.onchange = draw;

  function select(row) {
    cursor?.button.removeAttribute("aria-current");
    if (cursor) cursor.button.tabIndex = -1;
    cursor = row;
    for (const key of gradeKeys) {
      key.hidden = !task;
      key.disabled = !row?.grade;
    }
    absence.disabled = !row?.attendance;
    skip.disabled = !row;
    if (!row) {
      hint.textContent = "До конца списка больше нет пустых ячеек.";
      for (const other of rows) if (!other.button.disabled) other.button.tabIndex = 0;
      return;
    }
    row.button.setAttribute("aria-current", "true");
    row.button.tabIndex = 0;
    hint.replaceChildren(create("strong", "", displayName(row.person)),
      create("span", "", [task && "2–5 — оценка", row.attendance && "Н или N — НБ", "сразу в журнал"].filter(Boolean).join(" · ")));
    row.button.focus({preventScroll: true});
    row.button.scrollIntoView({block: "nearest"});
  }

  function move(step) {
    if (!cursor) return;
    for (let i = rows.indexOf(cursor) + step; i >= 0 && i < rows.length; i += step) {
      if (!rows[i].button.disabled) return select(rows[i]);
    }
    if (step > 0) select(null);
  }

  function showReasons(open) {
    if (!cursor?.attendance) return;
    pad.hidden = open;
    list.inert = open;
    reasons.hidden = !open;
    absence.setAttribute("aria-expanded", String(open));
    if (open) {
      hint.lastElementChild.textContent = "1 — без уважительной причины · 2 — уважительная · 3 — болел · 4 — опоздал";
      reasons.firstElementChild.focus({preventScroll: true});
    } else select(cursor);
  }

  function putGrade(digit) {
    if (cursor?.grade) enqueue("grade", grades.get(digit), digit, gradeClass(digit));
  }
  function putAbsence(option) {
    if (!cursor?.attendance || reasons.hidden) return;
    showReasons(false);
    enqueue("attendance", option.value, option.code, absenceClass(option.value));
  }

  function enqueue(kind, value, label, style) {
    if (!cursor || cursor.button.disabled || failed || !context.current() || !dialog.open) return;
    close.disabled = true;
    if (locked.hidden) {
      dates.hidden = tasks.hidden = true;
      locked.textContent = labels[lessons.indexOf(column)] + " · " + tasks.selectedOptions[0].textContent;
      locked.hidden = false;
    }
    const row = cursor;
    row.button.disabled = true;
    row.badge.className = "mark-badge " + style;
    row.badge.textContent = label;
    row.note.textContent = "В очереди";
    queue.push({row, kind, value});
    move(1);
    progress();
    if (queue.length === 1) void drain();
  }

  function progress() {
    status.classList.toggle("confirmed", !queue.length);
    status.textContent = "Сохранено " + saved + (queue.length ? " · в очереди " + queue.length : " · все записи подтверждены");
  }

  async function drain() {
    while (queue.length && dialog.open) {
      const {row, kind, value} = queue[0];
      row.note.textContent = "Сохраняем";
      try {
        if (!context.current()) throw Error("Открыт другой журнал. Проверьте последние записи.");
        // Intermediate saves are verified individually. Only the last needs the full table.
        journal = await save(row.person, column, task, value, kind, queue.length > 1);
        if (!dialog.open) return;
        // A verified response can omit its journal. In that case refresh on close.
        if (journal) {
          const updated = journal.lessons?.find(l => l.id === column.id && day(l) === day(column));
          const set = updated?.markSets?.[row.person.id];
          const recorded = kind === "attendance" ? set?.absenceType : set?.marks?.[task.id]?.value;
          if (recorded !== value) throw Error("Полученный журнал не подтверждает отметку.");
        }
      } catch (error) {
        if (!dialog.open) return;
        failed = true;
        cursor?.button.removeAttribute("aria-current");
        cursor = null;
        list.inert = false;
        for (const other of rows) other.button.disabled = true;
        pad.hidden = reasons.hidden = true;
        for (const entry of queue) {
          entry.row.button.classList.add("list-unsaved");
          entry.row.note.textContent = entry.row === row ? "Проверить" : "Не отправлено";
        }
        hint.textContent = "Сохранено " + saved + " · не отправлено " + (queue.length - 1);
        status.classList.add("error");
        status.textContent = "Ввод остановлен. " + displayName(row.person) + " · " + error.message;
        close.disabled = false;
        close.textContent = "Перечитать журнал";
        close.focus({preventScroll: true});
        row.button.scrollIntoView({block: "nearest"});
        return;
      }
      queue.shift();
      saved++;
      row.note.textContent = "Сохранено";
      row.button.classList.add("list-saved");
      progress();
    }
    close.disabled = false;
  }

  dialog.onkeydown = event => {
    if (!cursor || failed || !plainKey(event) || event.target.closest("select") || event.target === close) return;
    if (event.target.matches(".list-row") && event.target !== cursor.button) return;
    if (!reasons.hidden) {
      const option = attendanceOptions.find(item => item.key === event.key);
      if (option) putAbsence(option);
      else if (event.key === "Escape") showReasons(false);
      else return;
    } else if (isAttendanceKey(event)) showReasons(true);
    else if (grades.has(event.key)) putGrade(event.key);
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") move(event.key === "ArrowDown" ? 1 : -1);
    else return;
    event.preventDefault();
  };
  dialog.oncancel = event => {
    if (close.disabled || !reasons.hidden) event.preventDefault();
    if (!reasons.hidden) showReasons(false);
  };
  const resize = new ResizeObserver(() => cursor?.button.scrollIntoView({block: "nearest"}));
  resize.observe(list);
  close.onclick = () => dialog.close();
  dialog.onclose = () => {
    resize.disconnect();
    dialog.remove();
    if (context.current() && (saved || failed)) void context.refresh(null, failed ? null : journal);
  };
  document.body.append(dialog);
  dialog.showModal();
  chooseLesson();
}
