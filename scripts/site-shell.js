// Shared page shell: the <head> boilerplate, first-paint loader and nav
// bar that used to be copy-pasted into every HTML page (in 17 nav
// variants and 12 head variants). Pages now carry one placeholder tag
// per piece, and this file is the only place the markup lives:
//
//   <script src="scripts/site-shell.js?v=1" data-shell="head"></script>
//   <script src="scripts/site-shell.js?v=1" data-shell="loader"></script>
//   <script src="scripts/site-shell.js?v=1" data-shell="nav"></script>
//
// Nav variants: data-variant="service" | "admin" | "staff".
// Head opt-out: data-minimal (admin, sign-in, offline, staff) skips the
// auth-pending class and cached section visibility, as before.
//
// This is a classic blocking script on purpose: it must run during
// parsing, before first paint, so there is no flash of unstyled or
// nav-less page. Do not add defer/async/type="module".
// Site name/logo below mirror scripts/site-config.js (the footer and
// identity config); keep them in sync.
(() => {
  const script = document.currentScript;
  const shell = script?.dataset.shell;
  const variant = script?.dataset.variant || "";
  const minimal = script?.dataset.minimal !== undefined;

  const SITE_NAME = "TheDayBoard";
  const LOGO = "assets/thedayboard-logo.svg?v=20261219-bold-sans";
  const ICON = "assets/thedayboard-logo-square.svg?v=20261219-bold-sans";

  const applyThemeBootstrap = () => {
    const root = document.documentElement;
    if (!minimal) root.classList.add("auth-check-pending");
    let theme = "light";
    try {
      theme = localStorage.getItem("lnmiit-theme") === "dusk" ? "dusk" : "light";
      if (localStorage.getItem("dayboard-theme-enabled") === "false") {
        theme = "light";
        root.dataset.themeEnabled = "false";
      }
      const cachedSections = minimal
        ? null
        : localStorage.getItem("dayboard-section-visibility-v1");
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
    // Paint the page background before CSS loads so the status-bar /
    // Dynamic Island strip never starts black in dusk (or white in light).
    root.style.backgroundColor = theme === "dusk" ? "#121315" : "#ecebe7"; // ui-rules-ignore: pre-paint literals matching --paper tokens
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
  };

  // Status-bar / Dynamic Island area must match the site background in
  // both themes, and follow theme toggles live.
  const THEME_COLORS = { light: "#ecebe7", dusk: "#121315" }; // ui-rules-ignore: theme-color literals; match --paper tokens
  const syncThemeColor = () => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = THEME_COLORS[document.documentElement.dataset.theme] || THEME_COLORS.light;
  };

  const writeHead = () => {
    applyThemeBootstrap();
    const viewport = document.querySelector('meta[name="viewport"]');
    if (viewport && !viewport.content.includes("viewport-fit")) {
      viewport.content += ",viewport-fit=cover";
    }
    document.write(
      `<meta name="theme-color" content="${THEME_COLORS[document.documentElement.dataset.theme] || THEME_COLORS.light}">` +
        `<meta name="color-scheme" content="light dark">` +
        `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">` +
        `<link rel="icon" href="${ICON}" type="image/svg+xml">` +
        `<link rel="manifest" href="manifest.webmanifest">` +
        `<link rel="apple-touch-icon" href="${ICON}">` +
        `<meta property="og:type" content="website">` +
        `<meta property="og:site_name" content="${SITE_NAME}">` +
        `<meta property="og:title" content="${document.title.replace(/"/g, "&quot;")}">` +
        `<meta name="twitter:card" content="summary">` +
        `<meta property="og:image" content="https://thedayboard.vercel.app/assets/thedayboard-logo.svg">` +
        `<meta name="twitter:image" content="https://thedayboard.vercel.app/assets/thedayboard-logo.svg">` +
        `<meta name="apple-mobile-web-app-capable" content="yes">` +
        `<meta name="apple-mobile-web-app-title" content="${SITE_NAME}">` +
        `<link rel="preconnect" href="https://fonts.googleapis.com">` +
        `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` +
        `<link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Manrope:wght@400;500;600;700;800&family=Poppins:wght@700;800&display=swap" rel="stylesheet">` +
        `<link rel="stylesheet" href="styles/tokens.css?v=20261219-pure-clear">` +
        `<link rel="stylesheet" href="styles/styles.css?v=20261219-calendar-glass">` +
        `<link rel="stylesheet" href="styles/nav-rail.css?v=20">` +
        `<link rel="stylesheet" href="styles/material.css?v=20261219-clear2">` +
        `<link rel="stylesheet" href="styles/wallpaper.css?v=clear2-20261219-wallpaper">`
    );
    syncThemeColor();
    new MutationObserver(syncThemeColor).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  };

  const writeLoader = () => {
    const letters = SITE_NAME.split("")
      .map((letter) => `<span>${letter}</span>`)
      .join("");
    document.write(
      `<div class="dayboard-loader" role="status" aria-label="Loading ${SITE_NAME}">` +
        `<span class="dayboard-loader-word" aria-hidden="true">${letters}</span></div>`,
    );
  };

  const brandCopy =
    `<span class="brand-copy"><span class="brand-name" data-site-name>The<b>DayBoard</b></span></span>`;
  const themeToggle = (extra = "") =>
    `<button class="theme-toggle" ${extra}type="button" aria-label="Toggle theme" aria-pressed="false">` +
    `<span class="theme-toggle-dot" aria-hidden="true"></span>` +
    `<span data-theme-toggle-label>Light</span></button>`;

  const writeNav = () => {
    if (variant === "staff") {
      document.write(
        `<nav class="nav wrap">` +
          `<a class="brand" href="index.html"><img class="brand-mark" src="${LOGO}" alt="${SITE_NAME}">` +
          `<span class="brand-copy"><span class="brand-name" data-site-name>The<b>DayBoard</b></span>` +
          `<span class="brand-byline" data-site-credit>by Ethers Club</span></span></a>` +
          `<div class="nav-actions"><a class="staff-link" href="laundry.html">View board <span>-&gt;</span></a>` +
          `${themeToggle()}</div></nav>`,
      );
      return;
    }
    const isAdmin = variant === "admin";
    const navClass = variant === "service" ? "nav wrap service-nav" : "nav wrap";
    document.write(
      `<nav class="${navClass}"><div class="nav-start">` +
        `<a class="mobile-home-link" href="index.html" aria-label="Home" title="Home">` +
        `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7M5 9v11h14V9M9 20v-6h6v6"></path></svg></a>` +
        `<a class="brand brand-desktop" href="index.html"><img class="brand-mark" src="${LOGO}" alt="${SITE_NAME}">${brandCopy}</a>` +
        `<details class="campus-menu"><summary class="campus-trigger">` +
        `<img class="brand-mark" src="${LOGO}" alt="${SITE_NAME}">${brandCopy}` +
        `<span class="campus-chevron" aria-hidden="true"></span></summary></details>` +
        `<div class="nav-links" aria-label="Navigation"></div></div>` +
        `<div class="nav-actions">${themeToggle(isAdmin ? 'id="adminThemeToggle" ' : "")}</div></nav>` +
        `<div class="campus-menu-bubble wrap" hidden>` +
        `<nav class="campus-dropdown in-flow" aria-label="${isAdmin ? "Admin navigation" : "Navigation"}">` +
        `<span class="campus-dropdown-label">${isAdmin ? "Shortcuts" : "Menu"}</span></nav></div>`,
    );
  };

  if (shell === "head") writeHead();
  else if (shell === "loader") writeLoader();
  else if (shell === "nav") {
    writeNav();
    const menu = document.querySelector(".campus-menu");
    const bubble = document.querySelector(".campus-menu-bubble");
    if (menu && bubble) {
      menu.addEventListener("toggle", () => { bubble.hidden = !menu.open; });
      bubble.addEventListener("click", (e) => { if (e.target.closest("a")) menu.open = false; });
    }
  }
})();
