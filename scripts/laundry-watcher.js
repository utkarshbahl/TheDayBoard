const MY_TOKEN_KEY = "dayboard-my-laundry-token-v1";

const style = document.createElement("style");
style.textContent = `
  .laundry-watcher-card {
    width: min(100%, 650px);
    margin: 26px auto 0;
    padding: 20px 22px;
    border: 1px solid var(--glass-border);
    border-radius: 18px;
    background: var(--glass);
    box-shadow: var(--glass-highlight), var(--glass-shadow);
    backdrop-filter: blur(18px) saturate(135%);
    -webkit-backdrop-filter: blur(18px) saturate(135%);
    text-align: left;
    display: grid;
    gap: 12px;
  }
  .laundry-watcher-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .laundry-watcher-head h2 {
    margin: 0;
    font-size: 16px;
    letter-spacing: -.4px;
  }
  .laundry-watcher-badge {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--muted);
    font: 700 10px "DM Mono", monospace;
  }
  .laundry-watcher-badge[data-ready="true"] {
    border-color: #3f7d58;
    background: rgba(63, 125, 88, .16);
    color: #2c6644;
  }
  html[data-theme="dusk"] .laundry-watcher-badge[data-ready="true"] {
    color: #79d29c;
    border-color: rgba(121, 210, 156, .45);
  }
  .laundry-watcher-form {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .laundry-watcher-form[hidden] {
    display: none;
  }
  .laundry-watcher-form input {
    flex: 1;
    min-width: 140px;
    min-height: 40px;
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
    color: var(--ink);
    font: 600 14px "DM Mono", monospace;
  }
  .laundry-watcher-save {
    min-height: 40px;
    padding: 8px 16px;
    border: 1px solid var(--card-dark);
    border-radius: 10px;
    background: var(--card-dark);
    color: var(--on-dark);
    font: 800 12px Manrope, Arial, sans-serif;
    cursor: pointer;
  }
  html[data-theme="dusk"] .laundry-watcher-save {
    background: var(--accent) !important;
    color: var(--active-ink) !important;
    border-color: var(--accent) !important;
  }
  .laundry-watcher-clear {
    min-height: 40px;
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
    color: var(--muted);
    font: 700 12px Manrope, Arial, sans-serif;
    cursor: pointer;
  }
  html[data-theme="dusk"] .laundry-watcher-clear {
    background: var(--surface) !important;
    color: var(--muted) !important;
    border-color: var(--line) !important;
  }
  .laundry-progress-track {
    height: 8px;
    border-radius: 999px;
    background: var(--line);
    overflow: hidden;
  }
  .laundry-progress-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    transition: width .35s ease;
  }
  .laundry-progress-fill[data-ready="true"] {
    background: #3f7d58;
  }
  .laundry-watcher-status {
    margin: 0;
    color: var(--muted);
    font-size: 12px;
    line-height: 1.45;
  }
`;
document.head.append(style);

const hero = document.querySelector(".hero");
const readyNumberEl = document.getElementById("readyNumber");

if (hero && readyNumberEl) {
  const card = document.createElement("section");
  card.className = "laundry-watcher-card";
  card.setAttribute("aria-label", "Personal laundry token watcher");
  card.innerHTML = `
    <div class="laundry-watcher-head">
      <h2>My token watcher</h2>
      <span id="myTokenBadge" class="laundry-watcher-badge" data-ready="false">Not set</span>
    </div>
    <button type="button" id="myTokenSetup" class="laundry-watcher-save">Set token reminder</button>
    <form id="myTokenForm" class="laundry-watcher-form" autocomplete="off" hidden>
      <input id="myTokenInput" type="number" min="0" inputmode="numeric" placeholder="Enter your token (e.g. 142)" aria-label="Your laundry token number">
      <button type="submit" class="laundry-watcher-save">Track token</button>
      <button type="button" id="myTokenClear" class="laundry-watcher-clear" hidden>Clear</button>
    </form>
    <div id="myTokenProgress" class="laundry-progress-track" hidden>
      <div id="myTokenProgressFill" class="laundry-progress-fill" style="width:0%"></div>
    </div>
    <p id="myTokenStatus" class="laundry-watcher-status">Save your slip token number to see how many tokens away you are.</p>
  `;
  hero.append(card);

  const input = card.querySelector("#myTokenInput");
  const setupBtn = card.querySelector("#myTokenSetup");
  const form = card.querySelector("#myTokenForm");
  const clearBtn = card.querySelector("#myTokenClear");
  const badge = card.querySelector("#myTokenBadge");
  const track = card.querySelector("#myTokenProgress");
  const fill = card.querySelector("#myTokenProgressFill");
  const statusEl = card.querySelector("#myTokenStatus");
  let notifiedForToken = null;

  function getSavedToken() {
    try {
      const raw = localStorage.getItem(MY_TOKEN_KEY);
      if (raw === null || raw === "") return null;
      const n = Number(raw);
      return Number.isInteger(n) && n >= 0 ? n : null;
    } catch {
      return null;
    }
  }

  function refreshWatcher() {
    const saved = getSavedToken();
    const current = Number(readyNumberEl.textContent.trim());
    clearBtn.hidden = saved === null;
    setupBtn.textContent = saved === null ? "Set token reminder" : "Change my token";

    if (saved === null) {
      badge.dataset.ready = "false";
      badge.textContent = "Not set";
      track.hidden = true;
      statusEl.textContent = "Save your slip token number to see how many tokens away you are.";
      return;
    }

    input.value = String(saved);
    track.hidden = false;

    if (!Number.isInteger(current) || current < 0) {
      badge.dataset.ready = "false";
      badge.textContent = `Token #${String(saved).padStart(3, "0")}`;
      fill.style.width = "0%";
      statusEl.textContent = "Waiting for live counter...";
      return;
    }

    const isReady = current >= saved;
    const pct = saved === 0 ? 100 : Math.min(100, Math.round((current / saved) * 100));
    fill.style.width = `${pct}%`;
    fill.dataset.ready = String(isReady);
    badge.dataset.ready = String(isReady);

    if (isReady) {
      badge.textContent = `#${String(saved).padStart(3, "0")} READY`;
      statusEl.textContent = `Token #${String(saved).padStart(3, "0")} is ready for pickup! (Board at #${String(current).padStart(3, "0")})`;
      if (notifiedForToken !== saved && "Notification" in window && Notification.permission === "granted") {
        notifiedForToken = saved;
        try {
          new Notification("Laundry Ready on TheDayBoard", {
            body: `Token #${String(saved).padStart(3, "0")} is ready for collection!`,
          });
        } catch {}
      }
    } else {
      const diff = saved - current;
      badge.textContent = `${diff} away`;
      statusEl.textContent = `Your token #${String(saved).padStart(3, "0")} is ${diff} token${diff === 1 ? "" : "s"} away (board at #${String(current).padStart(3, "0")}).`;
    }
  }

  setupBtn.addEventListener("click", () => {
    form.hidden = false;
    input.focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const val = Number(input.value);
    if (!Number.isInteger(val) || val < 0) return;
    try {
      localStorage.setItem(MY_TOKEN_KEY, String(val));
    } catch {}
    notifiedForToken = null;
    if ("Notification" in window && Notification.permission === "default") {
      void Notification.requestPermission().catch(() => {});
    }
    refreshWatcher();
    form.hidden = true;
  });

  clearBtn.addEventListener("click", () => {
    try {
      localStorage.removeItem(MY_TOKEN_KEY);
    } catch {}
    input.value = "";
    refreshWatcher();
    form.hidden = true;
  });

  new MutationObserver(refreshWatcher).observe(readyNumberEl, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  refreshWatcher();
}
