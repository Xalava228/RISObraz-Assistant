import { el, button } from "./components";
import { groupKey, norm } from "./teacher";
import { until } from "./wait";
import { openSection, selectTopic, topicSelector, topicNumber } from "./ktp";
import { selectJournal } from "./select-journal";
export interface JournalContext {
  group: string;
  subject: string;
  path: string;
}
export interface Target {
  date?: string;
  topic?: string;
  student?: string;
}
export async function prepare(
  doc: Document,
  ctx: JournalContext,
  target: Target,
  alive: () => boolean,
) {
  const matching = () =>
    alive() &&
    doc.location.pathname + doc.location.hash === ctx.path &&
    groupKey(doc.querySelector("h1")?.textContent || "") ===
      groupKey(ctx.group);
  await selectJournal(doc, ctx.group, ctx.subject, matching);
  if (!matching()) throw Error("Журнал изменился.");
  let notice = "Выберите дату занятия в штатном журнале.";
  if (target.date) {
    const heads = [
      ...doc.querySelectorAll<HTMLElement>(".days > .lesson > .head"),
    ].filter(
      (h) =>
        norm(
          [
            h.querySelector(".day")?.textContent,
            h.querySelector(".month")?.textContent,
          ].join(" "),
        ) === norm(target.date!),
    );
    if (heads.length > 1)
      notice =
        "В журнале несколько пар за " +
        target.date +
        " (" +
        heads.length +
        "). Выберите нужную вручную.";
    else if (
      heads.length === 1 &&
      heads[0].getAttribute("x-ng-click") === "selectLesson(lesson)"
    ) {
      heads[0].click();
      notice = "";
      if (target.student) {
        const grid = heads[0].closest(".viewport");
        const rows = Array.from(
          grid?.querySelectorAll(":scope > .students > .rowStudent") || [],
        );
        const matches = rows.filter(
          (row) =>
            norm(row.querySelector(".name")?.textContent || "") ===
            norm(target.student!),
        );
        const cells =
          heads[0].parentElement?.querySelectorAll<HTMLElement>(
            ":scope > .mark",
          );
        if (matches.length === 1 && cells?.length === rows.length) {
          const cell = cells[rows.indexOf(matches[0])];
          cell.style.outline = "3px solid #19716b";
          cell.style.outlineOffset = "-3px";
          cell.tabIndex = -1;
          const win = doc.defaultView;
          win?.requestAnimationFrame?.(() => {
            if (alive()) {
              cell.scrollIntoView({ block: "center", inline: "center" });
              cell.focus({ preventScroll: true });
            }
          });
          notice =
            "Выберите отметку в выделенной ячейке · " +
            target.student +
            " · " +
            target.date;
        } else notice = "Выберите строку студента вручную в журнале.";
      }
    } else if (heads.length === 1)
      notice =
        "Пара за " +
        target.date +
        " не открывается автоматически. Выберите её вручную.";
    else
      notice =
        "В журнале нет пары за " + target.date + ". Выберите занятие вручную.";
  }
  if (target.topic) {
    openSection(doc, "Темы КТП");
    await until(
      () =>
        !matching() ||
        Array.from(
          doc.querySelectorAll<HTMLOptionElement>(topicSelector + " option"),
        ).some((o) => topicNumber(o.text) === target.topic) ||
        undefined,
      12000,
      () => "Тема не появилась в штатном списке КТП.",
    );
    if (!matching()) throw Error("Журнал изменился.");
    selectTopic(doc, target.topic);
  }
  return notice;
}
export function nativePanel(
  ctx: JournalContext,
  target: Target = {},
  refresh: () => void = () => {},
) {
  const area = el("section", "", "native-panel"),
    hint = el("p", "Открывается штатный журнал…"),
    frame = el("iframe");
  frame.title = "Журнал RISОбраз · " + ctx.group + " · " + ctx.subject;
  frame.hidden = true;
  let timer: number | undefined;
  const close = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    area.remove();
    refresh();
  };
  area.append(hint, button("Закрыть журнал", close));
  const valid = /^\/journal\/#\/gradebook\/\d+$/.test(ctx.path);
  const fallback = (text: string) => {
    const a = el("a", text);
    a.href =
      "https://prof.obramur.ru" + (valid ? ctx.path : "/journal/#/gradebook");
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  };
  if (!valid) {
    hint.textContent =
      "Адрес журнала не подтверждён. Откройте журнал группы вручную.";
    area.append(fallback("Открыть журналы групп в отдельной вкладке"));
    return { area, close };
  }
  area.append(frame);
  let fallbackShown = false;

  const showFrame = () => {
    frame.hidden = false;
  };
  const showFallback = (text: string) => {
    hint.textContent = text;
    if (fallbackShown) return;
    fallbackShown = true;
    area.append(fallback("Открыть журнал группы в отдельной вкладке"));
  };
  let attempt = 0;
  const startTimer = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      showFallback(
        "Штатный журнал загружается дольше обычного. Если он не появился, откройте его в отдельной вкладке.",
      );
    }, 18000);
  };
  startTimer();
  frame.onload = async () => {
    if (!area.isConnected) return;
    const id = ++attempt;
    frame.hidden = true;

    startTimer();
    try {
      const doc = frame.contentDocument;
      if (!doc) throw Error();
      const msg = await prepare(
        doc,
        ctx,
        target,
        () => area.isConnected && frame.contentDocument === doc,
      );
      if (!area.isConnected || id !== attempt) return;
      showFrame();
      area.querySelector("a[target=_blank]")?.remove();
      fallbackShown = false;
      hint.textContent =
        msg || "Изменения подтверждаются в штатном журнале RISОбраз.";
    } catch {
      if (!area.isConnected || id !== attempt) return;
      frame.hidden = true;
      showFallback(
        "Не удалось автоматически выбрать предмет и дату. Откройте оригинал и проверьте группу и предмет.",
      );
    } finally {
      if (id === attempt) window.clearTimeout(timer);
    }
  };
  frame.src = "https://prof.obramur.ru" + ctx.path;
  return { area, close };
}
