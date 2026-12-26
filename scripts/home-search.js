import { STORAGE_KEYS, TIMEOUTS, LIMITS } from "./config.js";
import { PAGE_TITLE_BY_PATH } from "./site-sections.js?v=20261226-groupmealsearchgrouptripstatus726";

const cards = () => [...document.querySelectorAll(".service-grid .service-card")];
const dashboardCards = () => [...document.querySelectorAll(".campus-dashboard .dashboard-card")];
const shortcutCards = () => [...cards(), ...dashboardCards()];
const PINNED_KEY = STORAGE_KEYS.pinnedServices;

const pinIcon = (pinned) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z" ${pinned ? 'fill="currentColor"' : 'fill="none" stroke="currentColor"'} stroke-width="1.7" stroke-linejoin="round"/></svg>`;
const shareIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 19 19 5M10 5h9v9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const readPinned = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(PINNED_KEY) || "[]");
    return Array.isArray(stored) ? stored.filter((path) => typeof path === "string") : [];
  } catch (error) {
    console.error("Pinned links could not be read.", error);
    return [];
  }
};

const writePinned = (pinned) => {
  try { localStorage.setItem(PINNED_KEY, JSON.stringify(pinned)); } catch (error) { console.error("Pinned links could not be saved.", error); }
};

const syncPinButtons = () => {
  const pinned = new Set(readPinned());
  document.querySelectorAll(".pin-service[data-path]").forEach((button) => {
    const isPinned = pinned.has(button.dataset.path);
    button.innerHTML = pinIcon(isPinned);
    button.setAttribute("aria-pressed", String(isPinned));
    button.setAttribute("aria-label", isPinned ? "Unpin link" : "Pin link");
  });
};

const renderQuickAccess = () => {
  const section = document.querySelector("#quickAccess");
  const target = document.querySelector("#quickAccessGrid");
  if (!section || !target) return;
  const pinned = readPinned();
  const pinnedCards = pinned.map((path) => shortcutCards().find((card) => new URL(card.href, location.href).pathname === path)).filter(Boolean);
  section.hidden = !pinnedCards.length;
  target.replaceChildren(...pinnedCards.map((card) => {
    const link = document.createElement("a");
    link.className = "quick-access-link";
    link.href = card.href;
    const pagePath = new URL(card.href, location.href).pathname.replace(/\.html$/, "");
    link.textContent = (card.matches(".service-card") ? card.querySelector("strong") : null)?.textContent.replace(/\s+/g, " ").trim()
      || PAGE_TITLE_BY_PATH[pagePath]
      || card.querySelector(".dashboard-label")?.textContent.trim()
      || "Campus link";
    return link;
  }));
};

const enhanceCard = (card) => {
  if (card.dataset.enhanced === "true") return;
  card.dataset.enhanced = "true";
  const path = new URL(card.href, location.href).pathname;
  const button = document.createElement("button");
  button.className = "pin-service";
  button.type = "button";
  button.dataset.path = path;
  const isPinned = readPinned().includes(path);
  button.innerHTML = pinIcon(isPinned);
  button.setAttribute("aria-pressed", String(isPinned));
  button.setAttribute("aria-label", button.getAttribute("aria-pressed") === "true" ? "Unpin link" : "Pin link");
  button.addEventListener("click", (event) => {
    event.preventDefault();
    const pinned = readPinned();
    const next = pinned.includes(path) ? pinned.filter((item) => item !== path) : [...pinned, path].slice(-LIMITS.pinnedServicesMax);
    writePinned(next);
    syncPinButtons();
    renderQuickAccess();
  });
  card.append(button);
  const shareButton = document.createElement("button");
  shareButton.className = "share-service";
  shareButton.type = "button";
  shareButton.innerHTML = shareIcon;
  shareButton.setAttribute("aria-label", "Share link");
  shareButton.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const title = card.querySelector("strong")?.textContent.replace(/\s+/g, " ").trim() || "Campus link";
    const url = new URL(card.href, location.href).href;
    try {
      if (navigator.share) {
        await navigator.share({ title: `TheDayBoard — ${title}`, text: `Open ${title} on TheDayBoard`, url });
      } else {
        await navigator.clipboard.writeText(url);
        shareButton.textContent = "✓";
        window.setTimeout(() => { shareButton.innerHTML = shareIcon; }, TIMEOUTS.shareFeedbackMs);
      }
    } catch (error) {
      if (error?.name !== "AbortError") console.error("Link could not be shared.", error);
    }
  });
  card.append(shareButton);
};
cards().forEach(enhanceCard);
const serviceGrid = document.querySelector(".service-grid");
if (serviceGrid) {
  new MutationObserver((mutations) => {
    mutations.forEach((mutation) => mutation.addedNodes.forEach((node) => {
      if (node instanceof HTMLElement && node.matches(".service-card")) enhanceCard(node);
    }));
    syncPinButtons();
    renderQuickAccess();
  }).observe(serviceGrid, { childList: true });
}
document.querySelector("#clearQuickAccess")?.addEventListener("click", () => {
  writePinned([]);
  syncPinButtons();
  renderQuickAccess();
});
renderQuickAccess();

