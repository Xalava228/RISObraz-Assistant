export const normalizeName = s => String(s || "").toLocaleLowerCase("ru").replace(/ё/g,"е").trim().replace(/\s+/g," ");

export function unwrapArray(value, preferredKeys = []) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  for (const key of [...preferredKeys, "data", "items", "results"]) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

export function displayName(value, fallback = "Без названия") {
  if (!value || typeof value !== "object") return String(value ?? fallback);
  const person = value.personName || ((value.lastName || value.surname) && value);
  if (person && typeof person === "object") {
    const parts = [person.lastName || person.surname, person.firstName || person.name, person.middleName || person.patronymic].filter(Boolean);
    if (parts.length) return parts.join(" ");
  }
  return String(value.name || value.title || value.groupName || value.displayName || value.fullName || (typeof person === "string" ? person : "") || value.code || fallback);
}

export function icon(name, extra = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", ("ui-icon " + extra).trim());
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "/ui-icons.svg#" + name);
  svg.append(use);
  return svg;
}

export function create(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
