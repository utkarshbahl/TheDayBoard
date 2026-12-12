const OFFLINE_QUERY = "offline";
const PROMPT_DELAY = 7000;
const DISMISSED_KEY = "dayboard-offline-prompt-dismissed";
const pageUrl = location.href;
let pendingUrl = pageUrl;

const isOfflineCopy = new URL(location.href).searchParams.get(OFFLINE_QUERY) === "1";

if (isOfflineCopy) {
  const banner = document.createElement("p");
  banner.className = "offline-copy-banner";
  banner.textContent = "Saved offline copy. Live service updates and Google Maps need an internet connection.";
  document.body.prepend(banner);
}

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
    .catch((error) => console.error("Offline support could not be enabled.", error));
}

function wasDismissed() {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === "true";
  } catch (error) {
    console.warn("Offline prompt preference could not be read.", error);
    return false;
  }
}

function rememberDismissal() {
  try {
    sessionStorage.setItem(DISMISSED_KEY, "true");
  } catch (error) {
    console.warn("Offline prompt preference could not be saved.", error);
  }
}

function showOfflinePrompt(targetUrl) {
  if (isOfflineCopy || wasDismissed() || document.querySelector("#offlinePrompt")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "offline-prompt";
  dialog.id = "offlinePrompt";
  dialog.setAttribute("aria-labelledby", "offlinePromptTitle");
  dialog.setAttribute("aria-describedby", "offlinePromptDescription");
  dialog.innerHTML = `<h2 id="offlinePromptTitle">Still loading?</h2><p id="offlinePromptDescription">This is taking longer than usual. Would you like to open the saved offline copy instead?</p><div class="offline-prompt-actions"><button type="button" id="openOfflineCopy">Open offline copy</button><button type="button" id="keepWaiting">Keep waiting</button></div>`;
  document.body.append(dialog);
  dialog.querySelector("#openOfflineCopy").addEventListener("click", () => {
    const destination = new URL(targetUrl, location.href);
    destination.searchParams.set(OFFLINE_QUERY, "1");
    location.assign(destination.href);
  });
  dialog.querySelector("#keepWaiting").addEventListener("click", () => {
    rememberDismissal();
    dialog.close();
  });
  dialog.addEventListener("cancel", rememberDismissal);
  dialog.showModal();
  dialog.querySelector("#openOfflineCopy").focus();
}

window.setTimeout(() => {
  if (document.readyState !== "complete" || document.querySelector('[aria-busy="true"]')) {
    showOfflinePrompt(pageUrl);
  }
}, PROMPT_DELAY);

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!link || link.target || link.hasAttribute("download")) return;
  const destination = new URL(link.href, location.href);
  if (destination.origin !== location.origin || destination.pathname === location.pathname) return;
  pendingUrl = destination.href;
  window.setTimeout(() => {
    if (location.href === pageUrl && document.visibilityState === "visible") showOfflinePrompt(pendingUrl);
  }, PROMPT_DELAY);
});
