// Split & Spend: expense tracking + bill splitting with manual settlement.
//
// Local-first: solo and name-only expenses work offline from
// localStorage and sync per-user via split_expenses
// (supabase-migration-split-spend.sql). Expenses split with linked
// @username friends are stored once in split_shared_expenses
// (supabase-migration-split-shared.sql) so every participant sees
// them on their own account, with shared settlements to match.
// Until those migrations are run, everything falls back to local.
import { getInitials, isSafeAvatarUrl, readCachedProfile } from "./profile-utils.js?v=20261225-clubsinterest389";
import { TABLES, STORAGE_KEYS, RPCS, CHANNELS, SITE_SETTING_KEYS, TIMEOUTS, SPLIT_SHARE, SPLIT_NUDGE } from "./config.js";
import { fetchAllRows } from "./helpers.js?v=20261225-clubsinterest389";
import { ensureUsername } from "./username-gate.js?v=20261225-clubsinterest389";

const STORAGE_KEY = STORAGE_KEYS.splitSpend;

const byId = (id) => document.getElementById(id);
const uid = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const money = (value) =>
  `₹${Math.abs(value).toLocaleString("en-IN", { maximumFractionDigits: value % 1 ? 2 : 0 })}`;
const escapeHtml = (text) =>
  String(text).replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]);

const emptyData = () => ({ friends: [], groups: [], expenses: [], settlements: [], hiddenShared: [], updatedAt: 0 });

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
let splitSettings = { enabled: true, shared: true, share: true, nudge: true };
let currentBalanceRows = [];

function saveLocal() {
  if (userId) data.ownerId = userId;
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
  if (!supabase || !userId || (data.ownerId && data.ownerId !== userId)) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    const { error } = await supabase
      .from(TABLES.splitExpenses)
      .upsert({ owner: userId, data, updated_at: new Date(data.updatedAt).toISOString() }, { onConflict: "owner" });
    setSyncStatus(error ? "Saved on this device. Sync unavailable." : "Synced to your account.");
  }, TIMEOUTS.splitSyncDebounceMs);
}

async function initSync() {
  try {
    ({ supabase } = await import("./supabase.js"));
    const { data: sessionData } = await supabase.auth.getSession();
    userId = sessionData?.session?.user?.id ?? null;
    void loadSplitSettings();
    if (!userId) {
      setSyncStatus("Saved on this device.");
      return;
    }
    // Local Split data is per-account: never load or sync another
    // account's blob after an account switch on this device. A legacy
    // blob with no owner is adopted by the first signed-in account.
    if (data.ownerId && data.ownerId !== userId) { data = emptyData(); render(); }
    else if (!data.ownerId && (data.updatedAt || 0) > 0) data.ownerId = userId;
    render();
    void ensureUsername({ supabase, user: sessionData.session.user });
    void loadOwnProfile();
    void refreshFriendProfiles();
    void loadShared();
    const { data: row, error } = await supabase
      .from(TABLES.splitExpenses)
      .select("data, updated_at")
      .eq("owner", userId)
      .maybeSingle();
    if (error) {
      setSyncStatus("Saved on this device. Sync unavailable.");
      return;
    }
    const remote = row?.data;
    if (remote && Array.isArray(remote.expenses) && (!remote.ownerId || remote.ownerId === userId) && (remote.updatedAt || 0) > (data.updatedAt || 0)) {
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
  friend.username ? `${escapeHtml(friend.name)} <small>@${escapeHtml(friend.username)}</small>` : escapeHtml(friend.name);

async function loadOwnProfile() {
  const slot = byId("splitOwnProfile");
  if (!slot || !userId) return;
  let profile = readCachedProfile(userId);
  if (!profile?.username) {
    const { data: row } = await supabase
      .from(TABLES.userProfiles)
      .select("display_name, username, avatar_url")
      .eq("id", userId)
      .maybeSingle();
    profile = row || profile;
  }
  if (!profile) return;
  ownProfile = profile;
  const name = profile.display_name || (profile.username ? `@${profile.username}` : "Your profile");
  slot.innerHTML = `${avatarHtml({ name, username: profile.username, avatar_url: profile.avatar_url })}
    <div><strong>${escapeHtml(name)}</strong><small>${profile.username ? `@${escapeHtml(profile.username)}` : "Create your @username below to split with linked friends"}</small></div>`;
  slot.hidden = false;
}

// Keep linked friends' names/photos fresh from their DayBoard profiles.
async function refreshFriendProfiles() {
  const linked = data.friends.filter((friend) => friend.username);
  if (!linked.length || !supabase) return;
  let changed = false;
  for (const friend of linked) {
    try {
      const { data: rows } = await supabase.rpc(RPCS.lookupProfileByUsername, { p_username: friend.username });
      const person = rows?.[0];
      if (!person) continue;
      const name = person.display_name || `@${person.username}`;
      if (friend.name !== name || friend.avatar_url !== (person.avatar_url || "")) {
        friend.name = name;
        friend.avatar_url = person.avatar_url || "";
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
    };
  }
  const friend = data.friends.find((f) => f.id === id);
  return {
    id: friend?.username ? friend.id : null,
    name: friend?.name || "Someone",
    username: friend?.username || null,
    avatar_url: friend?.avatar_url || "",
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
      if (!existing) {
        data.friends.push({
          id: person.id,
          name: person.name || `@${person.username}`,
          username: person.username || null,
          avatar_url: person.avatar_url || "",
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
      .in("key", [SITE_SETTING_KEYS.splitEnabled, SITE_SETTING_KEYS.splitSharedEnabled, SITE_SETTING_KEYS.splitShareEnabled, SITE_SETTING_KEYS.splitNudgeEnabled, SITE_SETTING_KEYS.splitResetAt]);
    const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
    splitSettings = {
      enabled: values.split_enabled !== "false",
      shared: values.split_shared_enabled !== "false",
      share: values.split_share_enabled !== "false",
      nudge: values.split_nudge_enabled !== "false",
    };
    // Admin reset: wipe stale local data so it cannot resurrect.
    const resetAt = values.split_reset_at ? Date.parse(values.split_reset_at) : 0;
    if (resetAt && (data.updatedAt || 0) < resetAt && (data.expenses.length || data.settlements.length)) {
      data = { ...emptyData(), friends: data.friends, groups: data.groups, updatedAt: Date.now() };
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
      fetchAllRows((from, to) => supabase.from(TABLES.splitSharedExpenses).select("*").order("expense_date", { ascending: false }).range(from, to)),
      fetchAllRows((from, to) => supabase.from(TABLES.splitSharedSettlements).select("*").order("created_at", { ascending: false }).range(from, to)),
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
        const { error } = await supabase.from(TABLES.splitSharedExpenses).insert({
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
      .channel(CHANNELS.splitShared)
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitSharedExpenses }, () => void loadShared())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitSharedSettlements }, () => void loadShared())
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

// --- Share settle-up summary ------------------------------------------
// Pure text builder (unit-tested by extraction). Linked friends are
// named by @username only; name-only friends keep their typed name.
const SHARE = SPLIT_SHARE;
function buildSplitShareText(rows, origin) {
  const lines = rows.map(({ friend, value }) => {
    const name = friend.username ? `@${friend.username}` : friend.name;
    const template = value > 0 ? SHARE.owesYouLine : SHARE.youOweLine;
    return template.replace("{name}", name).replace("{amount}", money(value));
  });
  return [
    SHARE.heading,
    "",
    ...lines,
    "",
    SHARE.footer.replace("{url}", `${origin}${SHARE.path}`),
  ].join("\n");
}

// --- Settle nudge ------------------------------------------------------
// Pure text builder (unit-tested by extraction). Only linked
// @username friends who owe you get a Nudge button; name-only
// friends never do. Sending + the once-per-day-per-pair rate limit
// happen atomically in the send_split_nudge RPC.
const NUDGE = SPLIT_NUDGE;
function buildSplitNudgeMessage(friend, value, origin) {
  return NUDGE.messageTemplate
    .replace("{username}", friend.username)
    .replace("{amount}", money(value))
    .replace("{url}", `${origin}${NUDGE.path}`);
}
const canNudge = (friend, value) =>
  Boolean(value > 0.005 && friend.username && userId && splitSettings.nudge);

// --- Rendering ---------------------------------------------------------
function render() {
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
        return `<div class="split-balance-block">
          <div class="split-balance-row">
          ${avatarHtml(friend)}
          <div><strong>${friendLabel(friend)}</strong>
          <small>${owesYou ? "owes you" : "you owe"}</small></div>
          <span class="${owesYou ? "is-positive" : "is-negative"}">${money(value)}</span>
          ${owesYou ? `<button type="button" class="split-settle-btn" data-settle="${friend.id}">Mark settled</button>` : `<small class="split-settle-note">Only ${escapeHtml(friend.name)} can mark this settled</small>`}
          ${canNudge(friend, value) ? `<button type="button" class="split-nudge-btn" data-nudge="${friend.id}" aria-label="Nudge @${escapeHtml(friend.username)} to settle ${money(value)}">${NUDGE.buttonLabel}</button>` : ""}
          </div>
        </div>`;
      }).join("")
    : `<p class="split-empty">All settled up. Add a shared expense and who owes whom shows up here.</p>`;
  currentBalanceRows = balanceRows;
  const shareButton = byId("splitShareSettle");
  if (shareButton) shareButton.hidden = !(splitSettings.share && balanceRows.length);

  // Friends + groups chips, form selects
  byId("splitFriendList").innerHTML = data.friends.length
    ? data.friends.map((friend) =>
        `<span class="split-chip">${avatarHtml(friend, true)}${friendLabel(friend)}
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
    ? visible.map((expense) => `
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
    const { error } = await supabase.from(TABLES.splitSharedExpenses).insert({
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
  const message = byId("splitFormMessage");
  if (!raw) return;
  if (raw.startsWith("@")) {
    if (!ownProfile?.username) {
      await ensureUsername({ supabase, user: { id: userId } });
      await loadOwnProfile();
    }
    if (!ownProfile?.username) {
      message.textContent = "Your @username is still being set up. Try again in a moment.";
      return;
    }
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
      const { data: rows, error } = await supabase.rpc(RPCS.lookupProfileByUsername, { p_username: username });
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
        
      });
      message.textContent = `Added @${person.username}.`;
    } catch (error) {
      console.warn("Profile lookup failed.", error);
      message.textContent = "Profile lookup failed. Check your connection, or add them by name.";
      return;
    }
  } else {
    data.friends.push({ id: uid(), name: raw });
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
  const nudgeButton = event.target.closest("[data-nudge]");
  if (nudgeButton && !nudgeButton.disabled) {
    const friend = data.friends.find((item) => item.id === nudgeButton.dataset.nudge);
    const value = friend ? computeBalances().get(friend.id) || 0 : 0;
    if (!friend || !canNudge(friend, value) || !supabase) return;
    nudgeButton.disabled = true;
    nudgeButton.textContent = NUDGE.sendingLabel;
    const showFeedback = (label) => {
      nudgeButton.textContent = label;
      setTimeout(() => {
        nudgeButton.textContent = NUDGE.buttonLabel;
        nudgeButton.disabled = false;
      }, NUDGE.feedbackMs);
    };
    try {
      const { data: result, error } = await supabase.rpc(RPCS.sendSplitNudge, {
        p_to_user: friend.id,
        p_amount: Math.round(value * 100) / 100,
        p_message: buildSplitNudgeMessage(friend, value, window.location.origin),
      });
      if (error) throw error;
      if (result?.status === "sent") showFeedback(NUDGE.sentLabel);
      else if (result?.status === "rate_limited") showFeedback(NUDGE.rateLimitedLabel);
      else if (result?.status === "disabled") showFeedback(NUDGE.disabledLabel);
      else showFeedback(NUDGE.failedLabel);
    } catch (error) {
      console.warn("Settle nudge could not be sent.", error);
      showFeedback(NUDGE.failedLabel);
    }
    return;
  }
  const settleId = event.target.closest("[data-settle]")?.dataset.settle;
  const deleteId = event.target.closest("[data-delete-expense]")?.dataset.deleteExpense;
  const removeFriendId = event.target.closest("[data-remove-friend]")?.dataset.removeFriend;
  const removeGroupId = event.target.closest("[data-remove-group]")?.dataset.removeGroup;
  if (settleId) {
    const value = computeBalances().get(settleId) || 0;
    // Only the person who is owed the money can mark it settled.
    if (value <= 0.005) return;
    if (isLinked(settleId) && supabase && userId) {
      const { error } = await supabase.from(TABLES.splitSharedSettlements).insert({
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
        const { error } = await supabase.from(TABLES.splitSharedExpenses).delete().eq("id", deleteId);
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

const splitShareButton = byId("splitShareSettle");
if (splitShareButton) {
  splitShareButton.textContent = SHARE.buttonLabel;
  splitShareButton.addEventListener("click", async () => {
    if (!splitSettings.share || !currentBalanceRows.length) return;
    const text = buildSplitShareText(currentBalanceRows, window.location.origin);
    const showFeedback = (label) => {
      splitShareButton.textContent = label;
      setTimeout(() => { splitShareButton.textContent = SHARE.buttonLabel; }, SHARE.feedbackMs);
    };
    const recordShare = () => {
      // Count only (no personal data); fire-and-forget on a real share/copy.
      const client = supabase
        ? Promise.resolve(supabase)
        : import("./supabase.js").then((module) => module.supabase);
      void client.then((client) => client.rpc(RPCS.recordSplitShare)).catch(() => {});
    };
    try {
      if (navigator.share) {
        await navigator.share({ title: SHARE.title, text, url: `${window.location.origin}${SHARE.path}` });
        showFeedback(SHARE.sharedLabel);
      } else {
        await navigator.clipboard.writeText(text);
        showFeedback(SHARE.copiedLabel);
      }
      recordShare();
    } catch (error) {
      // Dismissing the share sheet is not a failure and is not counted.
      if (error?.name !== "AbortError") showFeedback(SHARE.failedLabel);
    }
  });
}

generateRecurring();
render();
void initSync().then(() => subscribeShared());
