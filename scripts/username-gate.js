// Inline @username gate for identity features (Jam, Games,
// People/Messages, Split linked friends, Coding). Names are what the
// site shows; a username is still required to use these features, so
// anyone without one creates it right here — nothing is auto-assigned.
import { TABLES } from "./config.js";
import {
  normalizeUsername,
  suggestUsernames,
  validateUsername,
  writeCachedProfile,
} from "./profile-utils.js";

let stylesInjected = false;
function injectStyles() {
  if (stylesInjected) return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.textContent = `
    .username-gate{background:var(--glass);border:var(--border-width) solid var(--glass-border);
      border-radius:var(--radius-lg);padding:var(--space-5);margin-bottom:var(--space-4);
      color:var(--on-glass);backdrop-filter:blur(var(--glass-blur-sm))}
    .username-gate h2{margin:0 0 var(--space-2);font-family:var(--font-display)}
    .username-gate p{margin:0 0 var(--space-4);color:var(--on-glass-muted)}
    .username-gate form{display:flex;flex-wrap:wrap;gap:var(--space-3)}
    .username-gate input{flex:1 1 var(--form-field-basis);min-height:var(--toggle-height);
      border-radius:var(--radius-pill);border:var(--border-width) solid var(--glass-border);
      background:var(--glass-subtle);color:var(--on-glass);padding:0 var(--space-4);
      font-size:max(var(--text-md),16px)}
    .username-gate button{min-height:var(--toggle-height);border-radius:var(--radius-pill);
      border:var(--border-width) solid var(--glass-border);background:var(--glass-strong);
      color:var(--on-glass);padding:0 var(--space-5);cursor:pointer;font:inherit}
    .username-gate button[disabled]{opacity:var(--disabled-opacity)}
    .username-gate .username-gate-ideas{display:flex;flex-wrap:wrap;gap:var(--space-2);
      margin-top:var(--space-3);align-items:center}
    .username-gate .username-gate-status{margin:var(--space-3) 0 0}
  `;
  document.head.append(style);
}

// Returns true when the user already has a username (feature may run).
// Otherwise renders the inline prompt into `mount`, hides `block`
// element(s), and returns false; after saving, unhides and calls
// onReady(profile) — or reloads when no onReady is given, so static
// feature pages initialise cleanly with the username in place.
export async function gateUsername({ supabase, user, mount, block = null, feature = "this feature", onReady = null }) {
  if (!supabase || !user || !mount) return true;
  const { data: profile, error } = await supabase
    .from(TABLES.userProfiles)
    .select("id, display_name, username, avatar_url")
    .eq("id", user.id)
    .maybeSingle();
  if (error) return true; // never lock existing users out on a fetch error
  if (profile?.username?.trim()) return true;

  injectStyles();
  const blocked = (Array.isArray(block) ? block : [block]).filter(Boolean);
  blocked.forEach((el) => { el.hidden = true; });
  // People + Messages share a page: one prompt, both stay blocked.
  if (mount.ownerDocument.querySelector(".username-gate")) return false;

  const metadata = user.user_metadata ?? {};
  const displayName = profile?.display_name || metadata.full_name || metadata.name || "";
  const ideas = suggestUsernames(displayName, user.email || "");

  const card = document.createElement("section");
  card.className = "username-gate";
  card.setAttribute("aria-labelledby", "usernameGateTitle");
  card.innerHTML = `
    <h2 id="usernameGateTitle">Create your @username</h2>
    <p>${feature} needs a unique @username so people can find and recognise you.
       Pick one now — you can change it anytime in Profile.</p>
    <form>
      <input name="username" autocomplete="username" autocapitalize="none"
        spellcheck="false" maxlength="24" placeholder="@username" aria-label="Username">
      <button type="submit">Save username</button>
    </form>
    ${ideas.length ? `<div class="username-gate-ideas"><span>Try available ideas:</span>${
      ideas.map((idea) => `<button type="button" data-idea="${idea}">@${idea}</button>`).join("")
    }</div>` : ""}
    <p class="username-gate-status" role="status" aria-live="polite"></p>`;
  mount.prepend(card);

  const form = card.querySelector("form");
  const input = card.querySelector("input");
  const submit = card.querySelector('button[type="submit"]');
  const status = card.querySelector(".username-gate-status");
  card.querySelectorAll("[data-idea]").forEach((chip) => {
    chip.addEventListener("click", () => { input.value = `@${chip.dataset.idea}`; input.focus(); });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const check = validateUsername(input.value);
    if (!check.valid) { status.textContent = check.error; input.focus(); return; }
    submit.disabled = true;
    status.textContent = `Checking @${check.normalized}…`;
    const { data: availability } = await supabase
      .rpc("check_username_available", { candidate: check.normalized });
    if (availability && availability.available === false) {
      status.textContent = availability.reason || `@${check.normalized} is already taken.`;
      submit.disabled = false;
      return;
    }
    const { data: saved, error: saveError } = await supabase
      .from(TABLES.userProfiles)
      .upsert({
        id: user.id,
        email: user.email || null,
        display_name: displayName || null,
        username: check.normalized,
      }, { onConflict: "id" })
      .select("id, display_name, username, avatar_url")
      .maybeSingle();
    if (saveError) {
      status.textContent = saveError.code === "23505"
        ? `@${check.normalized} is already taken. Try another.`
        : `Could not save: ${saveError.message}`;
      submit.disabled = false;
      return;
    }
    writeCachedProfile(user.id, saved || { username: check.normalized, display_name: displayName });
    card.remove();
    blocked.forEach((el) => { el.hidden = false; });
    if (onReady) onReady(saved);
    else location.reload();
  });
  input.focus();
  return false;
}

export { normalizeUsername };
