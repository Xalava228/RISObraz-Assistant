import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { runReader } from "../src/reader";

for (const replacePicker of [false, true])
  test(
    replacePicker
      ? "Журнал загружается после замены меню предметов"
      : "Карточка дожидается ответа дольше 12 секунд",
    async (t) => {
      t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
      const dom = new JSDOM(
        '<a href="#/gradebook/111">Группа X</a><h1>Журнал группы X</h1><div class="gradebook-layout"><div class="toolbar"><dl class="subject"><dt>Первый</dt><dd><a>Второй</a></dd></dl><div class="gradebook-teacher"><span>Другой преподаватель</span></div></div><div class="gradebook"><div class="viewport"><div class="students"><div class="rowStudent"><span class="name">Тест А</span></div></div><div class="days"><div class="lesson"><div class="head"><div class="date"><span class="day">1</span><span class="month">дек.</span></div></div><div class="mark"><mark>4</mark></div></div></div></div></div></div>',
        { url: "https://prof.obramur.ru/journal/#/gradebook" },
      );
      const doc = dom.window.document;
      t.after(() => {
        Reflect.deleteProperty(globalThis, "document");
        Reflect.deleteProperty(globalThis, "location");
        dom.window.close();
      });
      Object.assign(globalThis, { document: doc, location: doc.location });
      if (replacePicker) {
        const target = doc.querySelector("a[href]")!;
        target.remove();
        const other = doc.createElement("a");
        other.href = "#/gradebook/222";
        other.textContent = "Группа Y";
        doc.body.prepend(other);
        setTimeout(() => doc.body.prepend(target), 400);
      }
      doc.querySelector(".subject dd a")!.addEventListener("click", () => {
        let dt = doc.querySelector(".subject dt")!;
        if (replacePicker) {
          const old = dt.parentElement!;
          old.replaceWith(old.cloneNode(true));
          dt = doc.querySelector(".subject dt")!;
        }
        dt.textContent = "Второй";
        setTimeout(
          () => {
            doc.querySelector(".gradebook-teacher span")!.textContent =
              "Крахмалёв Б.Р.";
            doc.querySelector("mark")!.textContent = "5";
          },
          replacePicker ? 1000 : 16000,
        );
      });
      let outcome: Awaited<ReturnType<typeof runReader>> | undefined,
        error: unknown;
      const finished = runReader({
        kind: "journal",
        group: "гр. X",
        subject: "Второй",
      }).then(
        (x) => {
          outcome = x;
        },
        (e) => {
          error = e;
        },
      );
      for (let i = 0; i < 70 && !outcome && !error; i++) {
        await Promise.resolve();
        await Promise.resolve();
        t.mock.timers.tick(1000);
      }
      await finished;
      assert.ifError(error);
      assert.deepEqual(outcome?.journal?.lessons[0].entries, ["5"]);
    },
  );
