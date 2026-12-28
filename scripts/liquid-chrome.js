// Liquid glass on floating chrome only (nav, rail/dock, menus,
// Jam handy bar, floating modal/toast chrome) via the vendored
// @avenra/liquid-glass v1.2.0 (MIT, see vendor licence file).
// Cards, bubbles and rows keep the normal frosted glass.
// Chromium gets real SVG-displacement refraction; Safari/iPhone
// gets the package blur+saturate fallback. Any failure leaves the
// existing glass untouched.
import { LIQUID_CHROME } from "./config.js";

const root = document.documentElement;
const applied = new Map();
let loadPromise = null;
let refreshTimer = null;

// Chromium only: Safari/iPhone cannot do displacement and the
// package blur fallback washed nav/dock content into blobs.
const chromium = Boolean(window.chrome) && !/(iPhone|iPad|iPod)/.test(navigator.userAgent);
const enabled = () =>
  chromium &&
  root.dataset.liquidchrome !== "off" &&
  (!root.dataset.glassstyle || root.dataset.glassstyle === "default");

function loadVendor() {
  loadPromise ??= new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = LIQUID_CHROME.styleUrl;
    document.head.append(link);
    const script = document.createElement("script");
    script.src = LIQUID_CHROME.scriptUrl;
    script.defer = true;
    script.onload = () => resolve(window.LiquidGlass || null);
    script.onerror = () => resolve(null);
    document.head.append(script);
  });
  return loadPromise;
}

function destroy(el) {
  const entry = applied.get(el);
  if (!entry) return;
  applied.delete(el);
  el.classList.remove("liquid-chrome-applied");
  try { entry.handle?.destroy?.(); } catch { /* already gone */ }
  el.querySelectorAll(":scope > .lg-inner, :scope > .lg-clone").forEach((n) => n.remove());
}

function destroyAll() {
  [...applied.keys()].forEach(destroy);
}

async function refresh() {
  if (!enabled()) { destroyAll(); return; }
  const api = await loadVendor();
  if (!api?.createLiquidGlass || !enabled()) return;
  const seen = new Set();
  for (const el of document.querySelectorAll(LIQUID_CHROME.selectors.join(","))) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    // Never glass on glass: skip chrome nested inside applied
    // chrome, except floating menus/modals that live inside the
    // nav in the DOM but render as separate floating surfaces.
    const floating = el.matches(".campus-dropdown, .cmdk-dialog, .dayboard-message-toast, .admin-modal-card, .crop-modal-card");
    if (!floating && [...applied.keys()].some((host) => host !== el && host.contains(el))) continue;
    seen.add(el);
    const entry = applied.get(el);
    if (entry &&
        Math.abs(entry.width - rect.width) <= LIQUID_CHROME.resizeTolerancePx &&
        Math.abs(entry.height - rect.height) <= LIQUID_CHROME.resizeTolerancePx) continue;
    if (entry) destroy(el);
    try {
      const handle = api.createLiquidGlass(el, { ...LIQUID_CHROME.options });
      el.classList.add("liquid-chrome-applied");
      applied.set(el, { handle, width: rect.width, height: rect.height });
    } catch { /* silent fallback to frosted glass */ }
  }
  for (const el of [...applied.keys()])
    if (!seen.has(el) && !el.isConnected) destroy(el);
}

function schedule() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { void refresh(); }, LIQUID_CHROME.refreshDebounceMs);
}

export function initLiquidChrome() {
  schedule();
  // Menus, modals, toasts and the Jam bar appear after load.
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  // Theme / glass style / Admin toggle / Corners changes.
  new MutationObserver(schedule).observe(root, {
    attributes: true,
    attributeFilter: ["data-theme", "data-glassstyle", "data-liquidchrome", "data-corners", "data-glass"],
  });
  window.addEventListener("resize", schedule, { passive: true });
  // Menus/popovers open by class toggle, not DOM insertion.
  document.addEventListener("click", schedule, { passive: true });
  document.addEventListener("keydown", schedule, { passive: true });
}

initLiquidChrome();
