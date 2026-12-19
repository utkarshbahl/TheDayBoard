// Modern messaging enhancements (Steps 8-9). Presentation only:
// existing messages.js owns data, realtime, sending and drafts.
// Renders nothing in classic mode.
import { STORAGE_KEYS, FLAGS } from "./config.js";

if (document.documentElement.dataset.ui === "modern") init();

function init() {
  const layout = document.querySelector(".messages-layout");
  const list = document.querySelector("#conversationList");
  const thread = document.querySelector("#messageList");
  const sidebar = document.querySelector(".people-sidebar");
  if (!layout || !list || !thread || !sidebar) return;
  document.documentElement.classList.add("m-msg-focus");
  const store = {
    get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } },
  };
  const tokenPx = (name) =>
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;

  // Density toggle (comfortable / compact), remembered.
  if (FLAGS.density) {
    const title = sidebar.querySelector(".conversation-list-title");
    const densityBtn = document.createElement("button");
    densityBtn.type = "button";
    densityBtn.className = "m-density-btn";
    const applyDensity = (compact) => {
      document.documentElement.classList.toggle("m-msg-compact", compact);
      densityBtn.textContent = compact ? "Comfortable" : "Compact";
      densityBtn.setAttribute("aria-pressed", String(compact));
      store.set(STORAGE_KEYS.msgDensity, compact ? "compact" : "comfortable");
    };
    densityBtn.addEventListener("click", () =>
      applyDensity(!document.documentElement.classList.contains("m-msg-compact")));
    title?.after(densityBtn);
    applyDensity(store.get(STORAGE_KEYS.msgDensity, "comfortable") === "compact");
  }

  // Filter chips driving the existing select (logic unchanged).
  const tools = sidebar.querySelector(".conversation-tools");
  const filter = document.querySelector("#conversationFilter");
  if (tools && filter) {
    const chips = document.createElement("div");
    chips.className = "m-filter-chips";
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Filter conversations");
    [...filter.options].forEach((option) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "m-filter-chip";
      chip.textContent = option.textContent.replace(/ chats$/, "");
      chip.dataset.value = option.value;
      chip.setAttribute("aria-pressed", String(filter.value === option.value));
      chip.addEventListener("click", () => {
        filter.value = option.value;
        filter.dispatchEvent(new Event("change", { bubbles: true }));
        syncChips();
      });
      chips.append(chip);
    });
    const syncChips = () => chips.querySelectorAll(".m-filter-chip").forEach((chip) =>
      chip.setAttribute("aria-pressed", String(chip.dataset.value === filter.value)));
    filter.addEventListener("change", syncChips);
    tools.after(chips);
  }

  // Resizable conversation list (desktop), remembered, clamped to tokens.
  const savedWidth = Number(store.get(STORAGE_KEYS.msgListWidth, 0));
  if (savedWidth) layout.style.setProperty("--m-msg-list-current", `${savedWidth}px`);
  const handle = document.createElement("div");
  handle.className = "m-msg-resize";
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "Resize conversation list");
  handle.tabIndex = 0;
  sidebar.after(handle);
  const setWidth = (width) => {
    const clamped = Math.min(tokenPx("--m-msg-list-max"),
      Math.max(tokenPx("--m-msg-list-min"), Math.round(width)));
    layout.style.setProperty("--m-msg-list-current", `${clamped}px`);
    handle.setAttribute("aria-valuenow", String(clamped));
    store.set(STORAGE_KEYS.msgListWidth, clamped);
  };
  handle.addEventListener("pointerdown", (event) => {
    if (!window.matchMedia("(min-width: 1024px)").matches) return; // breakpoint token convention
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = sidebar.getBoundingClientRect().width;
    const move = (e) => setWidth(startWidth + e.clientX - startX);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = tokenPx("--space-4") * (event.key === "ArrowRight" ? 1 : -1);
    setWidth(sidebar.getBoundingClientRect().width + step);
  });

  // Sidebar auto-collapse on this route; expand as overlay, pref untouched.
  document.addEventListener("click", (event) => {
    const btn = event.target.closest?.("[data-m-collapse]");
    if (!btn || !window.matchMedia("(min-width: 768px)").matches) return; // breakpoint token convention
    event.preventDefault();
    event.stopPropagation();
    const open = document.documentElement.classList.toggle("m-msg-nav-open");
    btn.setAttribute("aria-expanded", String(open));
  }, true);

  // Loading skeletons until real rows (or an empty/sign-in state) arrive.
  if (!list.children.length) {
    const skeleton = document.createElement("div");
    skeleton.className = "m-msg-skeletons";
    skeleton.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 6; i += 1) {
      const row = document.createElement("div");
      row.className = "m-skeleton m-msg-skeleton-row";
      skeleton.append(row);
    }
    list.append(skeleton);
    const clearSkeleton = () => skeleton.remove();
    new MutationObserver((_, observer) => {
      if ([...list.children].some((child) => child !== skeleton)) {
        clearSkeleton(); observer.disconnect();
      }
    }).observe(list, { childList: true });
    const status = document.querySelector("#messagesStatus");
    if (status && /sign in/i.test(status.textContent)) clearSkeleton();
    if (status) new MutationObserver((_, observer) => {
      if (/sign in/i.test(status.textContent)) { clearSkeleton(); observer.disconnect(); }
    }).observe(status, { childList: true, characterData: true, subtree: true });
    setTimeout(clearSkeleton, 8000);
  }

  // Bubble grouping: same sender within five minutes shares corners.
  const groupBubbles = () => {
    const bubbles = [...thread.querySelectorAll(".message-bubble")];
    bubbles.forEach((bubble, index) => {
      const prev = bubbles[index - 1];
      const next = bubbles[index + 1];
      const sameAs = (other, later) => other
        && other.classList.contains("is-mine") === bubble.classList.contains("is-mine")
        && Math.abs(Date.parse(other.querySelector("time")?.dateTime || "")
          - Date.parse(bubble.querySelector("time")?.dateTime || "")) < 300000
        && !(later ? other : bubble).previousElementSibling?.classList.contains("message-separator");
      bubble.classList.toggle("m-group-first", !sameAs(prev, false));
      bubble.classList.toggle("m-group-last", !sameAs(next, true));
      bubble.classList.toggle("m-group-mid", Boolean(sameAs(prev, false) && sameAs(next, true)));
    });
  };
  new MutationObserver(groupBubbles).observe(thread, { childList: true });
  groupBubbles();

  // Thread header avatar cloned from the active conversation row.
  const heading = document.querySelector("#threadHeading");
  const syncHeaderAvatar = () => {
    const activeAvatar = list.querySelector(
      '.conversation-item[aria-current="true"] .conversation-avatar');
    let slot = document.querySelector(".m-thread-avatar");
    if (!activeAvatar) { slot?.remove(); return; }
    if (!slot) {
      slot = document.createElement("span");
      slot.className = "m-thread-avatar";
      slot.setAttribute("aria-hidden", "true");
      heading?.before(slot);
    }
    if (slot.dataset.source !== activeAvatar.textContent + (activeAvatar.querySelector("img")?.src || "")) {
      slot.replaceChildren(...[...activeAvatar.childNodes].map((node) => node.cloneNode(true)));
      slot.querySelector(".m-presence-dot")?.remove();
      slot.dataset.source = activeAvatar.textContent + (activeAvatar.querySelector("img")?.src || "");
    }
  };
  new MutationObserver(syncHeaderAvatar).observe(list,
    { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current"] });
  syncHeaderAvatar();

  // Mobile two-screen state: tab bar auto-hides inside a thread.
  const syncThreadOpen = () => document.documentElement.classList.toggle(
    "m-msg-thread-open", layout.classList.contains("is-mobile-thread"));
  new MutationObserver(syncThreadOpen).observe(layout,
    { attributes: true, attributeFilter: ["class"] });
  syncThreadOpen();

  // Keyboard: size the app to the visual viewport so the composer
  // sits directly above the keyboard with no gap.
  const viewport = window.visualViewport;
  if (viewport) {
    const syncViewport = () => {
      document.documentElement.style.setProperty("--m-vv-h", `${viewport.height}px`);
      document.documentElement.classList.toggle("m-msg-keyboard",
        viewport.height < window.innerHeight - 120);
    };
    viewport.addEventListener("resize", syncViewport);
    viewport.addEventListener("scroll", syncViewport);
    syncViewport();
  }

  // Swipe-back from the left edge inside a thread (mobile).
  let swipeStart = null;
  layout.addEventListener("touchstart", (event) => {
    if (!window.matchMedia("(max-width: 767px)").matches) return; // breakpoint token convention
    if (!layout.classList.contains("is-mobile-thread")) return;
    const touch = event.touches[0];
    if (touch.clientX <= 24) swipeStart = { x: touch.clientX, y: touch.clientY };
  }, { passive: true });
  layout.addEventListener("touchmove", (event) => {
    if (!swipeStart) return;
    const touch = event.touches[0];
    const dx = touch.clientX - swipeStart.x;
    const dy = Math.abs(touch.clientY - swipeStart.y);
    if (dx > 0 && dy < 60) {
      layout.style.transform = `translateX(${Math.min(dx, 120)}px)`;
      layout.style.transition = "none";
    }
  }, { passive: true });
  const endSwipe = (event) => {
    if (!swipeStart) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - swipeStart.x;
    swipeStart = null;
    layout.style.transition = "";
    layout.style.transform = "";
    if (dx > 80) document.querySelector("#threadBack")?.click();
  };
  layout.addEventListener("touchend", endSwipe, { passive: true });
  layout.addEventListener("touchcancel", endSwipe, { passive: true });

  // Composer grows to the modern token max (classic cap stays classic).
  const body = document.querySelector("#messageBody");
  body?.addEventListener("input", () => {
    const max = tokenPx("--m-composer-max-h");
    body.style.height = "auto";
    body.style.height = `${Math.min(body.scrollHeight, max)}px`;
    body.style.overflowY = body.scrollHeight > max ? "auto" : "hidden";
  });
}
