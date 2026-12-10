import { button, el } from "./components";
import { readJournal } from "./journal-data";
import type { Topic } from "./ktp";
import { selectJournal } from "./select-journal";
import { request } from "./reader";
import { until } from "./wait";
import { checkJournal, type Activity } from "./quick-source";
import { gradeDraft, topicDraft } from "./quick-draft";
import { confirmDate, field, visible } from "./quick-fields";

type Journal = ReturnType<typeof readJournal>;
export type QuickTarget =
  { student: string; date: string } | { topic: Topic; date?: string };
function before(data: Journal, date: string, student?: string) {
  const columns = data.lessons.filter((c) => c.date === date);
  if (columns.length !== 1)
    throw Error("Для этой даты требуется выбор пары в штатном журнале.");
  if (!student) return JSON.stringify([columns[0].type, columns[0].topic]);
  const rows = data.names.flatMap((n, i) => (n === student ? [i] : []));
  if (rows.length !== 1) throw Error("Строка студента неоднозначна.");
  return columns[0].entries[rows[0]];
}

export function quickEditor(
  data: Journal,
  target: QuickTarget,
  signal: AbortSignal,
  lessonISO: string | undefined,
  openNative: (date?: string) => void,
  onClose: (reread: boolean, notice?: string) => void,
) {
  const area = el("section", "", "quick-editor"),
    fields = el("div", "", "quick-fields"),
    message = el("p", "", "quick-status"),
    tools = el("div", "", "tabs");
  message.setAttribute("role", "status");
  const title = el(
    "strong",
    "student" in target
      ? target.student
      : "Тема " + target.topic.code + " · " + target.topic.title,
  );
  let date = target.date,
    activity: Activity | undefined,
    busy = false,
    committed = false,
    disposed = false,
    dirty = false,
    reread = false;
  const full = button("Открыть в штатном журнале", () => {
    if (busy) return;
    if (dirty && !committed && full.textContent !== "Открыть без черновика") {
      message.textContent = "В карточке есть несохранённые изменения.";
      full.textContent = "Открыть без черновика";
      return;
    }
    disposed = true;
    openNative(date);
  });
  const close = button("Закрыть быстрый ввод", () => {
    if (busy) return;
    if (dirty && !committed && close.textContent !== "Удалить черновик") {
      message.textContent = "В карточке есть несохранённые изменения.";
      close.textContent = "Удалить черновик";
      return;
    }
    disposed = true;
    onClose(reread);
  });
  tools.append(full, close);
  area.append(title, fields, message, tools);
  function alive() {
    if (disposed || signal.aborted || !area.isConnected)
      throw Error("Карточка закрыта.");
    return true;
  }
  function lock(value: boolean) {
    busy = value;
    full.disabled = close.disabled = value;
    fields.inert = value;
  }
  async function start() {
    if (!date) return;
    const chosenDate = date;
    const student = "student" in target ? target.student : undefined;
    const chosenActivity = activity;
    let frame: HTMLIFrameElement | undefined;
    try {
      const expected = before(data, chosenDate, student);
      if (!/^\/journal\/#\/gradebook\/\d+$/.test(data.path))
        throw Error("Адрес журнала не подтверждён.");
      fields.replaceChildren();
      message.textContent = "Открываются поля занятия…";
      frame = el("iframe", "", "quick-bridge");
      frame.title = "Подключение к журналу RISОбраз";
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      const bridge = frame;
      let loaded = false;
      frame.onload = () => {
        loaded = true;
      };
      frame.src = "https://prof.obramur.ru" + data.path;
      area.append(frame);
      const doc = await until(
        () => {
          alive();
          const d = bridge.contentDocument;
          return loaded &&
            d &&
            d.location.pathname + d.location.hash === data.path
            ? d
            : undefined;
        },
        25000,
        () => "Портал не открыл журнал внутри карточки.",
      );
      const active = () => {
        alive();
        if (
          bridge.contentDocument !== doc ||
          doc.location.pathname + doc.location.hash !== data.path
        )
          throw Error("Журнал был закрыт или перенаправлен.");
        return true;
      };
      await selectJournal(doc, data.group, data.subject, active);
      const guard = () => {
        active();
        checkJournal(doc, data);
      };
      guard();
      const sameBefore = (fresh: Journal) =>
        fresh.path === data.path &&
        fresh.group === data.group &&
        fresh.subject === data.subject &&
        before(fresh, chosenDate, student) === expected;
      if (!sameBefore(readJournal(doc)))
        throw Error(
          "Данные занятия изменились. Закройте быстрый ввод и сверьте журнал.",
        );
      const iso = target.date === chosenDate ? lessonISO : undefined;
      const readEntry = () =>
        request(
          {
            kind: "entry",
            path: data.path,
            group: data.group,
            subject: data.subject,
            date: chosenDate,
            student,
            iso,
          },
          signal,
        );
      const save = button(
        student ? "Сохранить отметки" : "Выдать тему",
        submit,
      );
      function changed() {
        dirty = draft.canSave();
        save.disabled = busy || committed || !dirty;
        full.textContent = "Открыть в штатном журнале";
      }
      const ctx = { doc, date: chosenDate, fields, guard, changed };
      if ("topic" in target && !chosenActivity)
        throw Error("Выберите работу из темы КТП.");
      const draft =
        "student" in target
          ? await gradeDraft(ctx, target.student)
          : await topicDraft(ctx, target.topic, chosenActivity!);
      const { form } = draft;
      const submitButton = form.querySelector<HTMLButtonElement>(
        "button[type=submit]",
      );
      if (!submitButton || !visible(submitButton))
        throw Error("Сохранение недоступно для этого занятия.");
      const when = confirmDate(form, chosenDate, iso);
      title.textContent = [
        data.group,
        data.subject,
        "student" in target ? target.student : "Тема " + target.topic.code,
        when,
      ].join(" · ");
      fields.append(save);
      changed();
      message.textContent = "";
      async function submit() {
        if (busy || committed || !draft.canSave()) return;
        reread = true;
        lock(true);
        message.textContent = "Сверяю данные занятия…";
        let sent = false;
        try {
          await navigator.locks.request(
            "risobraz-edit/" + data.path + "/" + chosenDate,
            { ifAvailable: true },
            async (held) => {
              if (!held)
                throw Error(
                  "В другой карточке уже сохраняется это занятие. Дождитесь окончания и повторите.",
                );
              if (!navigator.onLine) throw Error("Нет соединения с порталом.");
              const fresh = await readEntry();
              guard();
              if (
                !draft.matchesInitial(fresh) ||
                !sameBefore(readJournal(doc)) ||
                !draft.current()
              )
                throw Error(
                  "Журнал изменился. Закройте быстрый ввод и проверьте данные заново.",
                );
              confirmDate(form, chosenDate, iso);
              if (
                !submitButton?.isConnected ||
                submitButton.disabled ||
                !visible(submitButton)
              )
                throw Error("Портал пока не разрешает сохранение.");
              const matchesSaved = draft.snapshot();
              sent = committed = true;
              message.textContent = "Сохраняется в RISОбраз…";
              submitButton.click();
              await until(
                () => {
                  active();
                  if (!form.isConnected) return true;
                  const err = Array.from(
                    form.querySelectorAll<HTMLElement>(".msg.error"),
                  ).find(visible);
                  if (err) {
                    committed = false;
                    const labels = Array.from(
                      err.querySelectorAll<HTMLElement>("label"),
                    ).filter(visible);
                    throw Error(
                      labels
                        .map((l) => l.textContent?.trim())
                        .filter(Boolean)
                        .join(" ") || "Портал отклонил введённые данные.",
                    );
                  }
                  return;
                },
                20000,
                () =>
                  "Ответ о сохранении не получен. Закройте быстрый ввод и проверьте запись перед повтором.",
              );
              message.textContent = "Проверяю запись в журнале…";
              const saved = await readEntry();
              alive();
              if (!matchesSaved(saved))
                throw Error(
                  "После сохранения журнал показал другие данные. Проверьте запись перед повтором.",
                );
              frame?.remove();
              onClose(
                true,
                student
                  ? "Отметки сохранены в журнале."
                  : "Работа КТП выдана. Часы сверены с журналом.",
              );
            },
          );
        } catch (e) {
          if (!disposed && !signal.aborted) {
            const details =
              e instanceof Error ? e.message : "Не удалось сохранить.";
            message.textContent = committed
              ? "Команда отправлена. " + details
              : details;
            if (sent) message.setAttribute("role", "alert");
          }
        } finally {
          lock(false);
          changed();
        }
      }
    } catch (e) {
      frame?.remove();
      if (!disposed && !signal.aborted) {
        fields.replaceChildren();
        message.textContent =
          e instanceof Error ? e.message : "Быстрый ввод недоступен.";
      }
    }
  }
  if ("student" in target) {
    queueMicrotask(() => void start());
  } else {
    const dates = el("select"),
      work = el("select");
    const placeholder = el("option", "Выберите дату");
    placeholder.value = "";
    dates.append(placeholder);
    for (const c of data.lessons)
      if (data.lessons.filter((x) => x.date === c.date).length === 1)
        dates.append(el("option", c.date));
    dates.value = target.date || "";
    if (dates.selectedIndex < 0) dates.selectedIndex = 0;
    const available = target.topic.activities.filter(
      (a) => !a.completed && a.name,
    );
    for (const [i, a] of available.entries()) {
      const o = el(
        "option",
        [a.type, a.name, a.hours].filter(Boolean).join(" · "),
      );
      o.value = String(i);
      work.append(o);
    }
    const go = button("Подготовить выдачу", () => {
      date = dates.value;
      activity = available[work.selectedIndex];
      if (date && activity) void start();
    });
    const update = () => {
      go.disabled = !dates.value || work.selectedIndex < 0;
    };
    dates.onchange = update;
    work.onchange = update;
    update();
    fields.append(
      field("Дата занятия", dates),
      field("Работа по КТП", work),
      go,
    );
    if (!available.length)
      message.textContent = "В этой теме нет доступных работ для выдачи.";
  }
  return {
    area,
    canSwitch: () => {
      if (busy) return false;
      if (dirty && !committed) {
        message.textContent =
          "Открыт черновик. Сохраните изменения или закройте быстрый ввод, чтобы перейти дальше.";
        return false;
      }
      return true;
    },
    dispose: () => {
      disposed = true;
    },
  };
}
