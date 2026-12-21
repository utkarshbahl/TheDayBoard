// Shared pre-paint bootstrap: applies the saved theme (and cached section
// visibility) before first paint so pages do not flash the wrong theme.
// Loaded as a classic blocking script in <head> on every page — do not
// add defer/async/module, it must run before the body renders.
//
// Pages that must not hide sections or wait on auth (admin, sign-in,
// offline, staff) opt out with data-minimal on the script tag.
(() => {
  const root = document.documentElement;
  const minimal = document.currentScript?.dataset.minimal !== undefined;
  if (!minimal) root.classList.add("auth-check-pending");
  let theme = "light";
  try {
    theme = localStorage.getItem("lnmiit-theme") === "dusk" ? "dusk" : "light";
    if (localStorage.getItem("dayboard-theme-enabled") === "false") {
      theme = "light";
      root.dataset.themeEnabled = "false";
    }
    const cachedSections = minimal ? null : localStorage.getItem("dayboard-section-visibility-v1");
    if (cachedSections) {
      const rows = JSON.parse(cachedSections);
      if (Array.isArray(rows)) {
        const hidden = rows
          .filter((row) => row && row.is_public === false && typeof row.section_key === "string")
          .map((row) => row.section_key);
        if (hidden.length) root.dataset.hiddenSections = hidden.join(" ");
      }
    }
  } catch (error) {
    console.error("Theme preference could not be read.", error);
  }
  root.dataset.theme = theme;
  root.style.backgroundColor = theme === "dusk" ? "#1a1d21" : "#e6e3da"; // ui-rules-ignore: pre-paint literals matching --paper tokens
  root.style.colorScheme = theme === "dusk" ? "dark" : "light";
  root.classList.add("enhanced-ui");
  const syncToggle = () => {
    const toggle = document.querySelector(".theme-toggle");
    const label = toggle?.querySelector("[data-theme-toggle-label]");
    if (!toggle || !label) return false;
    const isDusk = theme === "dusk";
    label.textContent = isDusk ? "Dark" : "Light";
    toggle.setAttribute("aria-pressed", String(isDusk));
    return true;
  };
  if (!syncToggle()) {
    const observer = new MutationObserver(() => {
      if (syncToggle()) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
  }
})();
