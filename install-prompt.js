const DISMISS_KEY = "dayboard-install-prompt-last-seen";
const INSTALLED_KEY = "dayboard-install-prompt-installed";
const PROMPT_INTERVAL = 30 * 24 * 60 * 60 * 1000;
const SETTINGS_CACHE_KEY = "dayboard-site-settings-v1";

const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;
const isMobile = () =>
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isIOS = () =>
  /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

let enabled = null;
let deferredInstallPrompt = null;
let promptTimer = 0;
let installDialog = null;
let lastTrigger = null;

try {
  const cachedSettings = JSON.parse(localStorage.getItem(SETTINGS_CACHE_KEY) || "null");
  if (cachedSettings && typeof cachedSettings === "object") {
    enabled = cachedSettings.install_prompt_enabled !== "false";
  }
} catch {}

const addStyles = () => {
  if (document.getElementById("install-prompt-styles")) return;
  const style = document.createElement("style");
  style.id = "install-prompt-styles";
  style.textContent = `
    .dayboard-install-dialog{width:min(440px,calc(100vw - 32px));max-width:none;padding:0;border:1px solid var(--glass-border);border-radius:22px;background:var(--glass-strong);color:var(--ink);box-shadow:var(--glass-highlight),0 28px 90px rgba(0,0,0,.34);backdrop-filter:blur(24px) saturate(145%);-webkit-backdrop-filter:blur(24px) saturate(145%)}
    .dayboard-install-dialog::backdrop{background:rgba(8,12,16,.58);backdrop-filter:blur(4px)}
    .dayboard-install-content{padding:26px}
    .dayboard-install-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
    .dayboard-install-kicker{margin:0 0 8px;color:var(--muted);font:800 10px "DM Mono",monospace;letter-spacing:1.3px;text-transform:uppercase}
    .dayboard-install-content h2{margin:0;font:800 25px/1.15 Manrope,Arial,sans-serif;letter-spacing:-.8px}
    .dayboard-install-copy{margin:12px 0 18px;color:var(--muted);font:500 14px/1.55 Manrope,Arial,sans-serif}
    .dayboard-install-close{display:grid;place-items:center;width:34px;height:34px;flex:0 0 34px;border:1px solid var(--glass-border);border-radius:50%;background:var(--glass);color:var(--ink);font:600 20px/1 Manrope;cursor:pointer}
    .dayboard-install-actions{display:grid;gap:9px}
    .dayboard-install-primary,.dayboard-install-secondary{min-height:46px;padding:11px 15px;border:1px solid var(--glass-border);border-radius:13px;background:var(--glass);color:var(--ink);font:800 13px Manrope;cursor:pointer}
    .dayboard-install-primary{border-color:var(--line);background:var(--card-dark);color:var(--on-dark)}
    .dayboard-install-primary:hover,.dayboard-install-secondary:hover,.dayboard-install-close:hover{border-color:var(--accent)}
    .dayboard-install-steps{margin:0;padding-left:21px;color:var(--ink);font:600 13px/1.65 Manrope,Arial,sans-serif}
    .dayboard-install-steps li+li{margin-top:7px}
    .dayboard-install-note{margin:12px 0 0;color:var(--muted);font:500 11px/1.5 Manrope,Arial,sans-serif}
    @media(max-width:480px){.dayboard-install-content{padding:22px}.dayboard-install-content h2{font-size:23px}}
  `;
  document.head.append(style);
};

const canPromptAgain = () => {
  try {
    if (localStorage.getItem(INSTALLED_KEY) === "true") return false;
    const lastSeen = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return !lastSeen || Date.now() - lastSeen >= PROMPT_INTERVAL;
  } catch {
    return true;
  }
};

const markPromptSeen = () => {
  try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
};

const markInstalled = () => {
  try { localStorage.setItem(INSTALLED_KEY, "true"); } catch {}
};

const closeDialog = () => {
  if (!installDialog) return;
  installDialog.close();
  installDialog.remove();
  installDialog = null;
  lastTrigger?.focus?.();
};

const showInstructions = () => {
  if (!installDialog) return;
  const ios = isIOS();
  const steps = ios
    ? [
        'Open this page in <strong>Safari</strong>.',
        'Tap Safari’s <strong>Share</strong> button.',
        'Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.',
      ]
    : [
        'Open this page in <strong>Chrome</strong>.',
        'Tap the <strong>⋮</strong> menu.',
        'Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm.',
      ];
  installDialog.querySelector(".dayboard-install-content").innerHTML = `
    <div class="dayboard-install-top"><div><p class="dayboard-install-kicker">Add TheDayBoard</p><h2>Put campus tools on your home screen</h2></div><button class="dayboard-install-close" type="button" aria-label="Close">&times;</button></div>
    <p class="dayboard-install-copy">Follow these steps to add TheDayBoard like an app:</p>
    <ol class="dayboard-install-steps">${steps.map((step) => `<li>${step}</li>`).join("")}</ol>
    <p class="dayboard-install-note">${ios ? "iPhone requires this manual confirmation; websites cannot add themselves automatically." : "Your browser will ask you to confirm the installation."}</p>
    <div class="dayboard-install-actions" style="margin-top:18px"><button class="dayboard-install-primary" type="button" data-install-done>I added it</button><button class="dayboard-install-secondary" type="button" data-install-back>Not now</button></div>`;
  installDialog.querySelector(".dayboard-install-close").addEventListener("click", closeDialog);
  installDialog.querySelector("[data-install-back]").addEventListener("click", closeDialog);
  installDialog.querySelector("[data-install-done]").addEventListener("click", () => {
    markInstalled();
    closeDialog();
  });
};

const openDialog = () => {
  if (!document.body || !isMobile() || !canPromptAgain() || enabled !== true || installDialog) return;
  addStyles();
  lastTrigger = document.activeElement;
  installDialog = document.createElement("dialog");
  installDialog.className = "dayboard-install-dialog";
  installDialog.setAttribute("aria-labelledby", "dayboardInstallTitle");
  installDialog.innerHTML = `
    <div class="dayboard-install-content">
      <div class="dayboard-install-top"><div><p class="dayboard-install-kicker">TheDayBoard app</p><h2 id="dayboardInstallTitle">Keep campus tools one tap away</h2></div><button class="dayboard-install-close" type="button" aria-label="Close">&times;</button></div>
      <p class="dayboard-install-copy">Add TheDayBoard to your home screen for quick access to academics, campus services, and more.</p>
      <div class="dayboard-install-actions"><button class="dayboard-install-primary" type="button" data-install-now>${deferredInstallPrompt && !isIOS() ? "Install app" : isIOS() ? "Add to Home Screen" : "Install app"}</button><button class="dayboard-install-secondary" type="button" data-install-later>Maybe later</button></div>
    </div>`;
  document.body.append(installDialog);
  installDialog.querySelector(".dayboard-install-close").addEventListener("click", closeDialog);
  installDialog.querySelector("[data-install-later]").addEventListener("click", closeDialog);
  installDialog.addEventListener("click", (event) => {
    if (event.target === installDialog) closeDialog();
  });
  installDialog.querySelector("[data-install-now]").addEventListener("click", async () => {
    if (deferredInstallPrompt && !isIOS()) {
      const installEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      try {
        await installEvent.prompt();
        const choice = await installEvent.userChoice;
        if (choice?.outcome === "accepted") markInstalled();
      } catch (error) {
        console.warn("The browser could not open its install prompt.", error);
      }
      closeDialog();
      return;
    }
    showInstructions();
  });
  installDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog();
  });
  markPromptSeen();
  installDialog.showModal();
};

const schedulePrompt = () => {
  window.clearTimeout(promptTimer);
  if (enabled !== true || !isMobile() || !canPromptAgain() || isStandalone()) return;
  if (isIOS() || !deferredInstallPrompt) return;
  promptTimer = window.setTimeout(openDialog, 4500);
};

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  const installButton = installDialog?.querySelector("[data-install-now]");
  if (installButton && !isIOS()) installButton.textContent = "Install app";
  schedulePrompt();
});
window.addEventListener("appinstalled", markInstalled);
window.addEventListener("dayboard:site-settings", (event) => {
  const settings = event.detail || {};
  enabled = settings.install_prompt_enabled !== "false";
  if (!enabled) closeDialog();
  schedulePrompt();
});

if (enabled === true) schedulePrompt();
