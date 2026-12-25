// Split & Spend: expense tracking + bill splitting with manual settlement.
//
// Local-first: solo and name-only expenses work offline from
// localStorage and sync per-user via split_expenses
// (supabase-migration-split-spend.sql). Expenses split with linked
// @username friends are stored once in split_shared_expenses
// (supabase-migration-split-shared.sql) so every participant sees
// them on their own account, with shared settlements to match.
// Until those migrations are run, everything falls back to local.
import { getInitials, isSafeAvatarUrl, readCachedProfile } from "./profile-utils.js?v=20261225-teamchallengesmutedurations407";
import { TABLES, STORAGE_KEYS, RPCS, CHANNELS, SITE_SETTING_KEYS, TIMEOUTS, SPLIT_SHARE, SPLIT_NUDGE, SPLIT_GROUPS, SPLIT_RECURRING } from "./config.js";
import { fetchAllRows } from "./helpers.js?v=20261225-teamchallengesmutedurations407";
import { ensureUsername } from "./username-gate.js?v=20261225-teamchallengesmutedurations407";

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
let splitSettings = { enabled: true, shared: true, share: true, nudge: true, groups: true, recurring: true };
let splitGroups = [];
let splitGroupsLoaded = false;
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
      renderSplitGroups();
      renderSplitRecurring();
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
    void loadSplitRecurring();
    void loadSplitGroups();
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
      .in("key", [SITE_SETTING_KEYS.splitEnabled, SITE_SETTING_KEYS.splitSharedEnabled, SITE_SETTING_KEYS.splitShareEnabled, SITE_SETTING_KEYS.splitNudgeEnabled, SITE_SETTING_KEYS.splitGroupsEnabled, SITE_SETTING_KEYS.splitRecurringEnabled, SITE_SETTING_KEYS.splitResetAt]);
    const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
    splitSettings = {
      enabled: values.split_enabled !== "false",
      shared: values.split_shared_enabled !== "false",
      share: values.split_share_enabled !== "false",
      nudge: values.split_nudge_enabled !== "false",
      groups: values.split_groups_enabled !== "false",
      recurring: values.split_recurring_enabled !== "false",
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
    renderSplitGroups();
    renderSplitRecurring();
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
    supabase
      .channel(CHANNELS.splitRecurring)
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitRecurringTemplates }, () => void loadSplitRecurring())
      .subscribe();
    supabase
      .channel(CHANNELS.splitGroups)
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroups }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupMembers }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupExpenses }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupSettlements }, () => void loadSplitGroups())
      .subscribe();
  } catch (error) {
    console.warn("Shared Split & Spend live updates unavailable.", error);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void loadSplitRecurring();
      void loadSplitGroups();
    }
  });
}

const groupExpensesLocal = () => splitGroups.flatMap((group) =>
  (group.expenses || []).map((expense) => ({
    id: expense.id,
    groupExpense: true,
    createdBy: expense.createdBy,
    title: expense.title,
    amount: Number(expense.amount),
    category: expense.category || "Other",
    date: String(expense.date).slice(0, 10),
    paidBy: expense.paidBy === userId ? "me" : expense.paidBy,
    splitWith: (expense.splitAmong || [])
      .filter((id) => id !== expense.paidBy)
      .map((id) => (id === userId ? "me" : id)),
    groupId: group.id,
    groupName: group.name,
  })));
const groupSettlementsLocal = () => splitGroups.flatMap((group) =>
  (group.settlements || [])
    .filter((item) => item.fromUser === userId || item.toUser === userId)
    .map((item) => ({
      id: item.id,
      friendId: item.fromUser === userId ? item.toUser : item.fromUser,
      amount: Number(item.amount),
      direction: item.toUser === userId ? "they-paid-me" : "i-paid-them",
      date: String(item.date).slice(0, 10),
    })));
const allExpenses = () =>
  [...sharedExpenses, ...groupExpensesLocal(), ...data.expenses]
    .sort((a, b) => b.date.localeCompare(a.date));
const allSettlements = () =>
  [...sharedSettlements, ...groupSettlementsLocal(), ...data.settlements];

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
  renderRecurringFormOptions();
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
    data.groups.map((group) => `<option value="${group.id}">${escapeHtml(group.name)}</option>`).join("") +
    splitGroups.map((group) => `<option value="${group.id}">${escapeHtml(group.name)}</option>`).join("");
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
        ${!expense.groupExpense || expense.createdBy === userId || expense.paidBy === "me"
          ? `<button type="button" class="split-delete-btn" data-delete-expense="${expense.id}" aria-label="Delete ${escapeHtml(expense.title)}">&times;</button>` : ""}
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
    const groupExpense = groupExpensesLocal().find((expense) => expense.id === deleteId);
    if (groupExpense && supabase && userId) {
      const { error } = await supabase.rpc(RPCS.deleteSplitGroupExpense,
        { p_expense: deleteId });
      if (!error) { await loadSplitGroups(); return; }
      console.warn("Group expense could not be deleted.", error);
      return;
    }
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

// --- Split groups (named, shared with @username members) ------------
// Server truth via my_split_groups; group expenses/settlements also
// fold into the personal balances/expense list above. Plain text and
// existing split rows/chips only; copy central in SPLIT_GROUPS.
const SG = SPLIT_GROUPS.labels;
const sgFill = (text, values) => Object.entries(values)
  .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), text);
let splitGroupsLoading = false;

function groupBalances(group) {
  const balances = new Map();
  const bump = (id, delta) => balances.set(id, (balances.get(id) || 0) + delta);
  (group.members || []).forEach((member) => bump(member.id, 0));
  (group.expenses || []).forEach((expense) => {
    const among = expense.splitAmong || [];
    if (!among.length) return;
    const share = Number(expense.amount) / among.length;
    among.forEach((id) => bump(id, id === expense.paidBy
      ? Number(expense.amount) - share : -share));
  });
  (group.settlements || []).forEach((item) => {
    bump(item.fromUser, Number(item.amount));
    bump(item.toUser, -Number(item.amount));
  });
  return balances;
}

// Fewest transfers that settle everyone (greedy largest-first).
function settleAllTransfers(balances) {
  const debtors = [...balances.entries()]
    .filter(([, value]) => value < -0.005)
    .map(([id, value]) => ({ id, amount: -value }))
    .sort((a, b) => b.amount - a.amount);
  const creditors = [...balances.entries()]
    .filter(([, value]) => value > 0.005)
    .map(([id, value]) => ({ id, amount: value }))
    .sort((a, b) => b.amount - a.amount);
  const transfers = [];
  let d = 0; let c = 0;
  while (d < debtors.length && c < creditors.length) {
    const amount = Math.min(debtors[d].amount, creditors[c].amount);
    if (amount > 0.005) {
      transfers.push({ from: debtors[d].id, to: creditors[c].id,
        amount: Math.round(amount * 100) / 100 });
    }
    debtors[d].amount -= amount;
    creditors[c].amount -= amount;
    if (debtors[d].amount <= 0.005) d += 1;
    if (creditors[c].amount <= 0.005) c += 1;
  }
  return transfers;
}

function ensureFriendsFromGroups() {
  let changed = false;
  splitGroups.forEach((group) => (group.members || []).forEach((member) => {
    if (!member.id || member.id === userId) return;
    if (!data.friends.some((friend) => friend.id === member.id)) {
      data.friends.push({ id: member.id, name: member.name,
        username: member.username || null,
        avatar_url: member.avatar_url || "" });
      changed = true;
    }
  }));
  if (changed) saveLocal();
}

async function loadSplitGroups() {
  if (!supabase || !userId || splitGroupsLoading) return;
  splitGroupsLoading = true;
  try {
    const { data: result, error } = await supabase.rpc(RPCS.mySplitGroups);
    if (error) throw error;
    splitGroups = Array.isArray(result?.groups) ? result.groups : [];
    splitSettings.groups = result?.enabled !== false;
    splitGroupsLoaded = true;
    ensureFriendsFromGroups();
    renderSplitGroups();
    render();
  } catch (error) {
    console.warn("Split groups could not load.", error);
    splitGroupsLoaded = true;
    renderSplitGroups(true);
  } finally {
    splitGroupsLoading = false;
  }
}

function renderSplitGroups(unavailable = false) {
  const card = byId("splitGroupsCard");
  if (!card) return;
  byId("splitGroupsTitle").textContent = SG.title;
  byId("splitGroupsIntro").textContent = SG.intro;
  byId("splitGroupName").placeholder = SG.namePlaceholder;
  byId("splitGroupMembers").placeholder = SG.membersPlaceholder;
  byId("splitGroupCreateBtn").textContent = SG.create;
  const createForm = byId("splitGroupCreateForm");
  const status = byId("splitGroupsStatus");
  const list = byId("splitGroupsList");
  if (!splitSettings.enabled) { card.hidden = true; return; }
  card.hidden = false;
  if (!userId) {
    createForm.hidden = true;
    list.innerHTML = `<p class="split-empty">${SG.signedOut}</p>`;
    return;
  }
  if (!splitSettings.groups) {
    createForm.hidden = true;
    list.innerHTML = `<p class="split-empty">${SG.off}</p>` +
      splitGroups.map((group) => groupHtml(group, true)).join("");
    bindSplitGroupActions(list);
    return;
  }
  createForm.hidden = false;
  if (unavailable && !splitGroups.length) {
    list.innerHTML = `<p class="split-empty">${SG.unavailable}</p>`;
    return;
  }
  // Keep half-typed group expense/member inputs across live refreshes.
  const drafts = new Map([...list.querySelectorAll("input, select")]
    .filter((el) => el.id).map((el) => [el.id,
      el.type === "checkbox" ? el.checked : el.value]));
  list.innerHTML = splitGroups.length
    ? splitGroups.map((group) => groupHtml(group, false)).join("")
    : `<p class="split-empty">${SG.empty}</p>`;
  drafts.forEach((value, id) => {
    const el = byId(id);
    if (!el) return;
    if (el.type === "checkbox") el.checked = value;
    else if (value) el.value = value;
  });
  bindSplitGroupActions(list);
  void status;
}

function groupHtml(group, readOnly) {
  const members = group.members || [];
  const byMemberId = new Map(members.map((member) => [member.id, member]));
  const labelOf = (id) => id === userId ? SG.you
    : `@${byMemberId.get(id)?.username || "member"}`;
  const usernameOf = (id) => byMemberId.get(id)?.username
    || (id === userId ? ownProfile?.username : null) || "member";
  const balances = groupBalances(group);
  const transfers = settleAllTransfers(balances);
  const isCreator = group.createdBy === userId;
  const memberRows = members.map((member) => `
    <span class="split-chip">${avatarHtml(member, true)}@${escapeHtml(member.username || "")}${
      member.id === group.createdBy ? ` · ${SG.creator}` : ""}${
      member.id === userId ? ` · ${SG.you}` : ""}${
      isCreator && member.id !== userId && !readOnly
        ? `<button type="button" data-sg-remove="${group.id}:${member.id}" aria-label="${SG.removeMember} @${escapeHtml(member.username || "")}">&times;</button>` : ""}
    </span>`).join("");
  const balanceRows = [...balances.entries()]
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([id, value]) => `<div class="split-balance-row">
      <div><strong>${escapeHtml(labelOf(id))}</strong>
      <small>${Math.abs(value) <= 0.005 ? SG.settled
        : sgFill(value > 0 ? SG.isOwed : SG.owes, { amount: money(value) })}</small></div>
      <span class="${value > 0.005 ? "is-positive" : value < -0.005 ? "is-negative" : ""}">${money(value)}</span>
    </div>`).join("");
  const transferRows = transfers.length ? transfers.map((transfer) => `
    <div class="split-balance-row">
      <div><strong>${sgFill(SG.settleAllLine, {
        from: escapeHtml(usernameOf(transfer.from)),
        to: escapeHtml(usernameOf(transfer.to)),
        amount: money(transfer.amount) })}</strong></div>
      ${transfer.to === userId && !readOnly
        ? `<button type="button" class="split-settle-btn" data-sg-settle="${group.id}:${transfer.from}:${transfer.amount}">${SG.markSettled}</button>`
        : `<small class="split-settle-note">${sgFill(SG.onlyOwedMarks, { username: escapeHtml(usernameOf(transfer.to)) })}</small>`}
    </div>`).join("")
    : `<p class="split-empty">${SG.settleAllDone}</p>`;
  const expenseRows = (group.expenses || []).length
    ? group.expenses.map((expense) => `<div class="split-expense-row">
        <div><strong>${escapeHtml(expense.title)}</strong>
        <small>${escapeHtml(expense.category || "Other")} · ${String(expense.date).slice(0, 10)} · ${
          sgFill(SG.paidByLine, { username: escapeHtml(usernameOf(expense.paidBy)) })} · ${
          sgFill(SG.splitAmongLine, { count: (expense.splitAmong || []).length })}</small></div>
        <span>${money(expense.amount)}</span>
        ${(expense.createdBy === userId || expense.paidBy === userId) && !readOnly
          ? `<button type="button" class="split-delete-btn" data-sg-delete-expense="${expense.id}" aria-label="${SG.deleteExpense} ${escapeHtml(expense.title)}">&times;</button>` : ""}
      </div>`).join("")
    : `<p class="split-empty">${SG.noExpenses}</p>`;
  const memberOptions = members.map((member) =>
    `<option value="${member.id}" ${member.id === userId ? "selected" : ""}>@${escapeHtml(member.username || "")}</option>`).join("");
  const splitChecks = members.map((member) => `
    <label class="split-chip split-chip-check"><input type="checkbox" id="sgAmong-${group.id}-${member.id}" value="${member.id}" checked> @${escapeHtml(member.username || "")}</label>`).join("");
  return `<section class="split-group-block" aria-label="${escapeHtml(group.name)}">
    <div class="split-group-head">
      <h3>${escapeHtml(group.name)}</h3>
      <small>${sgFill(members.length === 1 ? SG.memberOne : SG.members,
        { count: members.length })}</small>
      <span class="split-group-actions">
        <button type="button" class="split-group-action" data-sg-leave="${group.id}">${SG.leave}</button>
        ${isCreator && !readOnly
          ? `<button type="button" class="split-group-action is-danger" data-sg-delete="${group.id}">${SG.deleteGroup}</button>` : ""}
      </span>
    </div>
    <div class="split-chip-list">${memberRows}</div>
    ${isCreator && !readOnly ? `<form onsubmit="return false" class="split-inline-form split-group-add-member" data-sg-add-member="${group.id}">
      <input id="sgAddMember-${group.id}" maxlength="25" required placeholder="${SG.addMemberPlaceholder}" aria-label="${SG.addMemberPlaceholder}">
      <button type="submit">${SG.addMember}</button></form>` : ""}
    <h4>${SG.balancesTitle}</h4>
    ${balanceRows || `<p class="split-empty">${SG.allSettled}</p>`}
    <h4>${SG.settleAllTitle}</h4>
    ${transferRows}
    ${readOnly ? "" : `<form onsubmit="return false" class="split-group-expense-form" data-sg-expense="${group.id}">
      <h4>${SG.addExpenseTitle}</h4>
      <div class="split-form-row">
        <label>${SG.addExpenseTitle}<input id="sgTitle-${group.id}" maxlength="80" required placeholder="${SG.expenseTitlePlaceholder}"></label>
        <label>${SG.amountPlaceholder}<input id="sgAmount-${group.id}" type="number" min="1" step="0.01" required placeholder="${SG.amountPlaceholder}"></label>
      </div>
      <div class="split-form-row">
        <label>${SG.paidBy}<select id="sgPaidBy-${group.id}">${memberOptions}</select></label>
        <label>Category<select id="sgCategory-${group.id}">${
          SPLIT_GROUPS.categories.map((category) =>
            `<option>${escapeHtml(category)}</option>`).join("")}</select></label>
      </div>
      <fieldset class="split-friends-field"><legend>${SG.splitAmong}</legend>
        <div class="split-chip-list">${splitChecks}</div></fieldset>
      <button type="submit" class="split-primary-btn">${SG.addExpense}</button>
    </form>`}
    <h4>${SG.expensesTitle}</h4>
    ${expenseRows}
  </section>`;
}

function bindSplitGroupActions(list) {
  list.querySelectorAll("[data-sg-add-member]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const groupId = form.dataset.sgAddMember;
      const input = byId(`sgAddMember-${groupId}`);
      const status = byId("splitGroupsStatus");
      const { data: result, error } = await supabase.rpc(
        RPCS.addSplitGroupMember,
        { p_group: groupId, p_username: input.value.trim() });
      status.textContent = error ? SG.memberAddFailed
        : result?.status === "already" ? SG.memberAlready : SG.memberAdded;
      if (!error) await loadSplitGroups();
    });
  });
  list.querySelectorAll("[data-sg-expense]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const groupId = form.dataset.sgExpense;
      const status = byId("splitGroupsStatus");
      const paidBy = byId(`sgPaidBy-${groupId}`).value;
      const among = [...form.querySelectorAll("input[type=checkbox]:checked")]
        .map((input) => input.value);
      if (!among.includes(paidBy)) among.push(paidBy);
      const { error } = await supabase.rpc(RPCS.addSplitGroupExpense, {
        p_group: groupId,
        p_title: byId(`sgTitle-${groupId}`).value.trim(),
        p_amount: Number(byId(`sgAmount-${groupId}`).value),
        p_category: byId(`sgCategory-${groupId}`).value,
        p_paid_by: paidBy,
        p_split_among: among,
      });
      status.textContent = error ? SG.expenseFailed : SG.expenseAdded;
      if (!error) await loadSplitGroups();
    });
  });
}

byId("splitGroupCreateForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = byId("splitGroupsStatus");
  const button = byId("splitGroupCreateBtn");
  const usernames = byId("splitGroupMembers").value
    .split(/[\s,]+/).map((name) => name.trim()).filter(Boolean);
  button.disabled = true;
  button.textContent = SG.creating;
  const { error } = supabase && userId
    ? await supabase.rpc(RPCS.createSplitGroup, {
        p_name: byId("splitGroupName").value.trim(),
        p_usernames: usernames })
    : { error: new Error("signed out") };
  button.disabled = false;
  button.textContent = SG.create;
  status.textContent = error ? SG.createFailed : SG.created;
  if (!error) {
    event.target.reset();
    await loadSplitGroups();
  }
});

document.addEventListener("click", async (event) => {
  const status = byId("splitGroupsStatus");
  const settle = event.target.closest("[data-sg-settle]")?.dataset.sgSettle;
  const leave = event.target.closest("[data-sg-leave]")?.dataset.sgLeave;
  const deleteGroup = event.target.closest("[data-sg-delete]")?.dataset.sgDelete;
  const remove = event.target.closest("[data-sg-remove]")?.dataset.sgRemove;
  const deleteExpense = event.target.closest("[data-sg-delete-expense]")
    ?.dataset.sgDeleteExpense;
  if (!settle && !leave && !deleteGroup && !remove && !deleteExpense) return;
  if (!supabase || !userId) return;
  const groupOf = (id) => splitGroups.find((group) => group.id === id);
  if (settle) {
    const [groupId, from, amount] = settle.split(":");
    const { error } = await supabase.rpc(RPCS.settleSplitGroupTransfer, {
      p_group: groupId, p_from: from, p_amount: Number(amount) });
    status.textContent = error ? SG.transferFailed : SG.transferSettled;
    if (!error) await loadSplitGroups();
  } else if (leave) {
    if (!window.confirm(sgFill(SG.leaveConfirm,
      { name: groupOf(leave)?.name || "" }))) return;
    const { error } = await supabase.rpc(RPCS.leaveSplitGroup,
      { p_group: leave });
    status.textContent = error ? SG.leaveFailed : SG.left;
    if (!error) await loadSplitGroups();
  } else if (deleteGroup) {
    if (!window.confirm(sgFill(SG.deleteConfirm,
      { name: groupOf(deleteGroup)?.name || "" }))) return;
    const { error } = await supabase.rpc(RPCS.deleteSplitGroup,
      { p_group: deleteGroup });
    status.textContent = error ? SG.deleteFailed : SG.deleted;
    if (!error) await loadSplitGroups();
  } else if (remove) {
    const [groupId, memberId] = remove.split(":");
    const group = groupOf(groupId);
    const member = group?.members?.find((item) => item.id === memberId);
    if (!window.confirm(sgFill(SG.removeConfirm, {
      username: member?.username || "", name: group?.name || "" }))) return;
    const { error } = await supabase.rpc(RPCS.removeSplitGroupMember,
      { p_group: groupId, p_user: memberId });
    status.textContent = error ? SG.memberRemoveFailed : SG.memberRemoved;
    if (!error) await loadSplitGroups();
  } else if (deleteExpense) {
    const { error } = await supabase.rpc(RPCS.deleteSplitGroupExpense,
      { p_expense: deleteExpense });
    status.textContent = error ? SG.expenseDeleteFailed : SG.expenseDeleted;
    if (!error) await loadSplitGroups();
  }
});


// --- Split recurring expenses (weekly/monthly shared templates) ----
// Server truth via my_split_recurring, which also adds due ones as
// normal shared expenses on open (no background scheduler). Plain
// text and existing split rows/chips only; copy central in
// SPLIT_RECURRING.
const SR = SPLIT_RECURRING.labels;
const srFill = (text, values) => Object.entries(values)
  .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), text);
let splitRecurring = [];
let splitRecurringLoaded = false;
let splitRecurringLoading = false;
const linkedFriends = () => data.friends.filter((friend) => friend.username);
const istToday = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const srDate = (iso) => new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
}).format(new Date(`${String(iso).slice(0, 10)}T12:00:00+05:30`));

async function loadSplitRecurring() {
  if (!supabase || !userId || splitRecurringLoading) {
    if (!userId) renderSplitRecurring();
    return;
  }
  splitRecurringLoading = true;
  try {
    const { data: result, error } = await supabase.rpc(RPCS.mySplitRecurring);
    if (error) throw error;
    splitRecurring = Array.isArray(result?.templates) ? result.templates : [];
    splitSettings.recurring = result?.enabled !== false;
    splitRecurringLoaded = true;
    renderSplitRecurring();
    if (Number(result?.added) > 0) {
      const status = byId("splitRecurringStatus");
      if (status) status.textContent = srFill(SR.addedLine, { count: result.added });
    }
  } catch (error) {
    console.warn("Split recurring could not load.", error);
    splitRecurringLoaded = true;
    renderSplitRecurring(true);
  } finally {
    splitRecurringLoading = false;
    void loadShared();
  }
}

function renderRecurringFormOptions() {
  const paidBy = byId("recurringPaidBy");
  const splitWith = byId("recurringSplitWith");
  if (!paidBy || !splitWith) return;
  const friends = linkedFriends();
  const paidByValue = paidBy.value;
  paidBy.innerHTML = `<option value="me">${SG.you}</option>` + friends.map(
    (friend) => `<option value="${friend.id}">@${escapeHtml(friend.username)}</option>`).join("");
  paidBy.value = [...paidBy.options].some((o) => o.value === paidByValue)
    ? paidByValue : "me";
  const checked = new Set([...splitWith.querySelectorAll("input:checked")]
    .map((input) => input.value));
  splitWith.innerHTML = friends.length
    ? friends.map((friend) => `<label class="split-chip split-chip-check"><input type="checkbox" value="${friend.id}" ${checked.has(friend.id) ? "checked" : ""}> ${avatarHtml(friend, true)} @${escapeHtml(friend.username)}</label>`).join("")
    : `<p class="split-empty">${SR.needFriend}</p>`;
}

function renderSplitRecurring(unavailable = false) {
  const card = byId("splitRecurringCard");
  if (!card) return;
  byId("splitRecurringTitle").textContent = SR.title;
  byId("splitRecurringIntro").textContent = SR.intro;
  byId("splitRecurringCreateTitle").textContent = SR.createTitle;
  byId("splitRecurringTitleLabel").textContent = SR.titleField;
  byId("recurringTitle").placeholder = SR.titlePlaceholder;
  byId("splitRecurringAmountLabel").textContent = SR.amountPlaceholder;
  byId("recurringAmount").placeholder = SR.amountPlaceholder;
  byId("splitRecurringCadenceLabel").textContent = SR.cadence;
  byId("splitRecurringDueLabel").textContent = SR.firstDue;
  byId("splitRecurringPaidByLabel").textContent = SR.paidBy;
  byId("splitRecurringSplitWithLabel").textContent = SR.splitWith;
  byId("splitRecurringCreateBtn").textContent = SR.create;
  const cadence = byId("recurringCadence");
  if (!cadence.options.length) {
    cadence.innerHTML = SPLIT_RECURRING.cadences.map(
      (item) => `<option value="${item.id}">${item.label}</option>`).join("");
  }
  const category = byId("recurringCategory");
  if (!category.options.length) {
    category.innerHTML = SPLIT_RECURRING.categories.map(
      (item) => `<option>${escapeHtml(item)}</option>`).join("");
  }
  const due = byId("recurringFirstDue");
  if (!due.value) due.value = istToday();
  const form = byId("splitRecurringForm");
  const list = byId("splitRecurringList");
  if (!splitSettings.enabled) { card.hidden = true; return; }
  card.hidden = false;
  renderRecurringFormOptions();
  if (!userId) {
    form.hidden = true;
    list.innerHTML = `<p class="split-empty">${SR.signedOut}</p>`;
    return;
  }
  if (!splitSettings.recurring) {
    form.hidden = true;
    list.innerHTML = `<p class="split-empty">${SR.off}</p>` +
      splitRecurring.map((tpl) => recurringHtml(tpl, true)).join("");
    return;
  }
  form.hidden = false;
  if (unavailable && !splitRecurring.length) {
    list.innerHTML = `<p class="split-empty">${SR.unavailable}</p>`;
    return;
  }
  list.innerHTML = splitRecurring.length
    ? splitRecurring.map((tpl) => recurringHtml(tpl, false)).join("")
    : `<p class="split-empty">${splitRecurringLoaded ? SR.empty : SR.unavailable}</p>`;
}

function recurringHtml(tpl, readOnly) {
  const people = Array.isArray(tpl.people) ? tpl.people : [];
  const usernameOf = (id) => people.find((person) => person.id === id)?.username
    || (id === userId ? ownProfile?.username : null) || "member";
  const others = people.filter((person) => person.id !== userId)
    .map((person) => `@${escapeHtml(person.username || "member")}`).join(", ");
  const isOwner = tpl.owner === userId;
  return `<div class="split-expense-row">
    <div>
      <strong>${escapeHtml(tpl.title)}</strong>
      <small>${tpl.cadence === "weekly" ? SR.everyWeek : SR.everyMonth} · ${
        tpl.paused ? SR.pausedLine
          : srFill(SR.nextDue, { date: srDate(tpl.nextDue) })} · ${
        srFill(SR.paidByLine, { username: escapeHtml(usernameOf(tpl.paidBy)) })}${
        others ? ` · ${srFill(SR.withLine, { usernames: others })}` : ""}${
        isOwner ? "" : ` · ${srFill(SR.ownerLine, { username: escapeHtml(usernameOf(tpl.owner)) })}`}</small>
    </div>
    <span>${money(tpl.amount)}</span>
    ${isOwner && !readOnly ? `<span class="split-group-actions">
      <button type="button" class="split-group-action" data-sr-pause="${tpl.id}:${tpl.paused ? "0" : "1"}">${tpl.paused ? SR.resume : SR.pause}</button>
      <button type="button" class="split-group-action is-danger" data-sr-delete="${tpl.id}">${SR.deleteLabel}</button>
    </span>` : ""}
  </div>`;
}

byId("splitRecurringForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = byId("splitRecurringStatus");
  const button = byId("splitRecurringCreateBtn");
  const title = byId("recurringTitle").value.trim();
  const amount = Number(byId("recurringAmount").value);
  const firstDue = byId("recurringFirstDue").value;
  const paidByValue = byId("recurringPaidBy").value;
  const paidBy = paidByValue === "me" ? userId : paidByValue;
  const chosen = [...document.querySelectorAll("#recurringSplitWith input:checked")]
    .map((input) => input.value);
  if (!title || !Number.isFinite(amount) || amount <= 0 || !firstDue
      || !chosen.length || !supabase || !userId) {
    status.textContent = chosen.length ? SR.createFailed : SR.needFriend;
    return;
  }
  const participantIds = [...new Set([userId, paidBy, ...chosen])];
  button.disabled = true;
  button.textContent = SR.creating;
  const { error } = await supabase.rpc(RPCS.createSplitRecurring, {
    p_title: title,
    p_amount: Math.round(amount * 100) / 100,
    p_category: byId("recurringCategory").value,
    p_cadence: byId("recurringCadence").value,
    p_first_due: firstDue,
    p_paid_by: paidBy,
    p_participant_ids: participantIds,
  });
  button.disabled = false;
  button.textContent = SR.create;
  status.textContent = error ? SR.createFailed : SR.created;
  if (!error) {
    event.target.reset();
    byId("recurringFirstDue").value = istToday();
    await loadSplitRecurring();
  }
});

document.addEventListener("click", async (event) => {
  const pause = event.target.closest("[data-sr-pause]")?.dataset.srPause;
  const deleteId = event.target.closest("[data-sr-delete]")?.dataset.srDelete;
  if (!pause && !deleteId) return;
  if (!supabase || !userId) return;
  const status = byId("splitRecurringStatus");
  if (pause) {
    const [templateId, flag] = pause.split(":");
    const { error } = await supabase.rpc(RPCS.setSplitRecurringPaused, {
      p_template: templateId, p_paused: flag === "1" });
    status.textContent = error ? SR.pauseFailed
      : flag === "1" ? SR.paused : SR.resumed;
    if (!error) await loadSplitRecurring();
  } else if (deleteId) {
    if (!window.confirm(SR.deleteConfirm)) return;
    const { error } = await supabase.rpc(RPCS.deleteSplitRecurring,
      { p_template: deleteId });
    status.textContent = error ? SR.deleteFailed : SR.deleted;
    if (!error) await loadSplitRecurring();
  }
});


generateRecurring();
render();
renderSplitGroups();
renderSplitRecurring();
void initSync().then(() => subscribeShared());
