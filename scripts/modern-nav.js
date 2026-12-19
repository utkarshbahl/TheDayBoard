// Modern desktop navigation (Step 5). Renders only under
// [data-ui="modern"]; classic shell is untouched.
import { NAV_GROUPS } from "./site-sections.js";
import { FLAGS } from "./config.js";
let supabase = null;
import { readCachedProfile, getInitials, isSafeAvatarUrl } from "./profile-utils.js";

if (document.documentElement.dataset.ui === "modern") init();

const ICONS = {
  home: "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13h.01M11 12h1v4h1",
  login: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3",
  shield: "M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3Z",
  desk: "M3 7h18M5 7v13M19 7v13M3 12h18",
  shirt: "M8 4 3 7l2 4 2-1v10h10V10l2 1 2-4-5-3a4 4 0 0 1-8 0Z",
  utensils: "M7 3v8M4 3v4a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 0-3 3-3 6 0 2 1 3 3 3v9",
  bus: "M4 16V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v10M4 16h16M4 16v3M20 16v3M7 19h.01M17 19h.01M4 11h16",
  map: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14M15 6v14",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14ZM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5",
  calendar: "M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Zm-1 5h16M8 3v4M16 3v4",
  briefcase: "M3 8h18v11H3zM9 8V5h6v3M3 13h18",
  users: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 0 1 0 8m4 5v-2a4 4 0 0 0-3-3.87M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  poll: "M5 20V10M12 20V4M19 20v-7",
  coffee: "M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9Zm13 1h2a3 3 0 0 1 0 6h-2M7 5c0-1 1-1 1-2M11 5c0-1 1-1 1-2",
  split: "M12 3v18M7 7.5c0-1.7 2.2-3 5-3s5 1.3 5 3-2 2.6-5 3.2-5 1.5-5 3.3 2.2 3 5 3 5-1.3 5-3",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm10 3-4.3-4.3",
  messages: "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z",
  code: "M8 8 4 12l4 4m8-8 4 4-4 4m-3-10-2 12",
  profile: "M20 21a8 8 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  bell: "M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7M10 20a2 2 0 0 0 4 0",
  pin: "M9 4h6l-1 6 3 3H7l3-3-1-6Zm3 9v7",
  chevron: "m9 6 6 6-6 6",
  collapse: "M15 6l-6 6 6 6M20 4v16",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  close: "M6 6l12 12M18 6L6 18",
};
const svg = (name) =>
  `<svg class="m-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name] || ICONS.home}"/></svg>`;
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } },
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function init() {
  const shell = document.querySelector("[data-modern-shell]");
  if (!shell) return;
  try { supabase = (await import("./supabase.js")).supabase; } catch { supabase = null; }
  const { data } = supabase ? await supabase.auth.getSession().catch(() => ({ data: {} })) : { data: {} };
  const session = data?.session;
  const isAdmin = session?.user?.app_metadata?.role === "admin";
  const profile = session ? readCachedProfile(session.user.id) : null;
  const name = profile?.display_name || session?.user?.user_metadata?.full_name || "Profile";
  const avatarUrl = profile?.avatar_url || session?.user?.user_metadata?.avatar_url || "";
  const current = location.pathname.replace(/\.html$/, "") || "/";
  const collapsed = store.get("dayboard-modern-sidebar-collapsed", false);
  const pins = store.get("dayboard-modern-pins", []);
  const closedGroups = store.get("dayboard-modern-closed-groups", []);
  const allItems = NAV_GROUPS.flatMap((g) => g.items).filter((i) => !i.adminOnly || isAdmin);
  const itemHtml = (item) => {
    const active = item.route === current || (item.route === "/" && current === "/index");
    const pinned = pins.includes(item.id);
    return `<div class="m-nav-row${active ? " is-active" : ""}">
      <a class="m-nav-item" href="${item.route}.html" ${active ? 'aria-current="page"' : ""} title="${esc(item.label)}">
        ${svg(item.icon)}<span class="m-nav-label">${esc(item.label)}</span>
        ${item.shortcut ? `<kbd class="m-nav-kbd">${esc(item.shortcut.toUpperCase())}</kbd>` : ""}
      </a>
      ${FLAGS.pins ? `<button type="button" class="m-pin${pinned ? " is-pinned" : ""}" data-pin="${item.id}" aria-label="${pinned ? "Unpin" : "Pin"} ${esc(item.label)}">${svg("pin")}</button>` : ""}
    </div>`;
  };
  const group = NAV_GROUPS.find((g) => g.items.some((i) => i.route === current));
  const pinnedItems = pins.map((id) => allItems.find((i) => i.id === id)).filter(Boolean);
  shell.hidden = false;
  shell.innerHTML = `
  <header class="m-topbar m-glass">
    <a class="m-logo" href="index.html" aria-label="TheDayBoard home"><img src="assets/ethers-club-logo.png" alt="TheDayBoard"></a>
    <span class="m-topbar-title" aria-hidden="true">${esc(document.title.split("|")[0].trim())}</span>
    <div class="m-topbar-actions">
      <button type="button" class="m-search-pill" data-m-search>${svg("search")}<span>Search</span><kbd>Ctrl K</kbd></button>
      <button type="button" class="m-icon-btn m-bell" data-m-alerts aria-label="Alerts" aria-expanded="false">${svg("bell")}<span class="m-badge m-badge-dot" data-m-alert-dot hidden></span></button>
      ${isAdmin ? `<button type="button" class="m-ui-toggle" data-m-ui-toggle aria-label="Switch whole site to classic UI (admin)"><span>Classic</span><span class="is-on">Modern</span></button>` : ""}
      <button type="button" class="m-avatar-btn" data-m-profile aria-label="Profile menu" aria-expanded="false">
        <span class="m-avatar">${avatarUrl && isSafeAvatarUrl(avatarUrl) ? `<img src="${esc(avatarUrl)}" alt="">` : esc(getInitials(name))}</span>
      </button>
    </div>
    <div class="m-popover m-alerts" data-m-alerts-panel hidden role="dialog" aria-label="Alerts">
      <div class="m-popover-head"><strong>Alerts</strong><button type="button" class="m-link-btn" data-m-mark-read>Mark all read</button></div>
      <div data-m-alerts-list><p class="m-muted">No alerts right now.</p></div>
    </div>
    <div class="m-popover m-profile-menu" data-m-profile-panel hidden role="menu">
      <a role="menuitem" href="profile.html">Profile</a>
      <div class="m-menu-label">Theme</div>
      <button type="button" role="menuitem" data-m-theme="light">Light</button>
      <button type="button" role="menuitem" data-m-theme="dusk">Dark</button>
      <button type="button" role="menuitem" data-m-theme="system">System</button>
      <a role="menuitem" href="profile.html">Settings</a>
      <a role="menuitem" href="profile.html">Notification settings</a>
      ${isAdmin ? `<a role="menuitem" href="admin.html">Admin Center</a>` : ""}
      ${session ? `<button type="button" role="menuitem" data-m-signout>Sign out</button>` : `<a role="menuitem" href="signin.html">Sign in</a>`}
    </div>
  </header>
  <aside class="m-sidebar${collapsed ? " is-collapsed" : ""}" aria-label="Primary">
    <nav class="m-sidebar-scroll"><div class="m-glide" aria-hidden="true"></div>
      ${pinnedItems.length ? `<div class="m-group"><div class="m-group-label">Pinned</div>${pinnedItems.map(itemHtml).join("")}</div>` : ""}
      ${NAV_GROUPS.filter((g) => g.id !== "more").map((group) => {
        const items = group.items.filter((i) => !i.adminOnly || isAdmin);
        if (!items.length) return "";
        const closed = closedGroups.includes(group.id);
        return `<div class="m-group" data-group="${group.id}">
          ${group.label ? `<button type="button" class="m-group-toggle" data-m-group="${group.id}" aria-expanded="${!closed}"><span class="m-group-label">${group.label}</span>${svg("chevron")}</button>` : ""}
          <div class="m-group-items"${closed ? " hidden" : ""}>${items.map(itemHtml).join("")}</div>
        </div>`;
      }).join("")}
    </nav>
    <button type="button" class="m-collapse-btn" data-m-collapse aria-label="Toggle sidebar">${svg("collapse")}<span class="m-nav-label">Collapse</span></button>
  </aside>
  <div class="m-backdrop" data-m-backdrop hidden></div>
  <nav class="m-tabbar m-glass" aria-label="Primary mobile">
    ${[["home","Home","home"],["campus","Campus","map"],["academics","Academics","book"],["career","Career","briefcase"],["more","More","grid"]].map(([id,label,icon]) => {
      const active = id === "home" ? (current === "/" || current === "/index") : group?.id === id;
      return `<button type="button" class="m-tab${active ? " is-active" : ""}" data-m-tab="${id}" ${active ? 'aria-current="page"' : ""}>${svg(icon)}<span>${label}</span></button>`;
    }).join("")}
  </nav>
  <div class="m-sheet-backdrop" data-m-sheet-backdrop hidden></div>
  <section class="m-sheet" data-m-sheet hidden role="dialog" aria-modal="true" aria-label="Menu">
    <div class="m-sheet-handle" data-m-sheet-handle aria-hidden="true"></div>
    <div class="m-sheet-head"><strong data-m-sheet-title>More</strong>
      <button type="button" class="m-icon-btn" data-m-sheet-close aria-label="Close">${svg("close")}</button></div>
    <div class="m-sheet-body" data-m-sheet-body></div>
  </section>`;
  document.documentElement.classList.toggle("m-sidebar-collapsed", collapsed);

  // Skip link + live region (Step 7 a11y).
  const mainEl = document.querySelector("main");
  if (mainEl && !mainEl.id) mainEl.id = "main-content";
  if (!document.querySelector(".m-skip")) {
    const skip = document.createElement("a");
    skip.className = "m-skip"; skip.href = "#main-content"; skip.textContent = "Skip to content";
    document.body.prepend(skip);
    const live = document.createElement("div");
    live.className = "m-live"; live.setAttribute("aria-live", "polite");
    live.textContent = document.title;
    document.body.append(live);
  }
  // Breadcrumb above page title.
  const main = document.querySelector("main");
  const item = allItems.find((i) => i.route === current);
  if (main && item && group?.label) {
    const crumb = document.createElement("nav");
    crumb.className = "m-breadcrumb";
    crumb.setAttribute("aria-label", "Breadcrumb");
    crumb.textContent = `${group.label} / ${item.label}`;
    main.prepend(crumb);
  }

  // Glide indicator to active item.
  const glide = shell.querySelector(".m-glide");
  const positionGlide = () => {
    const active = shell.querySelector(".m-nav-row.is-active .m-nav-item");
    if (!active || !FLAGS.glideIndicator) { glide.hidden = true; return; }
    glide.hidden = false;
    glide.style.transform = `translateY(${active.offsetTop}px)`;
    glide.style.height = `${active.offsetHeight}px`;
  };
  requestAnimationFrame(positionGlide);
  addEventListener("resize", positionGlide);

  import("./command-palette.js?v=5").catch(() => {});
  // Popovers.
  const panels = { alerts: shell.querySelector("[data-m-alerts-panel]"), profile: shell.querySelector("[data-m-profile-panel]") };
  const closePanels = () => Object.values(panels).forEach((p) => { p.hidden = true; });
  const togglePanel = (key, btn) => {
    const open = panels[key].hidden;
    closePanels();
    panels[key].hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) panels[key].querySelector("a,button")?.focus();
  };
  shell.querySelector("[data-m-alerts]").addEventListener("click", (e) => togglePanel("alerts", e.currentTarget));
  shell.querySelector("[data-m-profile]").addEventListener("click", (e) => togglePanel("profile", e.currentTarget));
  document.addEventListener("click", (e) => { if (!shell.contains(e.target)) closePanels(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanels(); });

  shell.querySelector("[data-m-ui-toggle]")?.addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    const { switchUiVersion } = await import("./ui-mode-switch.js");
    const ok = await switchUiVersion("classic");
    if (!ok) e.currentTarget.disabled = false;
  });
  import("./ui-mode-switch.js").then((m) => m.showPendingUiToast()).catch(() => {});
  shell.querySelector("[data-m-search]").addEventListener("click", async () => {
    const palette = await import("./command-palette.js");
    palette.openCommandPalette();
  });
  shell.querySelector("[data-m-collapse]").addEventListener("click", () => {
    const next = !document.documentElement.classList.contains("m-sidebar-collapsed");
    document.documentElement.classList.toggle("m-sidebar-collapsed", next);
    shell.querySelector(".m-sidebar").classList.toggle("is-collapsed", next);
    store.set("dayboard-modern-sidebar-collapsed", next);
    requestAnimationFrame(positionGlide);
  });
  shell.addEventListener("click", (e) => {
    const pin = e.target.closest("[data-pin]");
    if (pin) {
      const id = pin.dataset.pin;
      const next = pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id].slice(-5);
      store.set("dayboard-modern-pins", next);
      location.reload();
      return;
    }
    const groupBtn = e.target.closest("[data-m-group]");
    if (groupBtn) {
      const id = groupBtn.dataset.mGroup;
      const items = groupBtn.nextElementSibling;
      const closed = !items.hidden;
      items.hidden = closed;
      groupBtn.setAttribute("aria-expanded", String(!closed));
      store.set("dayboard-modern-closed-groups",
        closed ? [...closedGroups, id] : closedGroups.filter((g) => g !== id));
      requestAnimationFrame(positionGlide);
    }
  });
  shell.querySelectorAll("[data-m-theme]").forEach((btn) => btn.addEventListener("click", () => {
    const choice = btn.dataset.mTheme;
    const theme = choice === "system"
      ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dusk" : "light") : choice;
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("lnmiit-theme", theme); } catch { /* ignore */ }
    closePanels();
  }));
  shell.querySelector("[data-m-signout]")?.addEventListener("click", async () => {
    await supabase?.auth.signOut();
    location.href = "signin.html";
  });

  // Alerts from existing announcement setting.
  try {
    if (!supabase) throw new Error("offline");
    const { data: rows } = await supabase.from("site_settings")
      .select("key,value").in("key", ["announcement_text", "announcement_visible"]);
    const map = Object.fromEntries((rows || []).map((r) => [r.key, r.value]));
    if (map.announcement_visible === "true" && map.announcement_text) {
      const read = store.get("dayboard-modern-alerts-read", "");
      const unread = read !== map.announcement_text;
      shell.querySelector("[data-m-alert-dot]").hidden = !unread;
      shell.querySelector("[data-m-alerts-list]").innerHTML =
        `<div class="m-group-label">Today</div><div class="m-alert-item">${svg("bell")}<span>${esc(map.announcement_text)}</span>${unread ? `<span class="m-badge m-badge-dot"></span>` : ""}</div>`;
      shell.querySelector("[data-m-mark-read]").addEventListener("click", () => {
        store.set("dayboard-modern-alerts-read", map.announcement_text);
        shell.querySelector("[data-m-alert-dot]").hidden = true;
        closePanels();
      });
    }
  } catch { /* alerts optional */ }


  // Step 6: tablet drawer, mobile tab bar, bottom sheet.
  const backdrop = shell.querySelector("[data-m-backdrop]");
  const sidebarEl = shell.querySelector(".m-sidebar");
  const closeDrawer = () => {
    document.documentElement.classList.remove("m-drawer-open");
    backdrop.hidden = true;
  };
  backdrop.addEventListener("click", closeDrawer);
  const origCollapse = shell.querySelector("[data-m-collapse]");
  origCollapse.addEventListener("click", () => {
    if (innerWidth >= 768 && innerWidth < 1024) {
      const open = document.documentElement.classList.toggle("m-drawer-open");
      backdrop.hidden = !open;
    }
  });

  const sheet = shell.querySelector("[data-m-sheet]");
  const sheetBackdrop = shell.querySelector("[data-m-sheet-backdrop]");
  const sheetBody = sheet.querySelector("[data-m-sheet-body]");
  const sheetTitle = sheet.querySelector("[data-m-sheet-title]");
  let lastFocus = null;
  const closeSheet = () => {
    sheet.hidden = true; sheetBackdrop.hidden = true;
    document.body.style.overflow = "";
    sheet.style.transform = "";
    lastFocus?.focus?.();
  };
  const openSheet = (title, html, full = false) => {
    lastFocus = document.activeElement;
    sheetTitle.textContent = title;
    sheetBody.innerHTML = html;
    sheet.classList.toggle("is-full", full);
    sheet.hidden = false; sheetBackdrop.hidden = false;
    document.body.style.overflow = "hidden";
    sheet.querySelector("[data-m-sheet-close]").focus();
  };
  sheetBackdrop.addEventListener("click", closeSheet);
  sheet.querySelector("[data-m-sheet-close]").addEventListener("click", closeSheet);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeSheet(); closeDrawer(); }
    if (e.key === "Tab" && !sheet.hidden) {
      const focusables = [...sheet.querySelectorAll("a,button")].filter((el) => !el.hidden);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  // Drag to dismiss (button alternatives always available).
  let dragY = null;
  const handle = sheet.querySelector("[data-m-sheet-handle]");
  handle.addEventListener("pointerdown", (e) => { dragY = e.clientY; handle.setPointerCapture(e.pointerId); });
  handle.addEventListener("pointermove", (e) => {
    if (dragY === null) return;
    const dy = Math.max(0, e.clientY - dragY);
    sheet.style.transform = `translateY(${dy}px)`;
  });
  handle.addEventListener("pointerup", (e) => {
    const dy = dragY === null ? 0 : e.clientY - dragY;
    dragY = null;
    if (dy > 90) closeSheet(); else sheet.style.transform = "";
  });

  const groupCards = (groupId) => {
    const g = NAV_GROUPS.find((x) => x.id === groupId);
    const items = (g?.items || []).filter((i) => !i.adminOnly || isAdmin);
    return `<div class="m-group-cards">${items.map((i) =>
      `<a class="m-group-card" href="${i.route}.html">${svg(i.icon)}<span><strong>${esc(i.label)}</strong><small>${esc(g.label || "")}</small></span></a>`).join("")}</div>`;
  };
  const moreGrid = () => `
    <div class="m-more-grid">${allItems.map((i) =>
      `<a class="m-more-cell" href="${i.route}.html">${svg(i.icon)}<span>${esc(i.label)}</span></a>`).join("")}</div>
    <div class="m-sheet-links">
      <button type="button" data-m-sheet-theme>Toggle theme</button>
      <a href="profile.html">Profile</a>
      <a href="profile.html">Settings</a>
      ${isAdmin ? `<a href="admin.html">Admin Center</a>` : ""}
    </div>`;
  shell.querySelectorAll("[data-m-tab]").forEach((tab) => tab.addEventListener("click", () => {
    const id = tab.dataset.mTab;
    shell.querySelectorAll("[data-m-tab]").forEach((t) => t.classList.toggle("is-active", t === tab));
    if (id === "home") { location.href = "index.html"; return; }
    if (id === "more") { openSheet("More", moreGrid()); return; }
    const g = NAV_GROUPS.find((x) => x.id === id);
    openSheet(g?.label || id, groupCards(id), true);
  }));
  sheetBody.addEventListener("click", (e) => {
    if (e.target.closest("[data-m-sheet-theme]")) {
      const next = document.documentElement.dataset.theme === "dusk" ? "light" : "dusk";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("lnmiit-theme", next); } catch { /* ignore */ }
    }
  });
  // Hide tab bar while typing (keyboard open).
  document.addEventListener("focusin", (e) => {
    if (e.target.matches("input,textarea,select,[contenteditable]"))
      document.documentElement.classList.add("m-keyboard-open");
  });
  document.addEventListener("focusout", () =>
    document.documentElement.classList.remove("m-keyboard-open"));

  // Scroll title fade.
  if (FLAGS.scrollTitle) {
    addEventListener("scroll", () => {
      shell.querySelector(".m-topbar-title")?.classList.toggle("is-visible", scrollY > 160);
    }, { passive: true });
  }
}
