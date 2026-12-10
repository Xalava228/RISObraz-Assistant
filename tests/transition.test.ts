import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { journalDate } from "../src/matrix";
import { prepare } from "../src/native";
import { journalMatches, selectJournal } from "../src/select-journal";
import { groupKey, ownSubject } from "../src/teacher";

const url = "https://prof.obramur.ru/journal/#/gradebook/111";
const students =
  '<div class="students"><div class="rowStudent"><span class="name">Тест А</span></div></div>';
function column(date = "1 дек.", mark = "4", click = false) {
  const [day, month] = date.split(" ");
  return (
    '<div class="lesson"><div class="head"' +
    (click ? ' x-ng-click="selectLesson(lesson)"' : "") +
    '><div class="date"><span class="day">' +
    day +
    '</span><span class="month">' +
    month +
    '</span></div></div><div class="mark"><mark>' +
    mark +
    "</mark></div></div>"
  );
}
function journal(options: string, columns = column()) {
  return (
    '<h1>Журнал группы X</h1><div class="gradebook-layout"><div class="toolbar"><dl class="subject"><dt>Первый</dt><dd>' +
    options +
    '</dd></dl><div class="gradebook-teacher"><span>Крахмалёв Б.Р.</span></div></div><div class="gradebook"><div class="viewport">' +
    students +
    '<div class="days">' +
    columns +
    "</div></div></div></div>"
  );
}
function setup(html: string) {
  return new JSDOM(html, { url }).window.document;
}

test("Группа с подгруппой сопоставляется с журналом группы", () => {
  assert.equal(groupKey("Журнал группы X (1 подгруппа)"), "x");
  assert.equal(groupKey("гр. X 2 п/г"), "x");
  assert.equal(groupKey("X-1"), "x-1");
});

test("Текущая дисциплина не подменяется первой из списка", () => {
  assert.equal(ownSubject(["Первый", "Второй"], "Третий"), undefined);
  assert.equal(ownSubject(["Первый"], "Третий"), "Первый");
  assert.equal(ownSubject(["Первый", "Второй"], "второй"), "Второй");
});

test("Итоговая проверка журнала учитывает подгруппу", () => {
  const doc = setup(journal("<a>Демо-предмет (1 подгруппа)</a>"));
  doc.querySelector(".subject dt")!.textContent = "Демо-предмет (1 подгруппа)";
  assert.equal(
    journalMatches(doc, "гр. X (2 подгруппа)", "Демо-предмет"),
    false,
  );
  assert.equal(
    journalMatches(doc, "гр. X (1 подгруппа)", "Демо-предмет"),
    true,
  );
  assert.equal(journalMatches(doc, "гр. X", "Демо-предмет"), true);
});

test("Обозначение /2 подгр. в расписании соответствует второй подгруппе журнала", async () => {
  const doc = setup(
    journal("<a>Дизайн (1 подгруппа)</a><a>Дизайн (2 подгруппа)</a>"),
  );
  for (const a of doc.querySelectorAll<HTMLElement>(".subject dd a"))
    a.onclick = () => {
      doc.querySelector(".subject dt")!.textContent = a.textContent;
      doc.querySelector("mark")!.textContent = "2";
    };
  await selectJournal(doc, "гр.  X", "Дизайн/2 подгр.", () => true);
  assert.equal(
    doc.querySelector(".subject dt")!.textContent,
    "Дизайн (2 подгруппа)",
  );
  assert.ok(journalMatches(doc, "гр. X", "Дизайн/2 подгр."));
  assert.equal(journalMatches(doc, "гр. X", "Дизайн/1 подгр."), false);
});

test("Дата пары сопоставляется с колонкой журнала", () => {
  const lessons = [{ date: "1 дек." }, { date: "2 дек." }];
  assert.equal(journalDate("2026-12-01", lessons), "1 дек.");
  assert.equal(journalDate("2026-12-03", lessons), undefined);
  assert.equal(
    journalDate("2026-12-01", [{ date: "1 дек." }, { date: "1 дек." }]),
    "1 дек.",
  );
  assert.equal(journalDate(undefined, lessons), undefined);
});

test("Смена предмета не читает старую таблицу после замены узла", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const doc = setup(journal("<a>Второй</a>"));
  doc.querySelector(".subject dd a")!.addEventListener("click", () => {
    doc.querySelector(".subject dt")!.textContent = "Второй";
    const gradebook = doc.querySelector(".gradebook")!;
    gradebook.replaceWith(gradebook.cloneNode(true));
    setTimeout(() => {
      doc.querySelector("mark")!.textContent = "5";
    }, 1000);
  });
  let error: unknown,
    done = false;
  const work = selectJournal(doc, "Журнал группы X", "Второй", () => true).then(
    () => {
      done = true;
    },
    (e) => {
      error = e;
      done = true;
    },
  );
  for (let i = 0; i < 60 && !done; i++) {
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(110);
  }
  assert.ok(done, "Переход должен завершиться");
  await work;
  assert.ifError(error);
  assert.equal(doc.querySelector("mark")!.textContent, "5");
});

test("Меню предметов может обновиться после первого показа", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const doc = setup(journal("<a>Другой предмет</a>"));
  setTimeout(() => {
    const a = doc.createElement("a");
    a.textContent = "Демо-предмет";
    a.addEventListener("click", () => {
      doc.querySelector(".subject dt")!.textContent = "Демо-предмет";
      doc.querySelector("mark")!.textContent = "5";
    });
    doc.querySelector(".subject dd")!.append(a);
  }, 500);
  let error: unknown,
    done = false;
  const work = selectJournal(
    doc,
    "Журнал группы X",
    "Демо-предмет",
    () => true,
  ).then(
    () => {
      done = true;
    },
    (e) => {
      error = e;
      done = true;
    },
  );
  for (let i = 0; i < 60 && !done; i++) {
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(110);
  }
  assert.ok(done, "Переход должен дождаться обновления меню");
  await work;
  assert.ifError(error);
  assert.equal(doc.querySelector(".subject dt")!.textContent, "Демо-предмет");
  assert.equal(doc.querySelector("mark")!.textContent, "5");
});

test("Несколько подгрупп предмета требуют уточнения", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const doc = setup(
    journal(
      "<a>Демо-предмет (1 подгруппа)</a><a>Демо-предмет (2 подгруппа)</a>",
    ),
  );
  let error: Error | undefined,
    done = false;
  const work = selectJournal(
    doc,
    "Журнал группы X",
    "Демо-предмет",
    () => true,
  ).then(
    () => {
      done = true;
    },
    (e) => {
      error = e;
      done = true;
    },
  );
  for (let i = 0; i < 500 && !done; i++) {
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(110);
  }
  assert.ok(done, "Неоднозначность должна разрешаться ошибкой");
  await work;
  assert.ok(error);
  assert.match(error!.message, /несколько вариантов/);
  assert.match(error!.message, /Уточните подгруппу/);
});

test("Единственная подгруппа предмета выбирается явно", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const doc = setup(journal("<a>Демо-предмет (1 подгруппа)</a>"));
  doc.querySelector(".subject dd a")!.addEventListener("click", () => {
    doc.querySelector(".subject dt")!.textContent =
      "Демо-предмет (1 подгруппа)";
    doc.querySelector("mark")!.textContent = "5";
  });
  let error: unknown,
    done = false;
  const work = selectJournal(
    doc,
    "Журнал группы X",
    "Демо-предмет",
    () => true,
  ).then(
    () => {
      done = true;
    },
    (e) => {
      error = e;
      done = true;
    },
  );
  for (let i = 0; i < 60 && !done; i++) {
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(110);
  }
  assert.ok(done, "Переход должен завершиться");
  await work;
  assert.ifError(error);
  assert.equal(
    doc.querySelector(".subject dt")!.textContent,
    "Демо-предмет (1 подгруппа)",
  );
});

test("Подгруппа из расписания выбирает соответствующий предмет", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const doc = setup(
    journal(
      "<a>Демо-предмет (1 подгруппа)</a><a>Демо-предмет (2 подгруппа)</a>",
    ),
  );
  const choices = [...doc.querySelectorAll<HTMLAnchorElement>(".subject dd a")];
  for (const choice of choices)
    choice.addEventListener("click", () => {
      choice.dataset.clicked = "1";
      doc.querySelector(".subject dt")!.textContent = choice.textContent;
      doc.querySelector("mark")!.textContent = "5";
    });
  let error: unknown,
    done = false;
  const work = selectJournal(
    doc,
    "гр. X (2 подгруппа)",
    "Демо-предмет",
    () => true,
  ).then(
    () => {
      done = true;
    },
    (e) => {
      error = e;
      done = true;
    },
  );
  for (let i = 0; i < 60 && !done; i++) {
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(110);
  }
  assert.ok(done, "Переход должен завершиться");
  await work;
  assert.ifError(error);
  assert.equal(choices[0].dataset.clicked, undefined);
  assert.equal(choices[1].dataset.clicked, "1");
  assert.equal(
    doc.querySelector(".subject dt")!.textContent,
    "Демо-предмет (2 подгруппа)",
  );
});

test("Несовпадающая подгруппа не выбирается молча", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const doc = setup(journal("<a>Демо-предмет (1 подгруппа)</a>"));
  const choice = doc.querySelector<HTMLAnchorElement>(".subject dd a")!;
  choice.addEventListener("click", () => {
    choice.dataset.clicked = "1";
    doc.querySelector(".subject dt")!.textContent = choice.textContent;
    doc.querySelector("mark")!.textContent = "5";
  });
  let error: Error | undefined,
    done = false;
  const work = selectJournal(
    doc,
    "гр. X (2 подгруппа)",
    "Демо-предмет",
    () => true,
  ).then(
    () => {
      done = true;
    },
    (e) => {
      error = e;
      done = true;
    },
  );
  for (let i = 0; i < 500 && !done; i++) {
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(110);
  }
  assert.ok(done, "Несовпадение подгруппы должно разрешаться ошибкой");
  await work;
  assert.ok(error);
  assert.match(error!.message, /для подгруппы 2/);
  assert.equal(choice.dataset.clicked, undefined);
});

function native(heads: string) {
  const dom = new JSDOM(
    '<h1>Журнал группы X</h1><div class="gradebook-layout"><div class="toolbar"><dl class="subject"><dt>Демо-предмет</dt><dd></dd></dl><div class="gradebook-teacher"><span>Крахмалёв Б.Р.</span></div></div><div class="gradebook"><div class="viewport">' +
      students +
      '<div class="days">' +
      heads +
      "</div></div></div></div>",
    { url },
  );
  return dom.window.document;
}
const context = {
  group: "Журнал группы X",
  subject: "Демо-предмет",
  path: "/journal/#/gradebook/111",
};

test("Одна пара за дату открывается в штатном журнале", async () => {
  const doc = native(column("1 дек.", "4", true));
  const head = doc.querySelector<HTMLElement>(".head")!;
  head.addEventListener("click", () => {
    head.dataset.opened = "1";
  });
  const notice = await prepare(doc, context, { date: "1 дек." }, () => true);
  assert.equal(notice, "");
  assert.equal(head.dataset.opened, "1");
});

test("Две пары за одну дату не выбираются молча", async () => {
  const doc = native(column("1 дек.", "4", true) + column("1 дек.", "5", true));
  const heads = [...doc.querySelectorAll<HTMLElement>(".head")];
  for (const head of heads)
    head.addEventListener("click", () => {
      head.dataset.opened = "1";
    });
  const notice = await prepare(doc, context, { date: "1 дек." }, () => true);
  assert.match(notice, /несколько пар/);
  assert.match(notice, /2/);
  assert.ok(heads.every((head) => !head.dataset.opened));
});

test("Отсутствующая дата объясняется без выбора первой пары", async () => {
  const doc = native(column("1 дек.", "4", true));
  const head = doc.querySelector<HTMLElement>(".head")!;
  head.addEventListener("click", () => {
    head.dataset.opened = "1";
  });
  const notice = await prepare(doc, context, { date: "2 дек." }, () => true);
  assert.match(notice, /нет пары/);
  assert.ok(!head.dataset.opened);
});

test("При одинаковых именах выбор строки остаётся преподавателю", async () => {
  const doc = native(column("1 дек.", "4", true));
  const row = doc.querySelector(".rowStudent")!;
  row.after(row.cloneNode(true));
  const cell = doc.querySelector(".lesson > .mark")!;
  cell.after(cell.cloneNode(true));
  const notice = await prepare(
    doc,
    context,
    { date: "1 дек.", student: "Тест А" },
    () => true,
  );
  assert.match(notice, /строку студента вручную/);
  assert.equal(doc.querySelectorAll(".lesson > .mark[tabindex]").length, 0);
});
