(() => {
  const root = document.documentElement;
  const key = "risobraz-theme";
  function apply(value) {
    const light = value === "light";
    root.dataset.theme = light ? "light" : "dark";
    document.querySelector('meta[name="theme-color"]').content = light ? "#f2f5fa" : "#101620";
    const button = document.getElementById("theme-toggle");
    if (button) {
      button.querySelector("span").textContent = light ? "Тёмная тема" : "Светлая тема";
      button.querySelector("use").setAttribute("href", "/ui-icons.svg#" + (light ? "moon" : "sun"));
    }
  }
  let saved;
  try { saved = localStorage.getItem(key); } catch {}
  apply(saved);
  document.addEventListener("DOMContentLoaded", () => {
    apply(root.dataset.theme);
    document.getElementById("theme-toggle").addEventListener("click", () => {
      apply(root.dataset.theme === "light" ? "dark" : "light");
      try { localStorage.setItem(key, root.dataset.theme); } catch {}
    });
  });
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();
