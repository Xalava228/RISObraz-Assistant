function label(node: ParentNode, selector: string) {
  return node.querySelector(selector)?.textContent?.trim() || "";
}
export function readJournal(doc: Document) {
  const layout = doc.querySelector(".gradebook-layout");
  const grid = layout?.querySelector(".gradebook > .viewport");
  const subject = layout && label(layout, ".toolbar .subject > dt");
  const group = label(doc, "h1");
  if (!grid || !subject || !group)
    throw new Error("Портал ещё не показал группу и дисциплину.");
  const names = Array.from(
    grid.querySelectorAll(":scope > .students > .rowStudent"),
    (row) => label(row, ".name"),
  );
  if (!names.length || names.some((name) => !name))
    throw new Error("Список студентов недоступен.");
  const lessons = Array.from(
    grid.querySelectorAll(":scope > .days > .lesson"),
    (column) => {
      const day = label(column, ".head .date .day");
      const month = label(column, ".head .date .month");
      const cells = Array.from(column.querySelectorAll(":scope > .mark"));
      if (!day || !month || cells.length !== names.length)
        throw new Error(
          "Строки журнала ещё не согласованы. Откройте оригинальный интерфейс для проверки.",
        );
      const entries = cells.map(
        (cell) =>
          Array.from(cell.children, (token) => {
            const value = token.textContent?.trim();
            if (token.localName === "absence")
              return value ? "Отсутствие · " + value : "Отсутствие";
            if (token.localName === "mark" && value) return value;
            throw new Error("Формат отметки не распознан.");
          }).join(" / ") || "—",
      );
      return {
        date: day + " " + month,
        type: label(column, ":scope > .type .label"),
        topic: column.querySelector(":scope > .topic.icon-plus-circle")
          ? ""
          : label(column, ":scope > .topic"),
        entries,
      };
    },
  );
  const path = doc.location.pathname + doc.location.hash;
  const history = Array.from(
    layout.querySelectorAll(
      '.panel-right li[x-ng-repeat^="lesson in gradebook.lessons"]',
    ),
    (row) => ({
      date: label(row, ".info .fggray"),
      type: label(row, ".info .label"),
      duration: label(row, ".suffix"),
      topic: Array.from(
        row.querySelectorAll(".text p.small"),
        (p) => p.textContent?.trim() || "",
      )
        .filter(Boolean)
        .join(" · "),
    }),
  );
  return { group, subject, names, lessons, path, history };
}
