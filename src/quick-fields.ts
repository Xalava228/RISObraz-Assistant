import { el, button } from "./components";
import { norm } from "./teacher";
import { until } from "./wait";

export function field(caption: string, control: HTMLElement) {
  control.setAttribute("aria-label", caption);
  const label = el("label", "", "quick-field");
  label.append(el("span", caption), control);
  return label;
}
export function setValue(
  input: HTMLInputElement | HTMLSelectElement,
  value: string,
) {
  if (input.matches(":disabled,[readonly]"))
    throw Error("Поле больше недоступно для редактирования.");
  input.value = value;
  if (input.value !== value) throw Error("Портал не принял значение.");
  input.dispatchEvent(
    new Event(input.tagName === "SELECT" ? "change" : "input", {
      bubbles: true,
    }),
  );
}
export function visible(e: HTMLElement) {
  return (
    !!e.getClientRects().length &&
    !e.closest("[hidden],.ng-hide") &&
    e.ownerDocument.defaultView?.getComputedStyle(e).visibility !== "hidden"
  );
}
export async function markFields(
  form: HTMLFormElement,
  area: HTMLElement,
  changed: () => void,
): Promise<void> {
  const absence = form.querySelector<HTMLSelectElement>(
    'select[name=absenceType][x-ng-model="markSet.absenceType"]',
  );
  const reason = form.querySelector<HTMLInputElement>(
    'input[name=absenceReason][x-ng-model="markSet.absenceReason"]',
  );
  const reasonInput = el("input");
  const hours = form.querySelector<HTMLInputElement>(
    "input[name=factHours][x-ng-model=factHours]",
  );
  const hourLabel =
    hours && visible(hours)
      ? numberField("Фактические часы", hours, changed)
      : undefined;
  const hoursInput = hourLabel?.querySelector("input");
  function syncHours() {
    if (hoursInput && hours) {
      hoursInput.disabled = hours.matches(":disabled,[readonly]");
      hoursInput.value = hours.value;
    }
  }
  if (absence && visible(absence)) {
    const select = el("select");
    for (const option of absence.options) {
      const copy = el("option", option.text);
      copy.value = option.value;
      copy.disabled = option.disabled;
      select.append(copy);
    }
    select.value = absence.value;
    select.disabled = absence.matches(":disabled");
    select.onchange = () => {
      setValue(absence, select.value);
      select.value = absence.value;
      if (reason) {
        reasonInput.disabled = reason.matches(":disabled");
        reasonInput.value = reason.value;
      }
      syncHours();
      changed();
    };
    area.append(field("Посещаемость", select));
  }
  if (reason && visible(reason)) {
    reasonInput.type = "text";
    reasonInput.value = reason.value;
    reasonInput.disabled = reason.matches(":disabled");
    if (reason.maxLength >= 0) reasonInput.maxLength = reason.maxLength;
    reasonInput.oninput = () => {
      setValue(reason, reasonInput.value);
      changed();
    };
    area.append(field("Причина", reasonInput));
  }
  if (hourLabel) {
    area.append(hourLabel);
    syncHours();
  }
  const rows = form.querySelectorAll<HTMLElement>(
    '.grade-list > li[x-ng-repeat="task in lesson.tasks"]',
  );
  const widgets = Array.from(
    form.querySelectorAll<HTMLElement>(
      '.grade-edit.editable[x-ng-model="marks[task.id]"]',
    ),
  ).filter(visible);
  if (
    widgets.some((widget) =>
      widget.querySelector('input[readonly][x-ng-keydown="keydown($event)"]'),
    )
  ) {
    const keyboardToggle = form.querySelector<HTMLElement>(
      '.grade-keyboard[x-ng-click="toggleKeyboard()"]',
    );
    if (!keyboardToggle)
      throw Error("Портал не показал варианты оценки для этого вида контроля.");
    keyboardToggle.click();
    await until(
      () =>
        widgets.every(
          (widget) =>
            !widget.querySelector(
              'input[readonly][x-ng-keydown="keydown($event)"]',
            ) &&
            widget.querySelector('.grade[x-ng-click="setMark(markRating)"]'),
        ) || undefined,
      5000,
      () => "Портал не открыл варианты оценки.",
    );
  }
  if (!rows.length)
    area.append(
      el(
        "small",
        "Для этого занятия в журнале нет доступных заданий с оценкой.",
      ),
    );
  for (const row of rows) {
    const widget = row.querySelector<HTMLElement>(
      '.grade-edit.editable[x-ng-model="marks[task.id]"]',
    );
    if (!widget || !visible(widget)) continue;
    const options = Array.from(
      widget.querySelectorAll<HTMLElement>(
        '.grade[x-ng-click="setMark(markRating)"]',
      ),
    );
    if (!options.length) continue;
    const value = () => widget.querySelector("dt")?.textContent?.trim() ?? "";
    const name = [
      row.querySelector("small")?.textContent,
      row.querySelector(".td p")?.textContent,
    ]
      .filter(Boolean)
      .join(" · ");
    const group = el("fieldset", "", "grade-options");
    group.append(el("legend", name || "Оценка за задание"));
    const result = el("output", value() || "—");
    result.setAttribute("aria-label", "Текущая оценка");
    for (const option of options) {
      const label = option.textContent?.trim() || "Снять оценку";
      const choice = button(label, () => {
        if (!widget.isConnected || !widget.classList.contains("editable"))
          return;
        option.click();
        result.textContent = value() || "—";
        mark();
        changed();
      });
      if (/^[2-5]$/.test(label)) choice.className = "grade-" + label;
      group.append(choice);
    }
    function mark() {
      for (const b of group.querySelectorAll("button"))
        b.setAttribute("aria-pressed", String(b.textContent === value()));
    }
    mark();
    group.append(result);
    area.append(group);
  }
}
export function numberField(
  caption: string,
  source: HTMLInputElement,
  changed: () => void,
) {
  const input = el("input");
  input.type = "number";
  input.value = source.value;
  input.min = source.min;
  input.max = source.max;
  input.step = source.step;
  input.required = source.required;
  input.oninput = () => {
    setValue(source, input.value);
    changed();
  };
  return field(caption, input);
}
export function confirmDate(form: HTMLFormElement, date: string, iso?: string) {
  const fromPortal =
    form.querySelector<HTMLInputElement>("input[name=date]")?.value ||
    form
      .closest(".litebox")
      ?.querySelector("aside.huge")
      ?.textContent?.trim() ||
    "";
  const digits = fromPortal.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  const words = norm(fromPortal).match(/^(\d{1,2})\s+([а-я]+)\.?\s+(\d{4})/);
  const months = [
    "янв",
    "фев",
    "мар",
    "апр",
    "ма",
    "июн",
    "июл",
    "авг",
    "сен",
    "окт",
    "ноя",
    "дек",
  ];
  const monthNumber = (s: string) =>
    months.findIndex((m) => s.startsWith(m)) + 1;
  const [d, m] = norm(date).split(" ");
  const dd = Number(digits?.[1] || words?.[1]),
    mm = digits ? Number(digits[2]) : monthNumber(words?.[2] || "");
  const year = Number(digits?.[3] || words?.[3]);
  if (
    !year ||
    !mm ||
    dd !== Number(d) ||
    mm !== monthNumber(m || "") ||
    (iso &&
      iso !==
        [year, String(mm).padStart(2, "0"), String(dd).padStart(2, "0")].join(
          "-",
        ))
  )
    throw Error("Дата в форме портала отличается от выбранного занятия.");
  return fromPortal;
}
