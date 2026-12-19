// Split & Spend: expense tracking + bill splitting with UPI settlement.
//
// Local-first: solo and name-only expenses work offline from
// localStorage and sync per-user via split_expenses
// (supabase-migration-split-spend.sql). Expenses split with linked
// @username friends are stored once in split_shared_expenses
// (supabase-migration-split-shared.sql) so every participant sees
// them on their own account, with shared settlements to match.
// Until those migrations are run, everything falls back to local.
import { getInitials, isSafeAvatarUrl, readCachedProfile } from "./profile-utils.js";
import { TABLES, STORAGE_KEYS, UPI_APPS, UPI_QR_LIB_URL } from "./config.js";

const STORAGE_KEY = STORAGE_KEYS.splitSpend;

const byId = (id) => document.getElementById(id);
const uid = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const money = (value) =>
  `₹${Math.abs(value).toLocaleString("en-IN", { maximumFractionDigits: value % 1 ? 2 : 0 })}`;
const escapeHtml = (text) =>
  String(text).replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]);

// --- UPI -------------------------------------------------------------
const UPI_ID_RE = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z][a-zA-Z0-9]{1,}$/;
const isValidUpiId = (value) => UPI_ID_RE.test(String(value || "").trim());
function upiPayLink(upiId, name, amount, appId = "any") {
  const app = UPI_APPS.find((item) => item.id === appId) || UPI_APPS[0];
  // pa keeps its "@" unencoded — some UPI apps reject %40 there.
  const query = [
    `pa=${encodeURIComponent(upiId.trim()).replace("%40", "@")}`,
    `pn=${encodeURIComponent(name || "TheDayBoard")}`,
    amount > 0 ? `am=${amount.toFixed(2)}` : "",
    "cu=INR",
    `tn=${encodeURIComponent("Split & Spend settlement")}`,
  ].filter(Boolean).join("&");
  return `${app.scheme}?${query}`;
}
let qrLibPromise = null;
function loadQrLib() {
  if (globalThis.qrcode) return Promise.resolve(globalThis.qrcode);
  qrLibPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = UPI_QR_LIB_URL;
    script.onload = () => resolve(globalThis.qrcode);
    script.onerror = () => reject(new Error("QR library failed to load"));
    document.head.append(script);
  });
  return qrLibPromise;
}
// Renders a scannable UPI QR (amount baked in) into a panel element.
async function showUpiQr(panel, upiId, name, amount) {
  panel.hidden = false;
  panel.innerHTML = `<p class="split-empty">Making QR…</p>`;
  try {
    const qrcode = await loadQrLib();
    const qr = qrcode(0, "M");
    qr.addData(upiPayLink(upiId, name, amount));
    qr.make();
    panel.innerHTML = `<div class="split-qr-box" role="img" aria-label="UPI QR code for ${escapeHtml(name)}">${qr.createSvgTag({ cellSize: 5, margin: 12, scalable: true })}</div>
      <p>${amount > 0 ? `${money(amount)} to ` : ""}<strong>${escapeHtml(upiId)}</strong></p>
      <small>Scan with any UPI app — amount is pre-filled.</small>`;
  } catch (error) {
    console.warn("UPI QR could not be generated.", error);
    panel.innerHTML = `<p class="split-empty">QR unavailable offline. Pay to <strong>${escapeHtml(upiId)}</strong>${amount > 0 ? ` (${money(amount)})` : ""}.</p>`;
  }
}
async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  if (button) {
    const original = button.textContent;
    button.textContent = "Copied";
    setTimeout(() => { button.textContent = original; }, 1600);
  }
}

const emptyData = () => ({ friends: [], groups: [], expenses: [], settlements: [], hiddenShared: [], myUpi: "", upiApp: "any", updatedAt: 0 });

function loadLocal() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved && Array.isArray(saved.expenses) && Array.isArray(saved.friends)) {
      return { ...emptyData(), ...saved };
    }
  } catch (error) {
    console.warn("Saved Split & Spend data could not be read.", error);
  }
  return emptyData();
}

let data = loadLocal();
let supabase = null;
let userId = null;
let syncTimer = null;
let ownProfile = null;
// Shared records involving me, converted to the local expense shape.
let sharedExpenses = [];
let sharedSettlements = [];
let sharedAvailable = false;
let splitSettings = { enabled: true, shared: true, upi: true };

function saveLocal() {
  data.updatedAt = Date.now();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (error) {
    console.warn("Split & Spend data could not be saved on this device.", error);
  }
  scheduleSync();
}

function setSyncStatus(text) {
  const el = byId("splitSyncStatus");
  if (el) el.textContent = text;
}

function scheduleSync() {
  if (!supabase || !userId) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    const { error } = await supabase
      .from("split_expenses")
      .upsert({ owner: userId, data, updated_at: new Date(data.updatedAt).toISOString() }, { onConflict: "owner" });
    setSyncStatus(error ? "Saved on this device. Sync unavailable." : "Synced to your account.");
  }, 800);
}

async function initSync() {
  try {
    ({ supabase } = await import("./supabase.js"));
    const { data: sessionData } = await supabase.auth.getSession();
    userId = sessionData?.session?.user?.id ?? null;
    if (!userId) {
      setSyncStatus("Saved on this device. Sign in to sync across devices.");
      return;
    }
    void loadSplitSettings();
    void loadOwnProfile();
    void refreshFriendProfiles();
    void loadShared();
    const { data: row, error } = await supabase
      .from("split_expenses")
      .select("data, updated_at")
      .eq("owner", userId)
      .maybeSingle();
    if (error) {
      setSyncStatus("Saved on this device. Sync unavailable.");
      return;
    }
    const remote = row?.data;
    if (remote && Array.isArray(remote.expenses) && (remote.updatedAt || 0) > (data.updatedAt || 0)) {
      data = { ...emptyData(), ...remote };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      render();
    } else if ((data.updatedAt || 0) > 0) {
      scheduleSync();
    }
    setSyncStatus("Synced to your account.");
  } catch (error) {
    console.warn("Split & Spend sync could not start.", error);
    setSyncStatus("Saved on this device.");
  }
}

// Friends can be linked to existing DayBoard profiles (@username +
// profile photo, same system as People & Messages) or plain names.
function avatarHtml(person, small = false) {
  const cls = `split-avatar${small ? " split-avatar-sm" : ""}`;
  if (person?.avatar_url && isSafeAvatarUrl(person.avatar_url)) {
    return `<span class="${cls}"><img src="${escapeHtml(person.avatar_url)}" alt=""></span>`;
  }
  return `<span class="${cls}" aria-hidden="true">${escapeHtml(getInitials(person?.name, person?.username))}</span>`;
}
const friendLabel = (friend) =>
  friend.username ? `${friend.name} <small>@${escapeHtml(friend.username)}</small>` : escapeHtml(friend.name);

async function loadOwnProfile() {
  const slot = byId("splitOwnProfile");
  if (!slot || !userId) return;
  let profile = readCachedProfile(userId);
  if (!profile?.username) {
    let { data: row, error } = await supabase
      .from(TABLES.userProfiles)
      .select("display_name, username, avatar_url, upi_id")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      // upi_id column arrives with supabase-migration-split-upi.sql.
      ({ data: row } = await supabase
        .from(TABLES.userProfiles)
        .select("display_name, username, avatar_url")
        .eq("id", userId)
        .maybeSingle());
    }
    profile = row || profile;
    if (profile?.upi_id && !data.myUpi) {
      data.myUpi = profile.upi_id;
      saveLocal();
      renderUpiCard();
    }
  }
  if (!profile) return;
  ownProfile = profile;
  const name = profile.display_name || (profile.username ? `@${profile.username}` : "Your profile");
  slot.innerHTML = `${avatarHtml({ name, username: profile.username, avatar_url: profile.avatar_url })}
    <div><strong>${escapeHtml(name)}</strong><small>${profile.username ? `@${escapeHtml(profile.username)}` : "Set an @username in Profile to split by username"}</small></div>`;
  slot.hidden = false;
}

// Keep linked friends' names/photos fresh from their DayBoard profiles.
async function refreshFriendProfiles() {
  const linked = data.friends.filter((friend) => friend.username);
  if (!linked.length || !supabase) return;
  let changed = false;
  for (const friend of linked) {
    try {
      const { data: rows } = await supabase.rpc("lookup_profile_by_username", { p_username: friend.username });
      const person = rows?.[0];
      if (!person) continue;
      const name = person.display_name || `@${person.username}`;
      if (friend.name !== name || friend.avatar_url !== (person.avatar_url || "") ||
          (person.upi_id && friend.upi !== person.upi_id)) {
        friend.name = name;
        friend.avatar_url = person.avatar_url || "";
        if (person.upi_id) friend.upi = person.upi_id;
        changed = true;
      }
    } catch (error) {
      console.warn("Friend profile refresh failed.", error);
    }
  }
  if (changed) {
    saveLocal();
    render();
  }
}


// --- Shared expenses (visible to every linked participant) ----------
const isLinked = (id) => data.friends.some((friend) => friend.id === id && friend.username);

function personPayload(id) {
  if (id === "me") {
    return {
      id: userId,
      name: ownProfile?.display_name || (ownProfile?.username ? `@${ownProfile.username}` : "Me"),
      username: ownProfile?.username || null,
      avatar_url: ownProfile?.avatar_url || "",
      upi: data.myUpi || "",
    };
  }
  const friend = data.friends.find((f) => f.id === id);
  return {
    id: friend?.username ? friend.id : null,
    name: friend?.name || "Someone",
    username: friend?.username || null,
    avatar_url: friend?.avatar_url || "",
    upi: friend?.upi || "",
  };
}

// Convert a shared row to this viewer's local expense shape.
function sharedToLocal(row) {
  const people = Array.isArray(row.people) ? row.people : [];
  const keyOf = (person) =>
    person.id === userId ? "me" : person.id || `name:${person.name}`;
  const payer = people.find((person) => person.id === row.paid_by) || { id: row.paid_by, name: "Someone" };
  return {
    id: row.id,
    shared: true,
    createdBy: row.created_by,
    title: row.title,
    amount: Number(row.amount),
    category: row.category || "Other",
    date: String(row.expense_date).slice(0, 10),
    paidBy: keyOf(payer),
    splitWith: people.filter((person) => person !== payer).map(keyOf),
    people,
    groupId: null,
    groupName: row.group_name || null,
  };
}

function ensureFriendsFromShared() {
  let changed = false;
  sharedExpenses.forEach((expense) => {
    (expense.people || []).forEach((person) => {
      if (!person.id || person.id === userId) return;
      const existing = data.friends.find((friend) => friend.id === person.id);
      if (existing && person.upi && !existing.upi) {
        existing.upi = person.upi;
        changed = true;
      }
      if (!existing) {
        data.friends.push({
          id: person.id,
          name: person.name || `@${person.username}`,
          username: person.username || null,
          avatar_url: person.avatar_url || "",
          upi: person.upi || "",
        });
        changed = true;
      }
    });
  });
  if (changed) saveLocal();
}

async function loadSplitSettings() {
  try {
    const { data } = await supabase
      .from(TABLES.siteSettings)
      .select("key, value")
      .in("key", ["split_enabled", "split_shared_enabled", "split_upi_enabled", "split_reset_at"]);
    const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
    splitSettings = {
      enabled: values.split_enabled !== "false",
      shared: values.split_shared_enabled !== "false",
      upi: values.split_upi_enabled !== "false",
    };
    // Admin reset: wipe stale local data so it cannot resurrect.
    const resetAt = values.split_reset_at ? Date.parse(values.split_reset_at) : 0;
    if (resetAt && (data.updatedAt || 0) < resetAt && (data.expenses.length || data.settlements.length)) {
      data = { ...emptyData(), friends: data.friends, groups: data.groups, myUpi: data.myUpi, upiApp: data.upiApp, updatedAt: Date.now() };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      sharedExpenses = [];
      sharedSettlements = [];
    }
    if (!splitSettings.enabled) {
      setSyncStatus("Split & Spend is currently turned off by the admin.");
      document.querySelectorAll(".split-grid, .split-summary").forEach((el) => { el.hidden = true; });
    }
    render();
  } catch (error) {
    console.warn("Split settings could not load.", error);
  }
}

async function loadShared() {
  if (!supabase || !userId || !splitSettings.shared) return;
  try {
    const [expensesResult, settlementsResult] = await Promise.all([
      supabase.from("split_shared_expenses").select("*").order("expense_date", { ascending: false }).limit(200),
      supabase.from("split_shared_settlements").select("*").order("created_at", { ascending: false }).limit(200),
    ]);
    if (expensesResult.error || settlementsResult.error) {
      sharedAvailable = false;
      return;
    }
    sharedAvailable = true;
    const hidden = new Set(data.hiddenShared || []);
    sharedExpenses = (expensesResult.data || [])
      .filter((row) => !hidden.has(row.id))
      .map(sharedToLocal);
    sharedSettlements = (settlementsResult.data || []).map((row) => ({
      id: row.id,
      friendId: row.from_user === userId ? row.to_user : row.from_user,
      amount: Number(row.amount),
      direction: row.to_user === userId ? "they-paid-me" : "i-paid-them",
      date: String(row.created_at).slice(0, 10),
    }));
    ensureFriendsFromShared();
    render();
    await migrateLocalLinkedExpenses(expensesResult.data || []);
  } catch (error) {
    console.warn("Shared Split & Spend data could not load.", error);
    sharedAvailable = false;
  }
}

// Expenses split with linked friends before sharing existed (or while
// it was unavailable) live only in this account's local data. Push
// them to the shared table once so the other person sees them too.
let migratingLocal = false;
async function migrateLocalLinkedExpenses(existingRows) {
  if (migratingLocal || !sharedAvailable) return;
  const candidates = data.expenses.filter(
    (expense) => !expense.recurring && (isLinked(expense.paidBy) || expense.splitWith.some(isLinked)),
  );
  if (!candidates.length) return;
  migratingLocal = true;
  try {
    for (const expense of candidates) {
      const alreadyShared = existingRows.some(
        (row) =>
          row.created_by === userId &&
          row.title === expense.title &&
          Number(row.amount) === expense.amount &&
          String(row.expense_date).slice(0, 10) === expense.date,
      );
      if (!alreadyShared) {
        const people = [expense.paidBy, ...expense.splitWith].map(personPayload);
        const { error } = await supabase.from("split_shared_expenses").insert({
          created_by: userId,
          title: expense.title,
          amount: expense.amount,
          category: expense.category,
          expense_date: expense.date,
          paid_by: expense.paidBy === "me" ? userId : expense.paidBy,
          people,
          participant_ids: people.map((person) => person.id).filter(Boolean),
          group_name: data.groups.find((group) => group.id === expense.groupId)?.name || null,
        });
        if (error) {
          console.warn("Local expense could not be shared.", error);
          continue;
        }
      }
      data.expenses = data.expenses.filter((item) => item.id !== expense.id);
    }
    saveLocal();
    await loadShared();
  } finally {
    migratingLocal = false;
  }
}

function subscribeShared() {
  if (!supabase || !userId) return;
  try {
    supabase
      .channel("split-shared")
      .on("postgres_changes", { event: "*", schema: "public", table: "split_shared_expenses" }, () => void loadShared())
      .on("postgres_changes", { event: "*", schema: "public", table: "split_shared_settlements" }, () => void loadShared())
      .subscribe();
  } catch (error) {
    console.warn("Shared Split & Spend live updates unavailable.", error);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void loadShared();
  });
}

const allExpenses = () =>
  [...sharedExpenses, ...data.expenses].sort((a, b) => b.date.localeCompare(a.date));
const allSettlements = () => [...sharedSettlements, ...data.settlements];

// --- Money maths -------------------------------------------------------
// Each expense is split equally between the payer and everyone in
// splitWith. Balances are netted per friend against "me".
function computeBalances() {
  const balances = new Map(data.friends.map((friend) => [friend.id, 0]));
  allExpenses().forEach((expense) => {
    const participants = [expense.paidBy, ...expense.splitWith];
    const share = expense.amount / participants.length;
    if (expense.paidBy === "me") {
      expense.splitWith.forEach((id) => balances.set(id, (balances.get(id) || 0) + share));
    } else if (expense.splitWith.includes("me")) {
      balances.set(expense.paidBy, (balances.get(expense.paidBy) || 0) - share);
    }
  });
  allSettlements().forEach((settlement) => {
    const delta = settlement.direction === "they-paid-me" ? -settlement.amount : settlement.amount;
    balances.set(settlement.friendId, (balances.get(settlement.friendId) || 0) + delta);
  });
  return balances;
}

function myShare(expense) {
  const participants = [expense.paidBy, ...expense.splitWith];
  return participants.includes("me") ? expense.amount / participants.length : 0;
}

// Recurring expenses re-appear once per month, generated on load.
function generateRecurring() {
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  let changed = false;
  data.expenses
    .filter((expense) => expense.recurring)
    .forEach((template) => {
      const exists = data.expenses.some(
        (expense) => expense.recurringFrom === template.id && expense.date.startsWith(monthKey),
      );
      if (!exists && !template.date.startsWith(monthKey)) {
        data.expenses.unshift({
          ...template,
          id: uid(),
          recurring: false,
          recurringFrom: template.id,
          date: `${monthKey}-${template.date.slice(8, 10)}`,
        });
        changed = true;
      }
    });
  if (changed) saveLocal();
}

// --- Rendering ---------------------------------------------------------
function renderUpiCard() {
  const input = byId("myUpiId");
  if (input && document.activeElement !== input) input.value = data.myUpi || "";
  const apps = byId("splitUpiApps");
  if (apps) {
    apps.innerHTML = UPI_APPS.map((app) =>
      `<button type="button" role="radio" aria-checked="${data.upiApp === app.id}" class="split-app-pill${data.upiApp === app.id ? " is-selected" : ""}" data-upi-app="${app.id}">${app.label}</button>`).join("");
  }
  const status = byId("splitUpiStatus");
  if (status && !status.dataset.touched) {
    status.textContent = data.myUpi
      ? `Connected: ${data.myUpi} — friends can pay you in one tap.`
      : "Not connected yet. Your ID is only shared with friends you split with.";
  }
}

function render() {
  renderUpiCard();
  const balances = computeBalances();
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const monthExpenses = allExpenses().filter((expense) => expense.date.startsWith(monthKey));
  let owedToYou = 0;
  let youOwe = 0;
  balances.forEach((value) => {
    if (value > 0.005) owedToYou += value;
    if (value < -0.005) youOwe += -value;
  });
  byId("splitOwedToYou").textContent = money(owedToYou);
  byId("splitYouOwe").textContent = money(youOwe);

  // Balances list
  const balanceRows = data.friends
    .map((friend) => ({ friend, value: balances.get(friend.id) || 0 }))
    .filter(({ value }) => Math.abs(value) > 0.005)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  byId("splitBalances").innerHTML = balanceRows.length
    ? balanceRows.map(({ friend, value }) => {
        const owesYou = value > 0;
        const amount = Math.abs(value);
        const preferred = UPI_APPS.find((app) => app.id === data.upiApp) || UPI_APPS[0];
        let actions = "";
        let panel = "";
        if (splitSettings.upi && !owesYou && friend.upi) {
          actions = `<a class="split-upi-btn" href="${escapeHtml(upiPayLink(friend.upi, friend.name, amount, preferred.id))}">Pay ${money(amount)}${preferred.id === "any" ? " via UPI" : ` · ${preferred.label}`}</a>
            <button type="button" class="split-settle-btn" data-upi-more="${friend.id}" aria-expanded="false">More ways</button>`;
          panel = `<div class="split-upi-panel" data-upi-panel="${friend.id}" hidden>
            <div class="split-chip-list">${UPI_APPS.map((app) =>
              `<a class="split-app-pill" href="${escapeHtml(upiPayLink(friend.upi, friend.name, amount, app.id))}">${app.label}</a>`).join("")}</div>
            <div class="split-upi-panel-actions">
              <button type="button" class="split-settle-btn" data-copy-upi="${escapeHtml(friend.upi)}">Copy UPI ID</button>
              <button type="button" class="split-settle-btn" data-show-qr="${friend.id}">Show QR</button>
            </div>
            <div class="split-qr-panel" data-qr-panel="${friend.id}" hidden></div>
          </div>`;
        } else if (splitSettings.upi && !owesYou) {
          actions = `<button type="button" class="split-settle-btn" data-upi-more="${friend.id}" aria-expanded="false">Add their UPI ID</button>`;
          panel = `<div class="split-upi-panel" data-upi-panel="${friend.id}" hidden>
            <form class="split-inline-form" data-friend-upi-form="${friend.id}">
              <input maxlength="80" placeholder="${escapeHtml(friend.name)}'s UPI ID" aria-label="${escapeHtml(friend.name)}'s UPI ID" autocomplete="off" spellcheck="false">
              <button type="submit" class="split-upi-save">Save</button>
            </form>
          </div>`;
        } else if (splitSettings.upi && owesYou && data.myUpi) {
          actions = `<button type="button" class="split-upi-btn split-upi-btn-button" data-request-upi="${friend.id}">Request via UPI</button>
            <button type="button" class="split-settle-btn" data-show-qr="me-${friend.id}">Show QR</button>`;
          panel = `<div class="split-qr-panel" data-qr-panel="me-${friend.id}" hidden></div>`;
        } else if (splitSettings.upi && owesYou) {
          actions = `<small class="split-settle-note">Connect your UPI above to request this in one tap</small>`;
        }
        return `<div class="split-balance-block">
          <div class="split-balance-row">
          ${avatarHtml(friend)}
          <div><strong>${friendLabel(friend)}</strong>
          <small>${owesYou ? "owes you" : "you owe"}</small></div>
          <span class="${owesYou ? "is-positive" : "is-negative"}">${money(value)}</span>
          ${actions}
          ${owesYou ? `<button type="button" class="split-settle-btn" data-settle="${friend.id}">Mark settled</button>` : `<small class="split-settle-note">Only ${escapeHtml(friend.name)} can mark this settled</small>`}
          </div>
          ${panel}
        </div>`;
      }).join("")
    : `<p class="split-empty">All settled up. Add a shared expense and who owes whom shows up here.</p>`;

  // Friends + groups chips, form selects
  byId("splitFriendList").innerHTML = data.friends.length
    ? data.friends.map((friend) =>
        `<span class="split-chip">${avatarHtml(friend, true)}${friendLabel(friend)}${friend.upi ? "" : " (no UPI)"}
          <button type="button" data-remove-friend="${friend.id}" aria-label="Remove ${escapeHtml(friend.name)}">&times;</button></span>`).join("")
    : `<p class="split-empty">No friends yet.</p>`;
  byId("splitGroupList").innerHTML = data.groups.map((group) =>
    `<span class="split-chip">${escapeHtml(group.name)}
      <button type="button" data-remove-group="${group.id}" aria-label="Remove group ${escapeHtml(group.name)}">&times;</button></span>`).join("");

  const paidBy = byId("expensePaidBy");
  const paidByValue = paidBy.value;
  paidBy.innerHTML = `<option value="me">Me</option>` +
    data.friends.map((friend) => `<option value="${friend.id}">${escapeHtml(friend.name)}</option>`).join("");
  paidBy.value = [...paidBy.options].some((o) => o.value === paidByValue) ? paidByValue : "me";

  const groupOptions = `<option value="">No group</option>` +
    data.groups.map((group) => `<option value="${group.id}">${escapeHtml(group.name)}</option>`).join("");
  const groupSelect = byId("expenseGroup");
  const groupValue = groupSelect.value;
  groupSelect.innerHTML = groupOptions;
  groupSelect.value = groupValue;
  const filter = byId("splitGroupFilter");
  const filterValue = filter.value;
  filter.innerHTML = `<option value="">All groups</option>` +
    data.groups.map((group) => `<option value="${group.id}">${escapeHtml(group.name)}</option>`).join("");
  filter.value = filterValue;

  const checked = new Set(
    [...document.querySelectorAll("#expenseSplitWith input:checked")].map((input) => input.value),
  );
  byId("expenseSplitWith").innerHTML = data.friends.length
    ? data.friends.map((friend) =>
        `<label class="split-chip split-chip-check"><input type="checkbox" value="${friend.id}" ${checked.has(friend.id) ? "checked" : ""}> ${avatarHtml(friend, true)} ${friendLabel(friend)}</label>`).join("")
    : `<p class="split-empty">Add friends below to split with them. Solo expenses still count towards your spending.</p>`;

  // Category totals (this month, my share)
  const byCategory = new Map();
  monthExpenses.forEach((expense) =>
    byCategory.set(expense.category, (byCategory.get(expense.category) || 0) + myShare(expense)));
  byId("splitCategoryTotals").innerHTML = [...byCategory.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, total]) => `<span class="split-chip">${escapeHtml(category)} · ${money(total)}</span>`)
    .join("");

  // Expense list
  const friendName = (id) =>
    id === "me" ? "You" : id.startsWith("name:") ? id.slice(5) : data.friends.find((f) => f.id === id)?.name || "Someone";
  const groupName = (id) => data.groups.find((g) => g.id === id)?.name;
  const visible = allExpenses().filter((expense) => !filter.value || expense.groupId === filter.value);
  byId("splitExpenseList").innerHTML = visible.length
    ? visible.slice(0, 50).map((expense) => `
      <div class="split-expense-row">
        <div>
          <strong>${escapeHtml(expense.title)}</strong>
          <small>${escapeHtml(expense.category)} · ${expense.date} · paid by ${escapeHtml(friendName(expense.paidBy))}${
            expense.splitWith.length ? ` · split with ${expense.splitWith.map((id) => escapeHtml(friendName(id))).join(", ")}` : ""
          }${groupName(expense.groupId) || expense.groupName ? ` · ${escapeHtml(groupName(expense.groupId) || expense.groupName)}` : ""}${expense.recurring ? " · monthly" : ""}${expense.shared ? " · shared" : ""}</small>
        </div>
        <span>${money(expense.amount)}</span>
        <button type="button" class="split-delete-btn" data-delete-expense="${expense.id}" aria-label="Delete ${escapeHtml(expense.title)}">&times;</button>
      </div>`).join("")
    : `<p class="split-empty">Nothing here yet — your first expense takes five seconds.</p>`;
}

// --- Actions -----------------------------------------------------------
byId("splitExpenseForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const title = byId("expenseTitle").value.trim();
  const amount = Number(byId("expenseAmount").value);
  const message = byId("splitFormMessage");
  if (!title || !Number.isFinite(amount) || amount <= 0) {
    message.textContent = "Enter what it was for and a valid amount.";
    return;
  }
  const paidBy = byId("expensePaidBy").value;
  const splitWith = [...document.querySelectorAll("#expenseSplitWith input:checked")]
    .map((input) => input.value)
    .filter((id) => id !== paidBy);
  if (paidBy !== "me" && !splitWith.includes("me")) splitWith.push("me");
  const linkedInvolved = isLinked(paidBy) || splitWith.some(isLinked);
  if (linkedInvolved && splitSettings.shared && supabase && userId && !byId("expenseRecurring").checked) {
    const people = [paidBy, ...splitWith].map(personPayload);
    const { error } = await supabase.from("split_shared_expenses").insert({
      created_by: userId,
      title,
      amount: Math.round(amount * 100) / 100,
      category: byId("expenseCategory").value,
      expense_date: new Date().toISOString().slice(0, 10),
      paid_by: paidBy === "me" ? userId : paidBy,
      people,
      participant_ids: people.map((person) => person.id).filter(Boolean),
      group_name: data.groups.find((group) => group.id === byId("expenseGroup").value)?.name || null,
    });
    if (!error) {
      event.target.reset();
      message.textContent = "Added — now visible on everyone's account.";
      await loadShared();
      return;
    }
    console.warn("Shared expense could not be saved; keeping it local.", error);
    message.textContent = "Shared saving unavailable, so this was kept on your account only.";
  }
  data.expenses.unshift({
    id: uid(),
    title,
    amount: Math.round(amount * 100) / 100,
    category: byId("expenseCategory").value,
    date: new Date().toISOString().slice(0, 10),
    paidBy,
    splitWith,
    groupId: byId("expenseGroup").value || null,
    recurring: byId("expenseRecurring").checked,
  });
  saveLocal();
  event.target.reset();
  message.textContent = splitWith.length ? "Added and split." : "Added.";
  render();
});

byId("splitFriendForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const raw = byId("friendName").value.trim();
  const upi = byId("friendUpi").value.trim();
  const message = byId("splitFormMessage");
  if (!raw) return;
  if (raw.startsWith("@")) {
    const username = raw.replace(/^@+/, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,22}[a-z0-9]$/.test(username)) {
      message.textContent = "Enter a valid @username (3–24 characters).";
      return;
    }
    if (data.friends.some((friend) => friend.username === username)) {
      message.textContent = `@${username} is already in your friends.`;
      return;
    }
    try {
      if (!supabase) ({ supabase } = await import("./supabase.js"));
      const { data: rows, error } = await supabase.rpc("lookup_profile_by_username", { p_username: username });
      if (error) throw error;
      const person = rows?.[0];
      if (!person) {
        message.textContent = `No DayBoard profile found for @${username}. Add them by name instead, or check the spelling.`;
        return;
      }
      if (userId && person.id === userId) {
        message.textContent = "That's your own profile.";
        return;
      }
      data.friends.push({
        id: person.id,
        name: person.display_name || `@${person.username}`,
        username: person.username,
        avatar_url: person.avatar_url || "",
        upi: person.upi_id || upi,
      });
      message.textContent = `Added @${person.username}.`;
    } catch (error) {
      console.warn("Profile lookup failed.", error);
      message.textContent = "Profile lookup failed. Check your connection, or add them by name.";
      return;
    }
  } else {
    data.friends.push({ id: uid(), name: raw, upi });
  }
  saveLocal();
  event.target.reset();
  render();
});

byId("splitGroupForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = byId("groupName").value.trim();
  if (!name) return;
  data.groups.push({ id: uid(), name });
  saveLocal();
  event.target.reset();
  render();
});

byId("splitGroupFilter").addEventListener("change", render);

document.addEventListener("click", async (event) => {
  const settleId = event.target.closest("[data-settle]")?.dataset.settle;
  const deleteId = event.target.closest("[data-delete-expense]")?.dataset.deleteExpense;
  const removeFriendId = event.target.closest("[data-remove-friend]")?.dataset.removeFriend;
  const removeGroupId = event.target.closest("[data-remove-group]")?.dataset.removeGroup;
  if (settleId) {
    const value = computeBalances().get(settleId) || 0;
    // Only the person who is owed the money can mark it settled.
    if (value <= 0.005) return;
    if (isLinked(settleId) && supabase && userId) {
      const { error } = await supabase.from("split_shared_settlements").insert({
        created_by: userId,
        from_user: value > 0 ? settleId : userId,
        to_user: value > 0 ? userId : settleId,
        amount: Math.round(Math.abs(value) * 100) / 100,
      });
      if (!error) {
        await loadShared();
        return;
      }
      console.warn("Shared settlement could not be saved; keeping it local.", error);
    }
    if (Math.abs(value) > 0.005) {
      data.settlements.unshift({
        id: uid(),
        friendId: settleId,
        amount: Math.round(Math.abs(value) * 100) / 100,
        direction: value > 0 ? "they-paid-me" : "i-paid-them",
        date: new Date().toISOString().slice(0, 10),
      });
      saveLocal();
      render();
    }
  }
  if (deleteId) {
    const sharedExpense = sharedExpenses.find((expense) => expense.id === deleteId);
    if (sharedExpense && supabase && userId) {
      if (sharedExpense.createdBy === userId) {
        const { error } = await supabase.from("split_shared_expenses").delete().eq("id", deleteId);
        if (!error) {
          await loadShared();
          return;
        }
        console.warn("Shared expense could not be deleted.", error);
      } else {
        // Someone else added it: hide it on this account only.
        data.hiddenShared = [...(data.hiddenShared || []), deleteId];
        saveLocal();
        await loadShared();
        return;
      }
    }
    data.expenses = data.expenses.filter((expense) => expense.id !== deleteId);
    saveLocal();
    render();
  }
  if (removeFriendId) {
    data.friends = data.friends.filter((friend) => friend.id !== removeFriendId);
    saveLocal();
    render();
  }
  if (removeGroupId) {
    data.groups = data.groups.filter((group) => group.id !== removeGroupId);
    data.expenses.forEach((expense) => {
      if (expense.groupId === removeGroupId) expense.groupId = null;
    });
    saveLocal();
    render();
  }
});

// --- Connect UPI -------------------------------------------------------
byId("splitUpiForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = byId("myUpiId").value.trim();
  const status = byId("splitUpiStatus");
  status.dataset.touched = "1";
  if (value && !isValidUpiId(value)) {
    status.textContent = "That doesn't look like a UPI ID — it should be like yourname@okhdfcbank.";
    return;
  }
  data.myUpi = value;
  saveLocal();
  render();
  if (!value) {
    status.textContent = "UPI disconnected.";
    byId("splitMyQr").hidden = true;
    return;
  }
  status.textContent = `Connected: ${value} — friends can pay you in one tap.`;
  void showUpiQr(byId("splitMyQr"), value, ownProfile?.display_name || "TheDayBoard", 0);
  // Share it on the profile so linked friends auto-get it when settling.
  // Pre-migration this fails silently; local + synced copy still works.
  if (supabase && userId) {
    const { error } = await supabase
      .from(TABLES.userProfiles)
      .update({ upi_id: value })
      .eq("id", userId);
    if (error) console.warn("UPI ID saved on this account only.", error);
  }
});

document.addEventListener("submit", (event) => {
  const form = event.target.closest("[data-friend-upi-form]");
  if (!form) return;
  event.preventDefault();
  const friend = data.friends.find((item) => item.id === form.dataset.friendUpiForm);
  const value = form.querySelector("input").value.trim();
  if (!friend) return;
  if (!isValidUpiId(value)) {
    form.querySelector("input").focus();
    form.querySelector("input").placeholder = "Enter a valid UPI ID (name@bank)";
    return;
  }
  friend.upi = value;
  saveLocal();
  render();
});

document.addEventListener("click", async (event) => {
  const appId = event.target.closest("[data-upi-app]")?.dataset.upiApp;
  if (appId) {
    data.upiApp = appId;
    saveLocal();
    render();
    return;
  }
  const moreBtn = event.target.closest("[data-upi-more]");
  if (moreBtn) {
    const panel = document.querySelector(`[data-upi-panel="${CSS.escape(moreBtn.dataset.upiMore)}"]`);
    if (panel) {
      panel.hidden = !panel.hidden;
      moreBtn.setAttribute("aria-expanded", String(!panel.hidden));
    }
    return;
  }
  const copyBtn = event.target.closest("[data-copy-upi]");
  if (copyBtn) {
    await copyText(copyBtn.dataset.copyUpi, copyBtn);
    return;
  }
  const qrBtn = event.target.closest("[data-show-qr]");
  if (qrBtn) {
    const key = qrBtn.dataset.showQr;
    const panel = document.querySelector(`[data-qr-panel="${CSS.escape(key)}"]`);
    if (!panel) return;
    if (!panel.hidden) { panel.hidden = true; return; }
    const balances = computeBalances();
    if (key.startsWith("me-")) {
      const friendId = key.slice(3);
      await showUpiQr(panel, data.myUpi, ownProfile?.display_name || "TheDayBoard", Math.abs(balances.get(friendId) || 0));
    } else {
      const friend = data.friends.find((item) => item.id === key);
      if (friend?.upi) await showUpiQr(panel, friend.upi, friend.name, Math.abs(balances.get(key) || 0));
    }
    return;
  }
  const requestBtn = event.target.closest("[data-request-upi]");
  if (requestBtn) {
    const friend = data.friends.find((item) => item.id === requestBtn.dataset.requestUpi);
    const amount = Math.abs(computeBalances().get(requestBtn.dataset.requestUpi) || 0);
    const link = upiPayLink(data.myUpi, ownProfile?.display_name || "TheDayBoard", amount);
    const text = `${friend ? `${friend.name}, ` : ""}you owe me ${money(amount)} on Split & Spend. Pay via UPI: ${link}`;
    if (navigator.share) {
      try { await navigator.share({ title: "Split & Spend settlement", text }); return; }
      catch { /* user cancelled; fall through to copy */ }
    }
    await copyText(text, requestBtn);
  }
});

generateRecurring();
render();
void initSync().then(() => subscribeShared());
