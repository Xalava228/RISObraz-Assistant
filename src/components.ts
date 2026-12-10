import { minutes, type Lesson } from "./model";
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  cls = "",
) {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}
export function button(text: string, click: () => void) {
  const b = el("button", text);
  b.type = "button";
  b.onclick = click;
  return b;
}
const lessonTones = ["blue", "violet", "teal", "amber", "coral"] as const;
export function subjectTone(subject: string) {
  let hash = 0;
  for (const char of subject.normalize("NFKC").toLocaleLowerCase("ru-RU"))
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return lessonTones[hash % lessonTones.length];
}
export function card(
  lesson: Lesson,
  live?: (d: HTMLDetailsElement, body: HTMLElement) => void,
) {
  const d = el("details", "", "card"),
    s = el("summary"),
    time = el("span", lesson.start, "time"),
    title = el("span", "", "subject");
  d.classList.add("tone-" + subjectTone(lesson.title));
  const room =
    lesson.room &&
    (/^ауд[.\s]/i.test(lesson.room) ? lesson.room : "Ауд. " + lesson.room);
  time.append(el("small", lesson.end));
  title.append(
    el("strong", lesson.title),
    el("small", [lesson.group, room].filter(Boolean).join(" · ")),
  );
  const chevron = el("span", "", "chevron");
  chevron.setAttribute("aria-hidden", "true");
  s.append(time, title, chevron);
  d.append(s);
  const body = el("div", "", "body"),
    nav = el("div", "", "tabs"),
    panel = el("div", "", "panel");
  if (live) {
    d.append(body);
    live(d, body);
    return d;
  }
  const sections = [
    "Общее",
    "Студенты",
    "Оценки",
    "Посещаемость",
    "КТП",
    "История",
  ];
  function show(section: string) {
    panel.replaceChildren();
    for (const b of nav.querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b.textContent === section));
    if (section === "Общее") {
      panel.append(
        el("strong", lesson.title),
        el(
          "p",
          lesson.start +
            "–" +
            lesson.end +
            " · " +
            (minutes(lesson.end) - minutes(lesson.start)) +
            " мин · " +
            lesson.group +
            " · " +
            room,
        ),
      );
      return;
    }
    if (section === "История") {
      panel.textContent = "История занятий недоступна.";
      return;
    }
    if (!lesson.students) {
      panel.textContent =
        "Связь этого занятия с журналом пока не подтверждена. Выберите группу в каталоге журналов.";
      const link = el("a", "Открыть журналы групп");
      link.href = "/journal/#/gradebook";
      panel.append(el("br"), link);
      return;
    }
    if (section === "КТП") {
      panel.append(
        el("small", "Тема демонстрационного занятия"),
        el("strong", lesson.topic),
      );
      return;
    }
    const list = el("div");
    const people = lesson.students;
    const redraw = (query: string) => {
      list.replaceChildren();
      for (const student of people.filter((p) =>
        p.name.toLowerCase().includes(query.trim().toLowerCase()),
      )) {
        const row = el("div", "", "row");
        row.append(el("span", student.name));
        if (section !== "Студенты")
          row.append(
            el("b", section === "Оценки" ? student.grade : student.attendance),
          );
        list.append(row);
      }
      if (!list.childElementCount) list.textContent = "Совпадений нет.";
    };
    if (section === "Студенты") {
      const search = el("input");
      search.type = "search";
      search.placeholder = "Поиск по списку";
      search.setAttribute("aria-label", "Поиск студентов");
      search.oninput = () => redraw(search.value);
      panel.append(search);
    }
    redraw("");
    panel.append(list);
  }
  for (const section of sections)
    nav.append(button(section, () => show(section)));
  body.append(nav, panel);
  d.append(body);
  show("Общее");
  return d;
}
