// Shared page shell: the <head> boilerplate, nav
// bar that used to be copy-pasted into every HTML page (in 17 nav
// variants and 12 head variants). Pages now carry one placeholder tag
// per piece, and this file is the only place the markup lives:
//
//   <script src="scripts/site-shell.js?v=20261231-fix1049" data-shell="head"></script>
//   <script src="scripts/site-shell.js?v=20261231-fix1049" data-shell="loader"></script>
//   <script src="scripts/site-shell.js?v=20261231-fix1049" data-shell="nav"></script>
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
  const ICON = "assets/thedayboard-logo-square.svg?v=20261231-fix1049";
  const ICON_LIGHT = "assets/thedayboard-logo-light.svg?v=20261231-fix1049"; // mirrors SITE_CONFIG.logoLight

  const applyThemeBootstrap = () => {
    const root = document.documentElement;
    // Signed-out + sign-in required (cached from last visit): go straight
    // to sign-in before first paint, never render the dead home page.
    try {
      const returning = location.hash.includes("access_token") || location.search.includes("code=");
      const hasSession = Object.keys(localStorage).some((k) => k.includes("auth-token"));
      if (!minimal && !returning && !hasSession &&
          !/^\/signin(?:\.html)?\/?$/i.test(location.pathname)) {
        const url = new URL("/signin", location.href);
        url.searchParams.set("return", location.pathname + location.search);
        location.replace(url.href);
      }
    } catch {}
    // Mirrors resolveInitialTheme() in scripts/config.js (classic script
    // cannot import it): saved choice, else cached Admin default, else
    // central default dusk. Never reset to light and flip later.
    let theme = "dusk";
    try {
      const savedTheme = localStorage.getItem("lnmiit-theme");
      let cachedSettings = null;
      try { cachedSettings = JSON.parse(localStorage.getItem("dayboard-site-settings-v1") || "null"); } catch {}
      if (localStorage.getItem("dayboard-theme-enabled") === "false" || cachedSettings?.theme_enabled === "false") {
        theme = "light";
        root.dataset.themeEnabled = "false";
      } else if (savedTheme === "dusk" || savedTheme === "light") {
        theme = savedTheme;
      } else if (cachedSettings?.default_theme === "dusk" || cachedSettings?.default_theme === "light") {
        theme = cachedSettings.default_theme;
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
    try { const allowedW = ["doodle","plain","sky","sage","blush"]; localStorage.removeItem("thedayboard-personal-wallpaper-v1"); const w = localStorage.getItem("thedayboard-site-wallpaper-v1"); if (allowedW.includes(w)) root.dataset.wallpaper = w; } catch {}
    // Sitewide customisation pre-paint (Admin-set, cached) (mirrors CUSTOMISATION_GROUPS in
    // scripts/config.js; keep in sync) so choices never flash.
    try {
      const c = JSON.parse(localStorage.getItem("thedayboard-site-customisation-v1") || "null");
      const allowed = { accent:["default","blue","sky","mono"], glass:["clear","balanced","solid"], glassstyle:["default","prism","dome","crystal","frost"], blur:["light","default","heavy"], borders:["soft","default","strong"], contrast:["soft","default","high"], glow:["off","soft","default","strong"], depth:["on","off"], wallpaperdim:["none","soft","strong"], corners:["less","soft","round"], buttons:["pill","rounded"], width:["narrow","default","wide"], spacing:["compact","default","comfy"], text:["compact","default","large"], navcase:["caps","normal"], docklabels:["show","hide"] };
      if (c && typeof c === "object") for (const k of Object.keys(allowed)) if (allowed[k].includes(c[k])) root.dataset[k] = c[k];
    } catch {}
    // Animations removed sitewide (games kept):
    // motion is always off, whatever was customised before.
    root.dataset.motion = "off";
    // Paint the page background before CSS loads so the status-bar /
    // Dynamic Island strip never starts black in dusk (or white in light).
    root.style.backgroundColor = THEME_COLORS[theme];
    root.style.colorScheme = theme === "dusk" ? "dark" : "light";
    root.classList.add("enhanced-ui");
    // Quick-nav dock pages reserve mobile footer clearance pre-paint;
    // staff/offline/404 have no dock and keep safe-area-only padding.
    if (!/^\/(staff|offline|404)(?:\.html)?\/?$/i.test(location.pathname)) {
      root.classList.add("has-quick-nav");
    }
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
  const THEME_COLORS = { light: "#FBF8FC", dusk: "#131316" }; // ui-rules-ignore: theme-color literals; match --paper tokens
  const syncThemeColor = () => {
    const root = document.documentElement;
    const theme = root.dataset.theme === "dusk" ? "dusk" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = THEME_COLORS[theme];
    // color-scheme must name ONLY the active theme: "light dark" lets
    // iOS Safari tint its top/bottom chrome from the phone's OS scheme,
    // so a light-mode phone showed white bars around the dusk site.
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = theme === "dusk" ? "dark" : "light";
    root.style.backgroundColor = THEME_COLORS[theme];
    root.style.colorScheme = theme === "dusk" ? "dark" : "light";
    // In-site logo follows theme; favicon/OG/PWA stay dark (primary).
    document.querySelectorAll(".brand-mark,.footer-logo").forEach((img) => {
      const next = theme === "dusk" ? ICON : ICON_LIGHT;
      if (!img.src.endsWith(next)) img.src = next;
    });
  };

  const writeHead = () => {
    applyThemeBootstrap();
    const viewport = document.querySelector('meta[name="viewport"]');
    if (viewport && !viewport.content.includes("viewport-fit")) {
      viewport.content += ",viewport-fit=cover,interactive-widget=resizes-content";
    }
    // SEO/share tags are static in every HTML head (crawlers such as
    // WhatsApp do not run JS, so JS-injected OG tags never previewed).
    // This is only a fallback for a future page that forgets them: it
    // fills in whichever tags are missing and never duplicates one.
    const SITE_ORIGIN = "https://www.thedayboard.me"; // canonical origin for search/share, even on the old vercel host
    const cleanPath = location.pathname.replace(/\/index\.html$/, "/").replace(/\.html$/, "") || "/";
    const pageUrl = `${SITE_ORIGIN}${cleanPath}`;
    const shareImage = `${SITE_ORIGIN}/api/app-icon?size=512&v=20261225-revert732`;
    const escAttr = (value) => String(value).replace(/"/g, "&quot;");
    const pageTitle = escAttr(document.title);
    const pageDescription = escAttr(document.querySelector('meta[name="description"]')?.content || "");
    // Jam handy bar: warm the YouTube player API during head parsing
    // when this tab is in a room, so switching sections resumes with
    // the smallest possible gap. Mirrors STORAGE_KEYS.jamRoom and
    // EXTERNAL_URLS.youtubeIframeApi in scripts/config.js.
    let jamPreload = "";
    try {
      if (sessionStorage.getItem("thedayboard-jam-room-v1") &&
          !/^\/(listen|signin)(?:\.html)?\/?$/i.test(location.pathname)) {
        jamPreload =
          `<link rel="preconnect" href="https://www.youtube.com">` +
          `<link rel="preconnect" href="https://i.ytimg.com">` +
          `<link rel="modulepreload" href="scripts/jam-mini.js?v=20261231-fix1049">` +
          `<script async src="https://www.youtube.com/iframe_api"><\/script>`;
      }
    } catch {}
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
      `<meta name="theme-color" content="${THEME_COLORS[document.documentElement.dataset.theme] || THEME_COLORS.light}">` +
        `<meta name="color-scheme" content="${document.documentElement.dataset.theme === "dusk" ? "dark" : "light"}">` +
        (document.querySelector('link[rel="apple-touch-icon"]') ? "" :
          `<link rel="icon" href="${ICON}" type="image/svg+xml">` +
          `<link rel="icon" href="/api/app-icon?size=192&v=20261225-revert732" type="image/png" sizes="192x192">` +
          `<link rel="apple-touch-icon" sizes="180x180" href="/api/app-icon?size=180&v=20261225-revert732">`) +
        seoTags + jamPreload +
        `<meta name="apple-mobile-web-app-title" content="${SITE_NAME}">` +
        `<link rel="preconnect" href="https://fonts.googleapis.com">` +
        `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` +
        `<link rel="preconnect" href="https://esm.sh" crossorigin>` +
        `<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400..800&display=swap" rel="stylesheet">` +
        `<style>html:not(.nav-built) .nav,html:not(.nav-built) .dayboard-quick-nav{visibility:hidden}</style>` +
        `<link rel="stylesheet" href="styles/tokens.css?v=20261231-fix1049">` +
        `<link rel="stylesheet" href="styles/styles.css?v=20261231-fix1049">` +
        `<link rel="stylesheet" href="styles/nav-rail.css?v=20261231-fix1049">` +
        `<link rel="stylesheet" href="styles/material.css?v=20261231-fix1049">` +
        `<script defer src="scripts/animations.js?v=20261231-fix1049"><\/script>` +
        `<script type="module" src="scripts/site-chrome.js?v=20261231-fix1049"><\/script>` +
        `<script type="module" src="scripts/error-monitor.js?v=20261231-fix1049"><\/script>` +
        `<script type="speculationrules">${JSON.stringify({prefetch:[{where:{and:[{href_matches:"/*"},{not:{href_matches:"/(admin|signin|staff|offline)"}}]},eagerness:"moderate"}]})}<\/script>`
    );
    syncThemeColor();
    new MutationObserver(syncThemeColor).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
      childList: true,
      subtree: true,
    });
  };

  // Interaction guard: a resumed/restored mobile PWA must never come back
  // with taps dead while scrolling still works. That symptom is a
  // full-screen layer (loader, modal, scrim) left over the page, or stale
  // JS after a service-worker update. This classic script runs on every
  // page before any module, so the failsafes live here, not in nav.js
  // (whose import chain can stall on a slow network and leave the loader
  // up forever).
  const LOADER_MAX_MS = 6000; // mirrors TIMEOUTS.loaderMaxMs in scripts/config.js
  const OVERLAY_SELECTOR =
    ".cmdk-modal,.admin-modal,.crop-modal,.campus-menu-bubble";
  const installInteractionGuard = () => {
    if (window.__dayboardInteractionGuard) return;
    window.__dayboardInteractionGuard = true;
    const root = document.documentElement;

    const dismissLoader = () => {
      // Content reveal only. Never add nav-built here: that revealed the
      // unbuilt logo + theme placeholder whenever nav.js was slow/failed.
      // The nav stays hidden until nav.js has actually built its links.
      root.classList.add("dayboard-ready");
    };
    // Content must never sit blank/blurred waiting on the module graph
    // or auth: signed-out visitors were already redirected pre-paint, so
    // a stored session (or the sign-in page) can reveal on a short timer
    // from this classic script, independent of every module.
    const revealContentEarly = () => {
      let hasSession = false;
      try { hasSession = Object.keys(localStorage).some((k) => k.includes("auth-token")); } catch {}
      const returning = location.hash.includes("access_token") || location.search.includes("code=");
      if (hasSession || /^\/(signin|admin|staff|offline)(?:\.html)?\/?$/i.test(location.pathname)) {
        dismissLoader();
      } else if (!returning) {
        // No session and not sign-in: pre-paint redirect should have run;
        // if it was blocked, go now instead of revealing a dead page.
        try {
          const url = new URL("/signin", location.href);
          url.searchParams.set("return", location.pathname + location.search);
          location.replace(url.href);
        } catch { dismissLoader(); }
      }
    };
    window.setTimeout(revealContentEarly, 1200);
    // Reveal-animation failsafe: nothing may stay opacity-0 if the
    // observer/module that was meant to reveal it never ran.
    window.setTimeout(() => {
      document.querySelectorAll(".anim-reveal:not(.anim-in)").forEach((el) => el.classList.add("anim-in"));
      document.querySelectorAll("[data-reveal]:not(.is-revealed)").forEach((el) => el.classList.add("is-revealed"));
    }, 2500);
    // Nav failsafe: if nav.js never built the links (stale-cache module
    // failure), retry it once with the current asset version instead of
    // showing the placeholder or leaving the bar missing forever.
    window.setTimeout(() => {
      if (root.classList.contains("nav-built") || window.__dayboardNavStarted) return;
      if (/^\/(admin|staff)(?:\.html)?\/?$/i.test(location.pathname)) return;
      if (document.querySelector(".nav-links")?.children.length) return;
      const retry = document.createElement("script");
      retry.type = "module";
      retry.src = "scripts/nav.js?v=20261231-fix1049";
      document.head.append(retry);
    }, 4000);
    // Loader failsafe: reveal the page even if auth/module loading hangs,
    // and remove the loader node once the page is ready so it can never
    // sit invisibly over the content intercepting taps.
    const loaderDeadline = Date.now() + LOADER_MAX_MS;
    const watchLoader = () => {
      if (root.classList.contains("dayboard-ready")) {
        return;
      }
      if (Date.now() >= loaderDeadline) {
        // Auth never settled: if there is no stored session and sign-in
        // is required, redirect instead of revealing the signed-out page.
        let hasSession = false;
        try { hasSession = Object.keys(localStorage).some((k) => k.includes("auth-token")); } catch {}
        if (!hasSession && !/^\/signin(?:\.html)?\/?$/i.test(location.pathname)) {
          try {
            const url = new URL("/signin", location.href);
            url.searchParams.set("return", location.pathname + location.search);
            location.replace(url.href);
            return;
          } catch {}
        }
        dismissLoader();
        return;
      }
      window.setTimeout(watchLoader, 400);
    };
    window.setTimeout(watchLoader, 400);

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
        // Only dismiss if auth already settled; a bfcache restore of a
        // signed-out page must stay covered until nav.js redirects.
        if (root.classList.contains("dayboard-ready")) dismissLoader();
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
    document.addEventListener("touchstart", (e) => prefetchLink(intentTarget(e)), { passive: true });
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

    // One shared throttle with offline-prompt.js: mirrors
    // LIVE.swUpdateCheckMs / STORAGE_KEYS.swLastUpdateCheck in
    // scripts/config.js (classic script: cannot import it).
    const checkForSwUpdate = () => {
      if (!("serviceWorker" in navigator)) return;
      const now = Date.now();
      try {
        const last = Number(localStorage.getItem(
          "thedayboard-sw-update-check-v1")) || 0;
        if (now - last < 5 * 60 * 1000) return;
        localStorage.setItem("thedayboard-sw-update-check-v1", String(now));
      } catch {}
      navigator.serviceWorker.getRegistrations()
        .then((regs) => regs.forEach((r) => r.update()))
        .catch(() => {});
    };
    // Reload-on-new-worker (once, guarded, deferred during
    // call/Jam/composing) lives in scripts/offline-prompt.js.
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
      const inset = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
      // Only drive layout from the visual viewport while typing: on
      // load, iOS chrome collapsing fires resize/scroll and rewriting
      // --visual-height in px made the page visibly resize/jitter
      // under the loader. Unfocused, the central 100dvh token stands.
      const setVar = (name, value) => {
        if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
      };
      setVar("--keyboard-inset", `${textFieldFocused ? inset : 0}px`);
      if (textFieldFocused) {
        setVar("--visual-height", `${Math.round(visualHeight)}px`);
        setVar("--visual-top", `${Math.round(vv?.offsetTop || 0)}px`);
      } else {
        root.style.removeProperty("--visual-height");
        root.style.removeProperty("--visual-top");
      }
      const open = textFieldFocused &&
        (inset > KEYBOARD_MIN_INSET_PX || visualHeight < maxVisualHeight - KEYBOARD_MIN_INSET_PX);
      const wasOpen = root.classList.contains("keyboard-open");
      root.classList.toggle("keyboard-open", open);
      if (open) {
        const list = document.querySelector(".message-list");
        if (list) requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
      }
    };
    document.addEventListener("focusin", (e) => {
      if (!isTextField(e.target)) return;
      textFieldFocused = true;
      syncKeyboard();
      requestAnimationFrame(syncKeyboard);
      window.setTimeout(syncKeyboard, 100);
      window.setTimeout(syncKeyboard, 350);
      window.setTimeout(syncKeyboard, 650);
    });
    document.addEventListener("focusout", (e) => {
      if (!isTextField(e.target) || isTextField(e.relatedTarget)) return;
      textFieldFocused = false;
      window.setTimeout(syncKeyboard, 50);
    });
    window.visualViewport?.addEventListener("resize", syncKeyboard);
    window.visualViewport?.addEventListener("scroll", syncKeyboard);
    window.addEventListener("resize", syncKeyboard);
    window.addEventListener("orientationchange", () => {
      maxVisualHeight = window.innerHeight;
      window.setTimeout(syncKeyboard, 350);
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      if (root.classList.contains("dayboard-ready")) {
      }
      neutraliseInvisibleOverlays();
      checkForSwUpdate();
    });
  };

  const writeLoader = () => {
    document.write(
        // Prism Warp displacement filter (backdrop-filter url() in tokens).
        `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>` +
        `<filter id="dayboard-prism" x="-5%" y="-5%" width="110%" height="110%">` +
        `<feTurbulence type="fractalNoise" baseFrequency="0.012 0.02" numOctaves="2" seed="7" result="noise"/>` +
        `<feDisplacementMap in="SourceGraphic" in2="noise" scale="26" xChannelSelector="R" yChannelSelector="G"/>` +
        `</filter></defs></svg>`,
    );
  };

  const themeToggle = (extra = "") =>
    `<button class="theme-toggle" ${extra}type="button" aria-label="Toggle theme" aria-pressed="false">` +
    `<span class="theme-toggle-dot" aria-hidden="true"></span>` +
    `<span data-theme-toggle-label>Light</span></button>`;

  const writeNav = () => {
    if (variant === "staff") {
      document.write(
        `<nav class="nav wrap">` +
          `<a class="brand" href="/" aria-label="${SITE_NAME} home"><img class="brand-mark" src="${ICON}" alt="" width="512" height="512" fetchpriority="high" decoding="async"></a>` +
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
        `<a class="brand brand-desktop" href="/" aria-label="${SITE_NAME} home"><img class="brand-mark" src="${ICON}" alt="" width="512" height="512" fetchpriority="high" decoding="async"></a>` +
        `<details class="campus-menu"><summary class="campus-trigger">` +
        `<img class="brand-mark" src="${ICON}" alt="${SITE_NAME}" width="512" height="512" fetchpriority="high" decoding="async">` +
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
    // Admin/staff nav markup is final as written (no nav.js to build
    // links), so reveal it now; normal pages reveal from nav.js.
    if (variant === "admin" || variant === "staff") document.documentElement.classList.add("nav-built");
    const menu = document.querySelector(".campus-menu");
    const bubble = document.querySelector(".campus-menu-bubble");
    if (menu && bubble) {
      document.body.append(bubble);
      menu.addEventListener("toggle", () => { bubble.hidden = !menu.open; });
      bubble.addEventListener("click", (e) => { if (e.target.closest("a")) menu.open = false; });
    }
  }
})();
