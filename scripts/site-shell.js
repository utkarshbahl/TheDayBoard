// Shared page shell: the <head> boilerplate, first-paint loader and nav
// bar that used to be copy-pasted into every HTML page (in 17 nav
// variants and 12 head variants). Pages now carry one placeholder tag
// per piece, and this file is the only place the markup lives:
//
//   <script src="scripts/site-shell.js?v=20261221-bg321" data-shell="head"></script>
//   <script src="scripts/site-shell.js?v=20261221-bg321" data-shell="loader"></script>
//   <script src="scripts/site-shell.js?v=20261221-bg321" data-shell="nav"></script>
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

  const BACKGROUND_CACHE_KEY = "dayboard-background-v1";
  const validColor = (v) => /^#[0-9a-f]{6}$/i.test(v || "") ? v.toLowerCase() : null;
  const cachedBackgrounds = () => { try { return JSON.parse(localStorage.getItem(BACKGROUND_CACHE_KEY) || "{}"); } catch { return {}; } };
  const cachedBackground = (theme) => validColor(cachedBackgrounds()[theme]) || THEME_COLORS[theme];

  // Auto-contrast ink for the admin background colour: every surface
  // token derives from --paper + --bg-ink in tokens.css.
  const inkForBackground = (hex) => {
    const n = parseInt(String(hex).slice(1), 16);
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const lum = 0.2126 * lin(n >> 16 & 255) + 0.7152 * lin(n >> 8 & 255) + 0.0722 * lin(n & 255);
    return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? "#161616" : "#f6f6f6";
  };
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
      const cachedSections = localStorage.getItem("dayboard-section-visibility-v1");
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
    // Top bar shows on Home, every section reached from Home's top nav
    // (Laundry, Mess, Bus, Map, Academics, Dates, Placements, Clubs,
    // Opinions, Eateries, Lost & Found, Games) and Admin (all tabs).
    // Hidden on People/Jam/Profile/Split/Coding/Sign in/Staff.
    root.dataset.topbar = /^\/(admin)(\.html)?$/.test(location.pathname)
      ? "admin"
      : /^(\/|\/(index|laundry|mess-menu|bus-timings|campus-map|curriculum|dates|placements|clubs|surveys|eateries|lost-found|games)(\.html)?)$/.test(location.pathname)
        ? "home" : "hidden";
    // Paint the page background before CSS loads so the status-bar /
    // Dynamic Island strip never starts black in dusk (or white in light).
    root.style.backgroundColor = cachedBackground(theme);
    root.style.setProperty("--paper", cachedBackground(theme));
    root.style.setProperty("--bg-ink", inkForBackground(cachedBackground(theme)));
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
  };

  // Safari chrome tint follows the active theme live. The PWA status
  // bar itself is black-translucent via static metas in every HTML
  // head (iOS reads those at install/launch; JS-injected ones were
  // ignored and left an opaque black bar over the page).
  const THEME_COLORS = { light: "#f2ead8", dusk: "#17181a" }; // ui-rules-ignore: theme-color literals; match --paper tokens
  const syncThemeColor = () => {
    const root = document.documentElement;
    const theme = root.dataset.theme === "dusk" ? "dusk" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = cachedBackground(theme);
    // color-scheme must name ONLY the active theme: "light dark" lets
    // iOS Safari tint its top/bottom chrome from the phone's OS scheme,
    // so a light-mode phone showed white bars around the dusk site.
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = theme === "dusk" ? "dark" : "light";
    root.style.backgroundColor = cachedBackground(theme);
    root.style.setProperty("--paper", cachedBackground(theme));
    root.style.setProperty("--bg-ink", inkForBackground(cachedBackground(theme)));
    root.style.colorScheme = theme === "dusk" ? "dark" : "light";
  };

  const writeHead = () => {
    applyThemeBootstrap();
    const viewport = document.querySelector('meta[name="viewport"]');
    if (viewport && !viewport.content.includes("viewport-fit")) {
      viewport.content += ",viewport-fit=cover";
    }
    // SEO/share tags are static in every HTML head (crawlers such as
    // WhatsApp do not run JS, so JS-injected OG tags never previewed).
    // This is only a fallback for a future page that forgets them: it
    // fills in whichever tags are missing and never duplicates one.
    const SITE_ORIGIN = "https://www.thedayboard.me";
    const cleanPath = location.pathname.replace(/\/index\.html$/, "/").replace(/\.html$/, "") || "/";
    const pageUrl = `${SITE_ORIGIN}${cleanPath}`;
    const shareImage = `${SITE_ORIGIN}/assets/thedayboard-app-512.png`;
    const escAttr = (value) => String(value).replace(/"/g, "&quot;");
    const pageTitle = escAttr(document.title);
    const pageDescription = escAttr(document.querySelector('meta[name="description"]')?.content || "");
    const seoTags = [
      ['link[rel="canonical"]', `<link rel="canonical" href="${pageUrl}">`],
      ['meta[property="og:type"]', `<meta property="og:type" content="website">`],
      ['meta[property="og:site_name"]', `<meta property="og:site_name" content="${SITE_NAME}">`],
      ['meta[property="og:title"]', `<meta property="og:title" content="${pageTitle}">`],
      ['meta[property="og:description"]', `<meta property="og:description" content="${pageDescription}">`],
      ['meta[property="og:url"]', `<meta property="og:url" content="${pageUrl}">`],
      ['meta[property="og:image"]', `<meta property="og:image" content="${shareImage}">`],
      ['meta[name="twitter:card"]', `<meta name="twitter:card" content="summary">`],
      ['meta[name="twitter:title"]', `<meta name="twitter:title" content="${pageTitle}">`],
      ['meta[name="twitter:description"]', `<meta name="twitter:description" content="${pageDescription}">`],
      ['meta[name="twitter:image"]', `<meta name="twitter:image" content="${shareImage}">`],
    ].filter(([selector]) => !document.querySelector(selector)).map(([, tag]) => tag).join("");
    document.write(
      `<meta name="theme-color" content="${cachedBackground(document.documentElement.dataset.theme)}">` +
        `<meta name="color-scheme" content="${document.documentElement.dataset.theme === "dusk" ? "dark" : "light"}">` +
        `<link rel="icon" href="${ICON}" type="image/svg+xml">` +
        `<link rel="icon" href="/api/app-icon?size=192" type="image/png" sizes="192x192">` +
        `<link rel="apple-touch-icon" sizes="180x180" href="/api/app-icon?size=180">` +
        seoTags +
        `<meta name="apple-mobile-web-app-title" content="${SITE_NAME}">` +
        `<link rel="preconnect" href="https://fonts.googleapis.com">` +
        `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` +
        `<link rel="preconnect" href="https://esm.sh" crossorigin>` +
        `<link rel="preconnect" href="https://xlepegdbvdrtyvjzhgxm.supabase.co" crossorigin>` +
        `<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400..800&family=Poppins:wght@700;800&display=swap" rel="stylesheet">` +
        `<link rel="stylesheet" href="styles/tokens.css?v=20261221-bg321">` +
        `<link rel="stylesheet" href="styles/styles.css?v=20261221-bg321">` +
        `<link rel="stylesheet" href="styles/nav-rail.css?v=20261221-bg321">` +
        `<link rel="stylesheet" href="styles/material.css?v=20261221-bg321">` +
        `<script type="speculationrules">${JSON.stringify({prefetch:[{where:{and:[{href_matches:"/*"},{not:{href_matches:"/(admin|signin|staff|offline)"}}]},eagerness:"conservative"}]})}<\/script>`
    );
    syncThemeColor();
    new MutationObserver(syncThemeColor).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  };

  // Interaction guard: a resumed/restored mobile PWA must never come back
  // with taps dead while scrolling still works. That symptom is a
  // full-screen layer (loader, modal, scrim) left over the page, or stale
  // JS after a service-worker update. This classic script runs on every
  // page before any module, so the failsafes live here, not in nav.js
  // (whose import chain can stall on a slow network and leave the loader
  // up forever).
  const LOADER_MAX_MS = 3500; // mirrors TIMEOUTS.loaderMaxMs in scripts/config.js
  const OVERLAY_SELECTOR =
    ".cmdk-modal,.admin-modal,.crop-modal,.campus-menu-bubble";
  const installInteractionGuard = () => {
    if (window.__dayboardInteractionGuard) return;
    window.__dayboardInteractionGuard = true;
    const root = document.documentElement;

    let loaderDone = false;
    let loaderSettleTimer = 0;
    let loaderWatchTimer = 0;
    let loaderObserver = null;
    const dismissLoader = () => {
      if (loaderDone) return;
      loaderDone = true;
      window.clearTimeout(loaderSettleTimer);
      window.clearTimeout(loaderWatchTimer);
      loaderObserver?.disconnect();
      root.classList.remove("auth-check-pending");
      root.classList.add("dayboard-ready", "dayboard-loader-done");
      window.setTimeout(() => {
        document.querySelectorAll(".dayboard-loader").forEach((el) => el.remove());
      }, 300);
    };
    // Auth finishing is not page-ready: Jam and other data pages used to
    // reveal a bare "Loading..." card. Keep the central loader up until
    // auth is settled AND the page's initial loading placeholders are
    // gone, with the existing hard deadline as the failsafe.
    const loaderDeadline = Date.now() + LOADER_MAX_MS;
    const isVisible = (el) => {
      if (!el || el.hidden || el.closest("[hidden]")) return false;
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" &&
        el.getClientRects().length > 0;
    };
    const hasInitialLoading = () => {
      const main = document.querySelector("main");
      if (!main) return document.readyState === "loading";
      if ([...main.querySelectorAll('[aria-busy="true"]')].some(isVisible)) return true;
      return [...main.querySelectorAll("p,span,strong,small,td,h2,[role='status']")]
        .some((el) => {
          if (!isVisible(el) || el.closest("button,a,input,select,textarea")) return false;
          const text = el.textContent.replace(/\s+/g, " ").trim();
          return text.length <= 80 && /^(loading|checking)\b/i.test(text);
        });
    };
    const watchLoader = () => {
      if (loaderDone) return;
      if (Date.now() >= loaderDeadline) {
        dismissLoader();
        return;
      }
      const authReady = root.classList.contains("dayboard-ready") ||
        !root.classList.contains("auth-check-pending");
      if (authReady && document.readyState !== "loading" && !hasInitialLoading()) {
        if (!loaderSettleTimer) {
          loaderSettleTimer = window.setTimeout(() => {
            loaderSettleTimer = 0;
            if (!hasInitialLoading()) dismissLoader();
            else watchLoader();
          }, 80);
        }
        return;
      }
      window.clearTimeout(loaderSettleTimer);
      loaderSettleTimer = 0;
      if (!loaderWatchTimer) {
        loaderWatchTimer = window.setTimeout(() => {
          loaderWatchTimer = 0;
          watchLoader();
        }, 200);
      }
    };
    watchLoader();
    loaderObserver = new MutationObserver(() => {
      if (!loaderDone) watchLoader();
    }).observe(root, {
      attributes: true,
      attributeFilter: ["class", "aria-busy", "hidden"],
      childList: true,
      characterData: true,
      subtree: true,
    });

    const closeOverlays = () => {
      document.querySelectorAll(OVERLAY_SELECTOR).forEach((el) => { el.hidden = true; });
      document.querySelectorAll("dialog.photo-viewer[open]").forEach((el) => el.close());
      document.querySelectorAll(".campus-menu[open]").forEach((el) => { el.open = false; });
    };
    // Any overlay that is invisible must not eat taps; a visible one gets
    // its pointer events back (in case a previous pass disabled them).
    const neutraliseInvisibleOverlays = () => {
      document.querySelectorAll(OVERLAY_SELECTOR).forEach((el) => {
        if (el.hidden) return; // CSS [hidden] rule already disables it
        const style = getComputedStyle(el);
        const invisible = style.visibility === "hidden" || Number(style.opacity) < 0.05;
        if (invisible && el.style.pointerEvents !== "none") el.style.pointerEvents = "none";
        if (!invisible && el.style.pointerEvents === "none") el.style.removeProperty("pointer-events");
      });
    };

    // Clean snapshot into bfcache / app suspension, clean state on restore.
    window.addEventListener("pagehide", closeOverlays);
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) {
        closeOverlays();
        dismissLoader();
      }
      neutraliseInvisibleOverlays();
    });

    // Instant navigation: prefetch a page the moment intent is shown
    // (hover / focus / touchstart), so the tap lands on a warm cache.
    // Skipped on save-data / slow connections and for auth/admin pages.
    const prefetched = new Set();
    const connection = navigator.connection;
    const prefetchAllowed = () =>
      !connection?.saveData && !/(^|-)2g$/.test(connection?.effectiveType || "");
    const prefetchLink = (link) => {
      if (!link || !prefetchAllowed()) return;
      let url;
      try { url = new URL(link.href, location.href); } catch { return; }
      if (url.origin !== location.origin || url.pathname === location.pathname) return;
      if (!/^\/[a-z-]+$/.test(url.pathname) || /^\/(admin|signin|staff|offline)$/.test(url.pathname)) return;
      if (link.target === "_blank" || link.hasAttribute("download")) return;
      const key = url.pathname;
      if (prefetched.has(key)) return;
      prefetched.add(key);
      const hint = document.createElement("link");
      hint.rel = "prefetch";
      hint.as = "document";
      hint.href = url.href;
      document.head.append(hint);
    };
    const intentTarget = (event) => event.target.closest?.("a[href]");
    document.addEventListener("pointerover", (e) => prefetchLink(intentTarget(e)), { passive: true });
    document.addEventListener("focusin", (e) => prefetchLink(intentTarget(e)));
    // Images decode off the main thread; below-fold images load lazily.
    const optimiseImages = () => {
      document.querySelectorAll("img:not([data-img-optimised])").forEach((img) => {
        img.dataset.imgOptimised = "";
        if (!img.hasAttribute("decoding")) img.decoding = "async";
        if (!img.hasAttribute("loading") && !img.classList.contains("brand-mark") &&
            img.getBoundingClientRect().top > window.innerHeight) img.loading = "lazy";
      });
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", optimiseImages, { once: true });
    } else optimiseImages();
    window.addEventListener("pageshow", optimiseImages);

    let lastSwCheck = 0;
    const checkForSwUpdate = () => {
      if (!("serviceWorker" in navigator)) return;
      const now = Date.now();
      if (now - lastSwCheck < 60000) return;
      lastSwCheck = now;
      navigator.serviceWorker.getRegistrations()
        .then((regs) => regs.forEach((r) => r.update()))
        .catch(() => {});
    };
    // A new service worker taking over mid-session can leave old JS
    // running against new assets (JS/CSS are network-first, so this is
    // rare). Do NOT force a reload, especially not while hidden: a reload
    // can interrupt Supabase token rotation and get the session revoked,
    // suddenly logging the user out. The next natural navigation picks
    // up the new worker.
    // Mobile keyboard: iOS overlays the keyboard without shrinking the
    // layout viewport, so the fixed dock/footer floated above it and the
    // message composer sat mid-screen with a huge gap below. Track the
    // visual viewport centrally: --keyboard-inset is how much of the
    // layout viewport the keyboard covers, and html.keyboard-open lets
    // CSS hide the dock/footer and pin composers above the keyboard.
    const KEYBOARD_MIN_INSET_PX = 80;
    const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "tel", "url", "password", "number"]);
    const isTextField = (el) => Boolean(el) && (el.tagName === "TEXTAREA" || el.isContentEditable ||
      (el.tagName === "INPUT" && TEXT_INPUT_TYPES.has((el.type || "text").toLowerCase())));
    let textFieldFocused = false;
    let maxVisualHeight = window.visualViewport?.height || window.innerHeight;
    const syncKeyboard = () => {
      const vv = window.visualViewport;
      const visualHeight = vv?.height || window.innerHeight;
      if (!textFieldFocused) maxVisualHeight = Math.max(maxVisualHeight, visualHeight);
      // iOS can shrink innerHeight too, under-reporting the inset and
      // leaving the composer behind the keyboard accessory bar. Take
      // the larger of layout-based and full-height-based insets.
      const inset = vv ? Math.max(0, Math.round(Math.max(
        window.innerHeight - vv.height - vv.offsetTop,
        maxVisualHeight - vv.height
      ))) : 0;
      root.style.setProperty("--keyboard-inset", `${inset}px`);
      const open = textFieldFocused &&
        (inset > KEYBOARD_MIN_INSET_PX || visualHeight < maxVisualHeight - KEYBOARD_MIN_INSET_PX);
      const wasOpen = root.classList.contains("keyboard-open");
      root.classList.toggle("keyboard-open", open);
      if (open && !wasOpen) {
        const list = document.querySelector(".message-list");
        if (list) requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
      }
    };
    let keyboardTimer = 0;
    document.addEventListener("focusin", (e) => {
      if (!isTextField(e.target)) return;
      textFieldFocused = true;
      syncKeyboard();
      requestAnimationFrame(syncKeyboard);
      window.setTimeout(syncKeyboard, 350);
      // Keyboard animates in stages on iOS; keep the inset honest
      // while a field stays focused so the bar never slips behind it.
      window.clearInterval(keyboardTimer);
      keyboardTimer = window.setInterval(syncKeyboard, 120);
    });
    document.addEventListener("focusout", (e) => {
      if (!isTextField(e.target) || isTextField(e.relatedTarget)) return;
      textFieldFocused = false;
      window.clearInterval(keyboardTimer);
      window.setTimeout(syncKeyboard, 50);
    });
    window.visualViewport?.addEventListener("resize", syncKeyboard);
    window.visualViewport?.addEventListener("scroll", syncKeyboard);
    window.addEventListener("resize", syncKeyboard);
    window.addEventListener("orientationchange", () => {
      maxVisualHeight = window.innerHeight;
      window.setTimeout(syncKeyboard, 350);
    });

    // Dynamic dock sizing: shrink the mobile dock while scrolling down,
    // expand at the top or on scroll up (Instagram-style).
    let lastScrollY = window.scrollY || 0;
    let dockTicking = false;
    let navCompact = false;
    const syncDockSize = () => {
      dockTicking = false;
      if (root.classList.contains("keyboard-open")) return;
      const y = Math.max(0, window.scrollY || 0);
      const delta = y - lastScrollY;
      // Hysteresis: only flip on a deliberate scroll, never on the
      // 1-2px jitter / rubber-banding that made the dock jump upward.
      let next = navCompact;
      if (y < 24) next = false;
      else if (delta > 14 && y > 110) next = true;
      else if (delta < -14) next = false;
      if (next !== navCompact) {
        navCompact = next;
        root.classList.toggle("dock-compact", next);
        root.classList.toggle("nav-compact", next);
      }
      if (Math.abs(delta) > 4) lastScrollY = y;
    };
    window.addEventListener("scroll", () => {
      if (!dockTicking) { dockTicking = true; requestAnimationFrame(syncDockSize); }
    }, { passive: true });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      if (root.classList.contains("dayboard-loader-done")) {
        document.querySelectorAll(".dayboard-loader").forEach((el) => el.remove());
      }
      neutraliseInvisibleOverlays();
      checkForSwUpdate();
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
          `<a class="brand" href="/"><img class="brand-mark" src="${LOGO}" alt="${SITE_NAME}" width="664" height="150" fetchpriority="high" decoding="async">` +
          `<span class="brand-copy"><span class="brand-name" data-site-name>The<b>DayBoard</b></span>` +
          `<span class="brand-byline" data-site-credit>by Ethers Club</span></span></a>` +
          `<div class="nav-actions"><a class="staff-link" href="/laundry">View board <span>-&gt;</span></a>` +
          `${themeToggle()}</div></nav>`,
      );
      return;
    }
    const isAdmin = variant === "admin";
    const navClass = variant === "service" ? "nav wrap service-nav" : "nav wrap";
    document.write(
      `<nav class="${navClass}"><div class="nav-start">` +
        `<a class="mobile-home-link" href="/" aria-label="Home" title="Home">` +
        `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7M5 9v11h14V9M9 20v-6h6v6"></path></svg></a>` +
        `<a class="brand brand-desktop" href="/"><img class="brand-mark" src="${LOGO}" alt="${SITE_NAME}" width="664" height="150" fetchpriority="high" decoding="async">${brandCopy}</a>` +
        `<details class="campus-menu"><summary class="campus-trigger">` +
        `<img class="brand-mark" src="${LOGO}" alt="${SITE_NAME}" width="664" height="150" fetchpriority="high" decoding="async">${brandCopy}` +
        `<span class="campus-chevron" aria-hidden="true"></span></summary></details>` +
        `<div class="nav-links" aria-label="Navigation"></div></div>` +
        `<div class="nav-actions">${themeToggle(isAdmin ? 'id="adminThemeToggle" ' : "")}</div></nav>` +
        `<div class="campus-menu-bubble wrap" hidden>` +
        `<nav class="campus-dropdown in-flow" aria-label="${isAdmin ? "Admin navigation" : "Navigation"}">` +
        `<span class="campus-dropdown-label">${isAdmin ? "Shortcuts" : "Menu"}</span></nav></div>`,
    );
  };

  if (shell === "head") { installInteractionGuard(); writeHead(); }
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
