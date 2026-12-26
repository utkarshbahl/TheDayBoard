// Split & Spend: expense tracking + bill splitting with manual settlement.
//
// Local-first: solo and name-only expenses work offline from
// localStorage and sync per-user via split_expenses
// (supabase-migration-split-spend.sql). Expenses split with linked
// @username friends are stored once in split_shared_expenses
// (supabase-migration-split-shared.sql) so every participant sees
// them on their own account, with shared settlements to match.
// Until those migrations are run, everything falls back to local.
import { getInitials, isSafeAvatarUrl, readCachedProfile } from "./profile-utils.js?v=20261226-placementdiarysearchclubfilter728";
import { TABLES, STORAGE_KEYS, RPCS, BUCKETS, CHANNELS, SITE_SETTING_KEYS, TIMEOUTS, SPLIT, SPLIT_SHARE, SPLIT_NUDGE, SPLIT_GROUPS, SPLIT_RECURRING, SPLIT_SEARCH } from "./config.js";
import { fetchAllRows } from "./helpers.js?v=20261226-placementdiarysearchclubfilter728";
import { ensureUsername } from "./username-gate.js?v=20261226-placementdiarysearchclubfilter728";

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
let splitSettings = { enabled: true, shared: true, share: true, nudge: true, groups: true, groupTemplates: true, groupPresets: true, groupCopySummary: true, groupSettleOptimizer: true, groupSettleOptimizerCopy: true, groupActivity: true, groupActivityCopy: true, groupBudgets: true, groupBudgetAlert: true, groupShopping: true, groupShoppingTotals: true, groupSettlementDay: true, groupSettlementHistoryFilter: true, groupExpenseApprovals: true, groupExpenseApprovalStatusFilter: true, groupBudgetChallenge: true, groupBudgetChallengeHistoryFilter: true, recurring: true, recurringForecast: true, recurringForecastCopy: true, search: true, receipts: true, budgets: true, budgetAlert: true, budgetForecast: true, budgetForecastCopy: true, settleHistory: true, exportCsv: true, report: true, reportCopy: true, insights: true, insightsCopy: true, anomaly: true, anomalyCopy: true, goals: true, goalsForecast: true, goalsForecastCopy: true, uneven: true, unevenEqualise: true, duplicate: true, copyBalance: true, iouAging: true, itemised: true, itemisedCopy: true, moneyDiary: true, moneyDiaryCopy: true, moneyDiaryEntriesCopy: true, savingsClub: true, savingsClubCopy: true };
let splitGroups = [];
let splitGroupsLoaded = false;
let currentBalanceRows = [];
// Receipt photos (SPLIT.receipts): private-bucket photos attached
// to an expense; viewable by the owner, shared participants, or
// group members only (server-enforced).
const RECEIPTS = SPLIT.receipts;
// Monthly category budgets (SPLIT.budgets): own-only, plain text.
const BUDGETS = SPLIT.budgets;
// Savings goals (SPLIT.goals): own-only, plain text.
const GOALS = SPLIT.goals ?? {};
// Uneven split (SPLIT.uneven): custom amount per person.
const UNEVEN = SPLIT.uneven ?? {};
// Duplicate expense (SPLIT.duplicate): prefill Add expense form.
const DUPLICATE = SPLIT.duplicate ?? {};
// Copy balance text (SPLIT.copyBalance): clipboard per balance row.
const COPY_BALANCE = SPLIT.copyBalance ?? {};
let splitGoals = [];
let splitBudgets = [];
let splitReceipts = [];
let pendingReceipt = null;
const receiptKindOf = (expense) =>
  expense.groupExpense ? "group" : expense.shared ? "shared" : "local";
const receiptsFor = (kind, expenseId) =>
  splitReceipts.filter((r) => r.kind === kind && String(r.expenseId) === String(expenseId));
function receiptHtml(kind, expenseId, readOnly = false) {
  if (!userId) return "";
  const buttons = receiptsFor(kind, expenseId).map((receipt) =>
    `<button type="button" class="split-receipt-btn" data-receipt-view="${escapeHtml(receipt.id)}">${RECEIPTS.viewLabel}</button>${
      receipt.mine ? `<button type="button" class="split-receipt-btn" data-receipt-remove="${escapeHtml(receipt.id)}">${RECEIPTS.removeLabel}</button>` : ""}`).join("");
  const attach = splitSettings.receipts && !readOnly
    ? `<button type="button" class="split-receipt-btn" data-receipt-attach="${kind}:${escapeHtml(expenseId)}">${RECEIPTS.attachLabel}</button>` : "";
  return buttons || attach
    ? `<span class="split-receipt-actions">${buttons}${attach}</span>` : "";
}
function setReceiptStatus(text) {
  const el = byId("splitReceiptStatus");
  if (el) el.textContent = text;
  const groupEl = byId("splitGroupsStatus");
  if (groupEl && text) groupEl.textContent = text;
}
async function loadReceipts() {
  if (!supabase || !userId) return;
  try {
    const { data: result, error } = await supabase.rpc(RPCS.mySplitReceipts);
    if (error) throw error;
    splitReceipts = Array.isArray(result?.receipts) ? result.receipts : [];
    render();
    renderSplitGroups();
  } catch (error) {
    console.warn("Split receipts could not load.", error);
  }
}
async function removeReceipt(receipt) {
  const { data: result, error } = await supabase.rpc(
    RPCS.deleteSplitReceipt, { p_id: receipt.id });
  if (error) throw error;
  const path = result?.path || receipt.path;
  if (path) await supabase.storage.from(BUCKETS.splitReceipts).remove([path]);
  splitReceipts = splitReceipts.filter((r) => r.id !== receipt.id);
}
// Deleting an expense also removes your own receipts on it.
async function cleanupOwnReceipts(kind, expenseId) {
  for (const receipt of receiptsFor(kind, expenseId).filter((r) => r.mine)) {
    try { await removeReceipt(receipt); } catch { /* expense delete still proceeds */ }
  }
}


// Itemised split builder (SPLIT.itemised): your own manual
// receipt -- people, items, who each item is for -- with
// per-person totals worked out here. Own-only RPCs; signed out
// or feature off shows nothing (no sign-in prompt).
const ITEMISED = SPLIT.itemised ?? {};
const ITEMISED_COPY = ITEMISED.copy ?? {};
let itemisedReceipts = [];
let itemisedLoaded = false;
let itemisedBuilt = false;
let itemisedDraft = { title: "", people: [], items: [] };
const fillItemised = (text, values) => Object.entries(values).reduce(
  (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
// Pure helper (unit-tested by extraction): paise-exact totals,
// each item split equally between its assigned people.
function itemisedTotals(draft) {
  const totals = new Map((draft.people ?? []).map((name) => [name, 0]));
  let grand = 0;
  (draft.items ?? []).forEach((item) => {
    const assigned = (item.assigned ?? []).filter((n) => totals.has(n));
    if (!assigned.length) return;
    const cents = Math.round(Number(item.price || 0) * Number(item.qty || 1) * 100);
    grand += cents;
    const base = Math.floor(cents / assigned.length);
    let rest = cents - base * assigned.length;
    assigned.forEach((name) => {
      totals.set(name, totals.get(name) + base + (rest-- > 0 ? 1 : 0));
    });
  });
  return { totals, grand };
}

// Copy itemised receipt (SPLIT.itemised.copy): plain text built
// on this device from the receipt already on screen; clipboard
// only, count-only recording.
function itemisedCopyText(draft) {
  const { totals, grand } = itemisedTotals(draft);
  const lines = [(draft.title ?? "").trim() || (ITEMISED_COPY.defaultTitle ?? ""),
    ITEMISED_COPY.itemsTitle ?? ""];
  (draft.items ?? []).forEach((it) => lines.push(fillItemised(ITEMISED.itemLine, {
    item: it.item, qty: it.qty, amount: money(it.price * it.qty),
    people: (it.assigned ?? []).join(ITEMISED.peopleJoiner ?? ", ") })));
  lines.push(ITEMISED.totalsTitle ?? "");
  (draft.people ?? []).forEach((name) => lines.push(fillItemised(
    ITEMISED.totalLine, { name, amount: money((totals.get(name) ?? 0) / 100) })));
  lines.push(fillItemised(ITEMISED.grandLine, { amount: money(grand / 100) }));
  return lines.filter((line) => line !== "").join("\n");
}
async function copyItemisedReceipt(draft, status) {
  if (!(draft.people ?? []).length || !(draft.items ?? []).length) {
    status.textContent = ITEMISED_COPY.emptyLabel ?? ""; return;
  }
  try {
    await navigator.clipboard.writeText(itemisedCopyText(draft));
    status.textContent = ITEMISED_COPY.copiedLabel ?? "";
    void supabase.rpc(RPCS.recordSplitItemisedCopy).then(() => {}, () => {});
  } catch { status.textContent = ITEMISED_COPY.failedLabel ?? ""; }
}
function renderItemised() {
  const card = byId("splitItemisedCard");
  const box = byId("splitItemised");
  if (!card || !box) return;
  if (!userId || !itemisedLoaded || !splitSettings.itemised || !splitSettings.enabled) {
    card.hidden = true; return;
  }
  if (!itemisedBuilt) {
    itemisedBuilt = true;
    box.innerHTML = `
      <h2 data-it-title></h2><p class="split-empty" data-it-intro></p>
      <label><span data-it-name-label></span><input data-it-name maxlength="${ITEMISED.nameMaxLength ?? 80}" autocomplete="off"></label>
      <form onsubmit="return false" class="split-inline-form" data-it-person-form>
        <input data-it-person maxlength="${ITEMISED.personMaxLength ?? 40}" autocomplete="off" aria-label="${escapeHtml(ITEMISED.personLabel ?? "")}">
        <button type="submit" data-it-add-person></button>
      </form>
      <div class="split-chip-list" data-it-people></div>
      <form onsubmit="return false" data-it-item-form>
        <div class="split-form-row">
          <label><span data-it-item-label></span><input data-it-item maxlength="${ITEMISED.itemMaxLength ?? 80}" autocomplete="off" required></label>
          <label><span data-it-price-label></span><input data-it-price type="number" min="0.01" step="0.01" inputmode="decimal" required></label>
          <label><span data-it-qty-label></span><input data-it-qty type="number" min="1" max="${ITEMISED.maxQty ?? 99}" step="1" value="1" required></label>
        </div>
        <fieldset class="split-friends-field"><legend data-it-assign-label></legend>
          <div class="split-chip-list" data-it-assign></div></fieldset>
        <button type="submit" class="split-primary-btn" data-it-add-item></button>
      </form>
      <p role="status" data-it-status></p>
      <div data-it-items></div>
      <h3 data-it-totals-title></h3><div data-it-totals></div>
      <p><button type="button" class="split-primary-btn" data-it-save></button> <button type="button" class="split-text-btn" data-it-copy></button></p>
      <div data-it-saved></div>`;
    const q = (s) => box.querySelector(s);
    q("[data-it-title]").textContent = ITEMISED.title ?? "";
    q("[data-it-intro]").textContent = ITEMISED.intro ?? "";
    q("[data-it-name-label]").textContent = ITEMISED.nameLabel ?? "";
    q("[data-it-name]").placeholder = ITEMISED.namePlaceholder ?? "";
    q("[data-it-person]").placeholder = ITEMISED.personPlaceholder ?? "";
    q("[data-it-add-person]").textContent = ITEMISED.addPersonLabel ?? "";
    q("[data-it-item-label]").textContent = ITEMISED.itemLabel ?? "";
    q("[data-it-item]").placeholder = ITEMISED.itemPlaceholder ?? "";
    q("[data-it-price-label]").textContent = ITEMISED.priceLabel ?? "";
    q("[data-it-qty-label]").textContent = ITEMISED.qtyLabel ?? "";
    q("[data-it-assign-label]").textContent = ITEMISED.assignLabel ?? "";
    q("[data-it-add-item]").textContent = ITEMISED.addItemLabel ?? "";
    q("[data-it-totals-title]").textContent = ITEMISED.totalsTitle ?? "";
    q("[data-it-save]").textContent = ITEMISED.saveLabel ?? "";
    q("[data-it-copy]").textContent = ITEMISED_COPY.label ?? "";
    const status = q("[data-it-status]");
    q("[data-it-name]").addEventListener("input", (e) => { itemisedDraft.title = e.target.value; });
    q("[data-it-person-form]").addEventListener("submit", () => {
      const input = q("[data-it-person]");
      const name = input.value.trim();
      if (!name || itemisedDraft.people.includes(name)
          || itemisedDraft.people.length >= (ITEMISED.maxPeople ?? 20)) {
        status.textContent = ITEMISED.personFailedLabel ?? ""; return;
      }
      itemisedDraft.people = [...itemisedDraft.people, name];
      input.value = ""; status.textContent = ""; renderItemised(); input.focus();
    });
    q("[data-it-item-form]").addEventListener("submit", () => {
      const item = q("[data-it-item]").value.trim();
      const price = Number(q("[data-it-price]").value);
      const qty = Number(q("[data-it-qty]").value);
      const assigned = [...box.querySelectorAll("[data-it-assign-input]:checked")]
        .map((input) => input.value);
      if (!item || !(price > 0) || price > (ITEMISED.maxPrice ?? 1000000)
          || !Number.isInteger(qty) || qty < 1 || qty > (ITEMISED.maxQty ?? 99)
          || !assigned.length
          || itemisedDraft.items.length >= (ITEMISED.maxItems ?? 50)) {
        status.textContent = ITEMISED.itemFailedLabel ?? ""; return;
      }
      itemisedDraft.items = [...itemisedDraft.items, { item, price, qty, assigned }];
      q("[data-it-item]").value = ""; q("[data-it-price]").value = "";
      q("[data-it-qty]").value = "1"; status.textContent = ""; renderItemised();
      q("[data-it-item]").focus();
    });
    q("[data-it-save]").addEventListener("click", async () => {
      const button = q("[data-it-save]");
      button.disabled = true; button.textContent = ITEMISED.savingLabel ?? "";
      const { data: res, error } = await supabase.rpc(RPCS.saveSplitItemised, {
        p_title: itemisedDraft.title.trim(), p_people: itemisedDraft.people,
        p_items: itemisedDraft.items });
      button.disabled = false; button.textContent = ITEMISED.saveLabel ?? "";
      if (error || !res?.receipt) { status.textContent = ITEMISED.failedLabel ?? ""; return; }
      itemisedReceipts = [res.receipt,
        ...itemisedReceipts.filter((r) => r.id !== res.receipt.id)];
      status.textContent = ITEMISED.savedLabel ?? ""; renderItemised();
    });
    q("[data-it-copy]").addEventListener("click", () => void copyItemisedReceipt(itemisedDraft, status));
    box.addEventListener("click", async (event) => {
      const removePerson = event.target.closest("[data-it-remove-person]")?.dataset.itRemovePerson;
      const removeItem = event.target.closest("[data-it-remove-item]")?.dataset.itRemoveItem;
      const loadId = event.target.closest("[data-it-load]")?.dataset.itLoad;
      const deleteId = event.target.closest("[data-it-delete]")?.dataset.itDelete;
      const copyId = event.target.closest("[data-it-copy-saved]")?.dataset.itCopySaved;
      if (removePerson) {
        itemisedDraft.people = itemisedDraft.people.filter((n) => n !== removePerson);
        itemisedDraft.items = itemisedDraft.items.map((it) => ({
          ...it, assigned: it.assigned.filter((n) => n !== removePerson) }))
          .filter((it) => it.assigned.length);
        renderItemised(); return;
      }
      if (removeItem !== undefined && removeItem !== null) {
        itemisedDraft.items = itemisedDraft.items.filter((_, i) => i !== Number(removeItem));
        renderItemised(); return;
      }
      const receipt = itemisedReceipts.find((r) => String(r.id) === String(loadId || deleteId || copyId));
      if (!receipt) return;
      if (copyId) { await copyItemisedReceipt(receipt, status); return; }
      if (loadId) {
        itemisedDraft = { title: receipt.title,
          people: [...receipt.people],
          items: receipt.items.map((it) => ({ ...it, assigned: [...it.assigned] })) };
        q("[data-it-name]").value = receipt.title;
        status.textContent = ITEMISED.loadedLabel ?? ""; renderItemised(); return;
      }
      const { error } = await supabase.rpc(RPCS.deleteSplitItemised, { p_id: receipt.id });
      if (error) { status.textContent = ITEMISED.deleteFailedLabel ?? ""; return; }
      itemisedReceipts = itemisedReceipts.filter((r) => r.id !== receipt.id);
      status.textContent = ITEMISED.deletedLabel ?? ""; renderItemised();
    });
  }
  card.hidden = false;
  const q = (s) => box.querySelector(s);
  q("[data-it-copy]").hidden = !splitSettings.itemisedCopy;
  const checked = new Set([...box.querySelectorAll("[data-it-assign-input]:checked")]
    .map((input) => input.value));
  q("[data-it-people]").innerHTML = itemisedDraft.people.length
    ? itemisedDraft.people.map((name) =>
      `<span>${escapeHtml(name)} <button type="button" class="split-text-btn" data-it-remove-person="${escapeHtml(name)}" aria-label="${escapeHtml(fillItemised(ITEMISED.removePersonLabel, { name }))}">${escapeHtml(ITEMISED.removeLabel ?? "")}</button></span>`).join("")
    : `<p class="split-empty">${escapeHtml(ITEMISED.emptyPeople ?? "")}</p>`;
  q("[data-it-assign]").innerHTML = itemisedDraft.people.length
    ? itemisedDraft.people.map((name) =>
      `<label class="split-check"><input type="checkbox" data-it-assign-input value="${escapeHtml(name)}"${checked.size ? (checked.has(name) ? " checked" : "") : " checked"}> ${escapeHtml(name)}</label>`).join("")
    : `<p class="split-empty">${escapeHtml(ITEMISED.emptyPeople ?? "")}</p>`;
  q("[data-it-items]").innerHTML = itemisedDraft.items.length
    ? itemisedDraft.items.map((it, index) =>
      `<p>${escapeHtml(fillItemised(ITEMISED.itemLine, { item: it.item, qty: it.qty,
        amount: money(it.price * it.qty),
        people: it.assigned.join(ITEMISED.peopleJoiner ?? ", ") }))}
        <button type="button" class="split-text-btn" data-it-remove-item="${index}">${escapeHtml(ITEMISED.removeLabel ?? "")}</button></p>`).join("")
    : `<p class="split-empty">${escapeHtml(ITEMISED.emptyItems ?? "")}</p>`;
  const { totals, grand } = itemisedTotals(itemisedDraft);
  q("[data-it-totals]").innerHTML = (itemisedDraft.people.length
    ? itemisedDraft.people.map((name) =>
      `<p>${escapeHtml(fillItemised(ITEMISED.totalLine,
        { name, amount: money((totals.get(name) ?? 0) / 100) }))}</p>`).join("")
    : "") + `<p><strong>${escapeHtml(fillItemised(ITEMISED.grandLine,
        { amount: money(grand / 100) }))}</strong></p>`;
  q("[data-it-saved]").innerHTML = itemisedReceipts.length
    ? itemisedReceipts.map((receipt) => {
        const savedGrand = itemisedTotals(receipt).grand;
        return `<p>${escapeHtml(fillItemised(ITEMISED.savedLine, {
          name: receipt.title, total: money(savedGrand / 100),
          items: receipt.items.length, people: receipt.people.length }))}
          <button type="button" class="split-text-btn" data-it-load="${escapeHtml(receipt.id)}">${escapeHtml(ITEMISED.loadLabel ?? "")}</button>
          ${splitSettings.itemisedCopy ? `<button type="button" class="split-text-btn" data-it-copy-saved="${escapeHtml(receipt.id)}">${escapeHtml(ITEMISED_COPY.savedLabel ?? "")}</button>` : ""}
          <button type="button" class="split-text-btn" data-it-delete="${escapeHtml(receipt.id)}">${escapeHtml(ITEMISED.deleteLabel ?? "")}</button></p>`;
      }).join("")
    : `<p class="split-empty">${escapeHtml(ITEMISED.emptySaved ?? "")}</p>`;
}
async function loadItemised() {
  if (!supabase || !userId) return;
  try {
    const { data: res, error } = await supabase.rpc(RPCS.mySplitItemised);
    if (error || res?.enabled === false) return;
    itemisedReceipts = Array.isArray(res?.receipts) ? res.receipts : [];
    itemisedLoaded = true;
    renderItemised();
  } catch (error) {
    console.warn("Itemised receipts could not load.", error);
  }
}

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
      render();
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
    void loadReceipts();
    void loadItemised();
    void loadBudgets();
    void loadGoals();
    void loadSavingsClubs();
    void loadMoneyDiary();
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
    shares: row.shares && typeof row.shares === "object"
      ? Object.fromEntries(Object.entries(row.shares).map(([id, value]) =>
          [id === userId ? "me" : id, Number(value)])) : null,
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
      .in("key", [SITE_SETTING_KEYS.splitEnabled, SITE_SETTING_KEYS.splitSharedEnabled, SITE_SETTING_KEYS.splitShareEnabled, SITE_SETTING_KEYS.splitNudgeEnabled, SITE_SETTING_KEYS.splitGroupsEnabled, SITE_SETTING_KEYS.splitRecurringEnabled, SITE_SETTING_KEYS.splitRecurringForecastEnabled, SITE_SETTING_KEYS.splitRecurringForecastCopyEnabled, SITE_SETTING_KEYS.splitExpenseSearchEnabled, SITE_SETTING_KEYS.splitReceiptsEnabled, SITE_SETTING_KEYS.splitBudgetsEnabled, SITE_SETTING_KEYS.splitBudgetAlertEnabled, SITE_SETTING_KEYS.splitBudgetForecastEnabled, SITE_SETTING_KEYS.splitBudgetForecastCopyEnabled, SITE_SETTING_KEYS.splitGroupBudgetAlertEnabled, SITE_SETTING_KEYS.splitSettleHistoryEnabled, SITE_SETTING_KEYS.splitExportEnabled, SITE_SETTING_KEYS.splitReportEnabled, SITE_SETTING_KEYS.splitReportCopyEnabled, SITE_SETTING_KEYS.splitInsightsEnabled, SITE_SETTING_KEYS.splitInsightsCopyEnabled, SITE_SETTING_KEYS.splitAnomalyEnabled, SITE_SETTING_KEYS.splitAnomalyCopyEnabled, SITE_SETTING_KEYS.splitGoalsEnabled, SITE_SETTING_KEYS.splitGoalsForecastEnabled, SITE_SETTING_KEYS.splitGoalsForecastCopyEnabled, SITE_SETTING_KEYS.splitSavingsClubEnabled, SITE_SETTING_KEYS.splitSavingsClubCopyEnabled, SITE_SETTING_KEYS.splitUnevenEnabled, SITE_SETTING_KEYS.splitUnevenEqualiseEnabled, SITE_SETTING_KEYS.splitDuplicateEnabled, SITE_SETTING_KEYS.splitCopyBalanceEnabled, SITE_SETTING_KEYS.splitIouAgingEnabled, SITE_SETTING_KEYS.splitItemisedEnabled, SITE_SETTING_KEYS.splitItemisedCopyEnabled, SITE_SETTING_KEYS.splitMoneyDiaryEnabled, SITE_SETTING_KEYS.splitMoneyDiaryCopyEnabled, SITE_SETTING_KEYS.splitMoneyDiaryEntriesCopyEnabled, SITE_SETTING_KEYS.splitGroupPresetTemplatesEnabled, SITE_SETTING_KEYS.splitGroupCopySummaryEnabled, SITE_SETTING_KEYS.splitGroupSettleOptimizerEnabled, SITE_SETTING_KEYS.splitGroupSettleOptimizerCopyEnabled, SITE_SETTING_KEYS.splitGroupActivityEnabled, SITE_SETTING_KEYS.splitGroupActivityCopyEnabled, SITE_SETTING_KEYS.splitGroupSettlementHistoryFilterEnabled, SITE_SETTING_KEYS.splitGroupExpenseApprovalsEnabled, SITE_SETTING_KEYS.splitGroupExpenseApprovalStatusFilterEnabled, SITE_SETTING_KEYS.splitGroupBudgetChallengeHistoryCategoryFilterEnabled, SITE_SETTING_KEYS.splitResetAt]);
    const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
    splitSettings = {
      ...splitSettings,
      enabled: values.split_enabled !== "false",
      shared: values.split_shared_enabled !== "false",
      share: values.split_share_enabled !== "false",
      nudge: values.split_nudge_enabled !== "false",
      groups: values.split_groups_enabled !== "false",
      recurring: values.split_recurring_enabled !== "false",
      recurringForecast: values.split_recurring_forecast_enabled !== "false",
      recurringForecastCopy: values.split_recurring_forecast_copy_enabled !== "false",
      search: values.split_expense_search_enabled !== "false",
      receipts: values.split_receipts_enabled !== "false",
      budgets: values.split_budgets_enabled !== "false",
      budgetAlert: values.split_budget_alert_enabled !== "false",
      budgetForecast: values.split_budget_forecast_enabled !== "false",
      budgetForecastCopy: values.split_budget_forecast_copy_enabled !== "false",
      groupBudgetAlert: values.split_group_budget_alert_enabled !== "false",
      settleHistory: values.split_settle_history_enabled !== "false",
      exportCsv: values.split_export_enabled !== "false",
      report: values.split_report_enabled !== "false",
      reportCopy: values.split_report_copy_enabled !== "false",
      insights: values.split_insights_enabled !== "false",
      insightsCopy: values.split_insights_copy_enabled !== "false",
      anomaly: values.split_anomaly_enabled !== "false",
      anomalyCopy: values.split_anomaly_copy_enabled !== "false",
      goals: values.split_goals_enabled !== "false",
      goalsForecast: values.split_goals_forecast_enabled !== "false",
      goalsForecastCopy: values.split_goals_forecast_copy_enabled !== "false",
      savingsClub: values.split_savings_club_enabled !== "false",
      savingsClubCopy: values.split_savings_club_copy_enabled !== "false",
      uneven: values.split_uneven_enabled !== "false",
      unevenEqualise: values.split_uneven_equalise_enabled !== "false",
      duplicate: values.split_duplicate_enabled !== "false",
      copyBalance: values.split_copy_balance_enabled !== "false",
      iouAging: values.split_iou_aging_enabled !== "false",
      groupPresets: values.split_group_preset_templates_enabled !== "false",
      groupCopySummary: values.split_group_copy_summary_enabled !== "false",
      groupSettleOptimizer: values.split_group_settle_optimizer_enabled !== "false",
      groupSettleOptimizerCopy: values.split_group_settle_optimizer_copy_enabled !== "false",
      groupActivity: values.split_group_activity_enabled !== "false",
      groupActivityCopy: values.split_group_activity_copy_enabled !== "false",
      groupSettlementHistoryFilter: values.split_group_settlement_history_filter_enabled !== "false",
      groupExpenseApprovals: values.split_group_expense_approvals_enabled !== "false",
      groupExpenseApprovalStatusFilter: values.split_group_expense_approval_status_filter_enabled !== "false",
      groupBudgetChallengeHistoryFilter: values.split_group_budget_challenge_history_category_filter_enabled !== "false",
      itemised: values.split_itemised_enabled !== "false",
      itemisedCopy: values.split_itemised_copy_enabled !== "false",
      moneyDiary: values.split_money_diary_enabled !== "false",
      moneyDiaryCopy: values.split_money_diary_copy_enabled !== "false",
      moneyDiaryEntriesCopy: values.split_money_diary_entries_copy_enabled !== "false",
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
    renderItemised();
    renderMoneyDiary();
    renderSavingsClubs();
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
          shares: expense.shares ? sharedShares(expense.shares) : null,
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
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupExpenseComments }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupShoppingItems }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupSettlementDays }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupSettlementLines }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupExpenseProposals }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupBudgetChallenges }, () => void loadSplitGroups())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.splitGroupBudgetChallengeMembers }, () => void loadSplitGroups())
      .subscribe();
  } catch (error) {
    console.warn("Shared Split & Spend live updates unavailable.", error);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void loadSplitRecurring();
      void loadSplitGroups();
      void loadReceipts();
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
    shares: expense.shares && typeof expense.shares === "object"
      ? Object.fromEntries(Object.entries(expense.shares).map(([id, value]) =>
          [id === userId ? "me" : id, Number(value)])) : null,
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
// splitWith, unless it carries custom uneven shares (SPLIT.uneven)
// keyed by participant id. Balances net per friend against "me".
const shareOf = (expense, id) => {
  const participants = [expense.paidBy, ...expense.splitWith];
  if (expense.shares && Object.hasOwn(expense.shares, id)) {
    return Number(expense.shares[id]) || 0;
  }
  return participants.length ? expense.amount / participants.length : 0;
};
// Local share keys -> shared-table keys (me -> my id, name-only
// friends -> name:<name>, linked friends keep their id).
function sharedShares(shares) {
  return Object.fromEntries(Object.entries(shares).map(([id, value]) => {
    if (id === "me") return [userId, value];
    const friend = data.friends.find((entry) => entry.id === id);
    return [friend && !friend.username ? `name:${friend.name}` : id, value];
  }));
}
function computeBalances() {
  const balances = new Map(data.friends.map((friend) => [friend.id, 0]));
  allExpenses().forEach((expense) => {
    if (expense.paidBy === "me") {
      expense.splitWith.forEach((id) =>
        balances.set(id, (balances.get(id) || 0) + shareOf(expense, id)));
    } else if (expense.splitWith.includes("me")) {
      balances.set(expense.paidBy,
        (balances.get(expense.paidBy) || 0) - shareOf(expense, "me"));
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
  return participants.includes("me") ? shareOf(expense, "me") : 0;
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

// --- Monthly budgets ---------------------------------------------------
// Pure line builder (unit-tested by extraction): spent vs budget in
// plain text, left or over, or no budget set yet.
function buildBudgetLine(category, spent, budget) {
  const fill = (template) => template
    .replace("{category}", category).replace("{spent}", money(spent))
    .replace("{budget}", money(budget || 0))
    .replace("{left}", money(Math.max((budget || 0) - spent, 0)))
    .replace("{over}", money(Math.max(spent - (budget || 0), 0)));
  if (!budget) return fill(BUDGETS.noBudgetLine);
  return fill(spent > budget ? BUDGETS.overLine : BUDGETS.spentLine);
}
// Budget alert line (SPLIT.budgets.alert): one plain-text line
// naming own categories over budget or near it; count-only view
// recorded once per visit. Pure builder (unit-tested by extraction).
const BUDGET_ALERT = BUDGETS.alert ?? {};
let budgetAlertRecorded = false;
function buildBudgetAlertLine(categories, spentOf, budgetOf) {
  const items = [];
  for (const category of categories) {
    const budget = budgetOf(category), spent = spentOf(category);
    if (!budget) continue;
    if (spent > budget) items.push(BUDGET_ALERT.overItem
      .replace("{category}", category).replace("{over}", money(spent - budget)));
    else if (spent * 100 >= budget * (BUDGET_ALERT.thresholdPercent ?? 80))
      items.push(BUDGET_ALERT.nearItem
        .replace("{category}", category).replace("{left}", money(budget - spent)));
  }
  return items.length
    ? BUDGET_ALERT.line.replace("{items}", items.join(BUDGET_ALERT.joiner ?? " \u00b7 "))
    : "";
}
// Budget forecast (BUDGETS.forecast): month-end projection at
// this month's pace. Pure builder (unit-tested by extraction):
// projected = spent / dayOfMonth * daysInMonth; safe per day
// spreads what is left of the budget over the full days left
// after today (none on the last day).
const BUDGET_FORECAST = BUDGETS.forecast ?? {};
const BUDGET_FORECAST_COPY = BUDGET_FORECAST.copy ?? {};
let budgetForecastRecorded = false;
let budgetForecastCopyLines = [];
function buildBudgetForecast(categories, spentOf, budgetOf, now) {
  const day = now.getDate();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysInMonth - day;
  const fill = (template, values) => Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, value), template);
  const verdict = (projected, budget) => fill(
    projected > budget ? BUDGET_FORECAST.overVerdict : BUDGET_FORECAST.underVerdict,
    { amount: money(Math.abs(budget - projected)) });
  const rows = categories
    .map((category) => ({ category, spent: spentOf(category) || 0,
      budget: budgetOf(category) || 0 }))
    .filter((row) => row.budget > 0)
    .map((row) => ({ ...row,
      projected: row.spent / day * daysInMonth }));
  if (!rows.length) return { lines: [], summary: "" };
  const total = rows.reduce((sum, row) => ({
    spent: sum.spent + row.spent, budget: sum.budget + row.budget,
    projected: sum.projected + row.projected,
  }), { spent: 0, budget: 0, projected: 0 });
  const lines = rows.map((row) => {
    const left = row.budget - row.spent;
    const safeSuffix = daysLeft > 0 && left > 0
      ? fill(BUDGET_FORECAST.safeSuffix, { perDay: money(left / daysLeft) })
      : (BUDGET_FORECAST.noSafeSuffix ?? "");
    return fill(BUDGET_FORECAST.categoryLine, {
      category: row.category, projected: money(row.projected),
      budget: money(row.budget),
      verdict: verdict(row.projected, row.budget), safeSuffix });
  });
  const summary = fill(BUDGET_FORECAST.summaryLine, {
    spent: money(total.spent), budget: money(total.budget),
    projected: money(total.projected),
    verdict: verdict(total.projected, total.budget) });
  return { lines, summary };
}
function renderBudgetForecast(byCategory, budgetOf) {
  const box = byId("splitBudgetForecast");
  if (!box) return;
  const show = splitSettings.budgetForecast && Boolean(userId);
  box.hidden = !show;
  if (!show) { box.innerHTML = ""; return; }
  const { lines, summary } = buildBudgetForecast(
    BUDGETS.categories, (category) => byCategory.get(category) || 0,
    budgetOf, new Date());
  const body = lines.length
    ? [summary, ...lines]
    : [BUDGET_FORECAST.emptyLine ?? ""];
  budgetForecastCopyLines = lines.length ? body : [];
  const copyButton = lines.length && splitSettings.budgetForecastCopy
    ? `<button type="button" id="splitBudgetForecastCopy">${escapeHtml(BUDGET_FORECAST_COPY.label ?? "")}</button>`
    : "";
  box.innerHTML = `<p class="split-budget-line"><strong>${escapeHtml(BUDGET_FORECAST.title ?? "")}</strong></p>`
    + `<p class="split-empty">${escapeHtml(BUDGET_FORECAST.hint ?? "")}</p>`
    + body.map((text) =>
      `<p class="split-budget-line">${escapeHtml(text)}</p>`).join("")
    + copyButton;
  const copyEl = byId("splitBudgetForecastCopy");
  if (copyEl) copyEl.addEventListener("click", async () => {
    if (!budgetForecastCopyLines.length
        || !splitSettings.budgetForecastCopy) return;
    try {
      await navigator.clipboard.writeText(
        [BUDGET_FORECAST_COPY.heading ?? "",
          ...budgetForecastCopyLines].filter(Boolean).join("\n"));
      copyEl.textContent = BUDGET_FORECAST_COPY.copiedLabel ?? "";
      if (supabase && userId) {
        void Promise.resolve(supabase.rpc(
          RPCS.recordSplitBudgetForecastCopy)).catch(() => {});
      }
    } catch {
      copyEl.textContent = BUDGET_FORECAST_COPY.failedLabel ?? "";
    }
    setTimeout(() => {
      copyEl.textContent = BUDGET_FORECAST_COPY.label ?? "";
    }, BUDGET_FORECAST_COPY.feedbackMs ?? 2500);
  });
  if (lines.length && !budgetForecastRecorded && supabase) {
    budgetForecastRecorded = true;
    supabase.rpc(RPCS.recordSplitBudgetForecastView).then(() => {}, () => {});
  }
}
async function loadBudgets() {
  if (!supabase || !userId) return;
  try {
    const { data: result, error } = await supabase.rpc(RPCS.mySplitBudgets);
    if (error) throw error;
    splitBudgets = Array.isArray(result?.budgets) ? result.budgets : [];
    render();
  } catch (error) {
    console.warn("Split budgets could not load.", error);
  }
}
function renderBudgets(byCategory) {
  const card = byId("splitBudgetsCard");
  if (!card) return;
  card.hidden = !(splitSettings.enabled && splitSettings.budgets);
  if (card.hidden) return;
  byId("splitBudgetsTitle").textContent = BUDGETS.title;
  byId("splitBudgetsIntro").textContent = userId ? BUDGETS.intro : BUDGETS.signedOut;
  const list = byId("splitBudgetsList");
  const alert = byId("splitBudgetAlert");
  if (!userId) { list.innerHTML = ""; if (alert) alert.hidden = true; const fc = byId("splitBudgetForecast"); if (fc) fc.hidden = true; return; }
  // Keep amounts being typed across re-renders.
  const typed = new Map([...list.querySelectorAll("[data-budget-input]")]
    .filter((input) => input.dataset.dirty)
    .map((input) => [input.dataset.budgetInput, input.value]));
  const budgetOf = (category) =>
    Number(splitBudgets.find((b) => b.category === category)?.amount) || 0;
  if (alert) {
    const alertLine = splitSettings.budgetAlert
      ? buildBudgetAlertLine(BUDGETS.categories,
          (category) => byCategory.get(category) || 0, budgetOf)
      : "";
    alert.textContent = alertLine;
    alert.hidden = !alertLine;
    if (alertLine && !budgetAlertRecorded && supabase) {
      budgetAlertRecorded = true;
      supabase.rpc(RPCS.recordSplitBudgetAlertView).then(() => {}, () => {});
    }
  }
  renderBudgetForecast(byCategory, budgetOf);
  list.innerHTML = BUDGETS.categories.map((category) => {
    const budget = budgetOf(category);
    const value = typed.has(category) ? typed.get(category)
      : budget ? String(budget) : "";
    return `<div class="split-budget-row">
      <p class="split-budget-line">${escapeHtml(buildBudgetLine(category, byCategory.get(category) || 0, budget))}</p>
      <span class="split-budget-controls">
        <input type="number" min="1" step="0.01" inputmode="decimal"
          data-budget-input="${escapeHtml(category)}" value="${escapeHtml(value)}"
          placeholder="${escapeHtml(BUDGETS.amountPlaceholder)}"
          aria-label="${escapeHtml(BUDGETS.amountLabel.replace("{category}", category))}">
        <button type="button" class="split-budget-btn" data-budget-set="${escapeHtml(category)}">${BUDGETS.setLabel}</button>
        ${budget ? `<button type="button" class="split-budget-btn" data-budget-remove="${escapeHtml(category)}">${BUDGETS.removeLabel}</button>` : ""}
      </span>
    </div>`;
  }).join("");
}
document.addEventListener("input", (event) => {
  if (event.target.matches?.("[data-budget-input]")) event.target.dataset.dirty = "1";
});
document.addEventListener("click", async (event) => {
  const setCategory = event.target.closest("[data-budget-set]")?.dataset.budgetSet;
  const removeCategory = event.target.closest("[data-budget-remove]")?.dataset.budgetRemove;
  if (!setCategory && !removeCategory) return;
  const status = byId("splitBudgetsStatus");
  if (!supabase || !userId) { if (status) status.textContent = BUDGETS.signedOut; return; }
  try {
    if (setCategory) {
      const input = document.querySelector(`[data-budget-input="${setCategory}"]`);
      const amount = Number(input?.value);
      if (!Number.isFinite(amount) || amount <= 0 || amount > BUDGETS.maxAmount) {
        if (status) status.textContent = BUDGETS.invalid;
        return;
      }
      const { error } = await supabase.rpc(RPCS.setSplitBudget,
        { p_category: setCategory, p_amount: Math.round(amount * 100) / 100 });
      if (error) throw error;
      if (status) status.textContent = BUDGETS.saved;
    } else {
      const { error } = await supabase.rpc(RPCS.deleteSplitBudget,
        { p_category: removeCategory });
      if (error) throw error;
      if (status) status.textContent = BUDGETS.removed;
    }
    await loadBudgets();
  } catch (error) {
    console.warn("Split budget could not save.", error);
    if (status) status.textContent = BUDGETS.failed;
  }
});


// --- Personal money diary ----------------------------------------------
// Your own private diary of personal spends beyond groups
// (SPLIT.moneyDiary): amount, category, optional note and date,
// monthly category summary, diary total vs your monthly budget.
// Separate from split expenses and balances; own-only RPCs.
const MONEY_DIARY = SPLIT.moneyDiary ?? {};
const MONEY_DIARY_COPY = MONEY_DIARY.copy ?? {};
const MONEY_DIARY_ENTRIES_COPY = MONEY_DIARY.entriesCopy ?? {};
let diarySummary = null;
let diaryEntries = [];
let diaryTotal = 0;
let diaryMonth = null;
let diaryCopyEnabled = true;
let diaryLoaded = false;
let diaryFailed = false;
let diaryEditingId = null;
let diaryDraft = null;
let diaryStatus = "";
let diaryViewRecorded = false;
const diaryToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const diaryMonthOf = (dateText) => `${String(dateText).slice(0, 7)}-01`;
function shiftDiaryMonth(monthText, delta) {
  const [year, month] = String(monthText).split("-").map(Number);
  const shifted = new Date(year, month - 1 + delta, 1);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, "0")}-01`;
}
function diaryMonthName(monthText) {
  const [year, month] = String(monthText).split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleString("en-IN",
    { month: "long", year: "numeric" });
}
// Pure line builders (unit-tested by extraction): the monthly
// summary plus one line per category with diary spends or a
// budget, diary total against that budget where one is set.
function buildMoneyDiaryLines(summary, monthName) {
  if (!summary) return [];
  const lines = [fillItemised(MONEY_DIARY.summaryLine, {
    month: monthName, total: money(Number(summary.monthTotal) || 0),
    count: summary.monthEntries ?? 0, days: summary.monthDays ?? 0 })];
  for (const row of summary.categories ?? []) {
    const total = Number(row.total) || 0;
    const budget = Number(row.budget) || 0;
    if (!total && !budget) continue;
    const template = !budget ? MONEY_DIARY.categoryLine
      : total > budget ? MONEY_DIARY.categoryOverLine
      : MONEY_DIARY.categoryBudgetLine;
    lines.push(fillItemised(template, {
      category: row.category, total: money(total),
      budget: money(budget), count: row.count ?? 0,
      left: money(Math.max(budget - total, 0)),
      over: money(Math.max(total - budget, 0)) }));
  }
  return lines;
}
function buildMoneyDiaryCopyText(summary, monthName) {
  return [fillItemised(MONEY_DIARY_COPY.heading, { month: monthName }),
    ...buildMoneyDiaryLines(summary, monthName)].filter(Boolean).join("\n");
}
// Pure builder (unit-tested by extraction): every own diary
// entry for the month on screen, oldest first, plus the
// month total. Clipboard only; nothing is sent anywhere.
function buildMoneyDiaryEntriesCopyText(entries, monthName) {
  const rows = (entries ?? []).slice().sort((a, b) =>
    String(a.date).localeCompare(String(b.date)));
  const total = rows.reduce(
    (sum, entry) => sum + (Number(entry.amount) || 0), 0);
  return [fillItemised(MONEY_DIARY_ENTRIES_COPY.heading,
      { month: monthName }),
    ...rows.map((entry) => fillItemised(MONEY_DIARY.entryLine, {
      date: String(entry.date).slice(0, 10),
      category: entry.category,
      amount: money(Number(entry.amount) || 0),
      noteSuffix: entry.note
        ? fillItemised(MONEY_DIARY.entryNoteSuffix,
            { note: entry.note })
        : "" })),
    fillItemised(MONEY_DIARY_ENTRIES_COPY.totalLine, {
      count: rows.length, total: money(total) })]
    .filter(Boolean).join("\n");
}
async function loadMoneyDiary({ append = false } = {}) {
  if (!supabase || !userId) { renderMoneyDiary(); return; }
  if (!diaryMonth) diaryMonth = diaryMonthOf(diaryToday());
  try {
    const { data: result, error } = await supabase.rpc(
      RPCS.mySplitMoneyDiary, {
        p_month: diaryMonth,
        p_limit: MONEY_DIARY.pageSize ?? 10,
        p_offset: append ? diaryEntries.length : 0,
        p_count_view: !diaryViewRecorded });
    if (error) throw error;
    diaryViewRecorded = true;
    diaryLoaded = true;
    diaryFailed = false;
    if (result?.enabled === false) {
      splitSettings.moneyDiary = false;
      renderMoneyDiary();
      return;
    }
    diaryCopyEnabled = result?.copyEnabled !== false;
    diaryMonth = String(result?.month ?? diaryMonth).slice(0, 10);
    diarySummary = result?.summary ?? null;
    diaryTotal = Number(result?.total) || 0;
    const page = Array.isArray(result?.entries) ? result.entries : [];
    diaryEntries = append ? [...diaryEntries, ...page] : page;
  } catch (error) {
    console.warn("Money diary could not load.", error);
    diaryFailed = true;
  }
  renderMoneyDiary();
}
function renderMoneyDiary() {
  const card = byId("splitMoneyDiaryCard");
  const box = byId("splitMoneyDiary");
  if (!card || !box) return;
  const show = splitSettings.enabled && splitSettings.moneyDiary;
  card.hidden = !show;
  if (!show) { box.innerHTML = ""; return; }
  const head = `<h2>${escapeHtml(MONEY_DIARY.title ?? "")}</h2>`
    + `<p class="split-empty">${escapeHtml(userId
        ? MONEY_DIARY.intro ?? "" : MONEY_DIARY.signedOut ?? "")}</p>`;
  if (!userId) { box.innerHTML = head; return; }
  if (!diaryLoaded && !diaryFailed) {
    box.innerHTML = head
      + `<p class="split-empty">${escapeHtml(MONEY_DIARY.loadingText ?? "")}</p>`;
    return;
  }
  if (diaryFailed) {
    box.innerHTML = head
      + `<p class="split-empty">${escapeHtml(MONEY_DIARY.unavailableText ?? "")}</p>`;
    return;
  }
  const monthName = diaryMonthName(diaryMonth);
  const draft = diaryDraft ?? {};
  const lines = buildMoneyDiaryLines(diarySummary, monthName);
  const canCopy = splitSettings.moneyDiaryCopy && diaryCopyEnabled
    && (diarySummary?.monthEntries ?? 0) > 0;
  const canCopyEntries = splitSettings.moneyDiaryEntriesCopy
    && (diarySummary?.monthEntries ?? 0) > 0;
  const atCurrentMonth = diaryMonth >= diaryMonthOf(diaryToday());
  box.innerHTML = head
    + `<p class="split-budget-line"><strong>${escapeHtml(MONEY_DIARY.monthLabel ?? "")} · ${escapeHtml(monthName)}</strong>
       <button type="button" class="split-budget-btn" data-diary-month="-1">${escapeHtml(MONEY_DIARY.prevMonthLabel ?? "")}</button>
       ${atCurrentMonth ? "" : `<button type="button" class="split-budget-btn" data-diary-month="1">${escapeHtml(MONEY_DIARY.nextMonthLabel ?? "")}</button>`}</p>`
    + lines.map((text) =>
        `<p class="split-budget-line">${escapeHtml(text)}</p>`).join("")
    + `<p class="split-empty">${escapeHtml(fillItemised(
        MONEY_DIARY.totalLine,
        { total: diarySummary?.totalEntries ?? 0 }))}</p>`
    + (canCopy
        ? `<p class="split-report-copy"><button type="button" data-diary-copy>${escapeHtml(MONEY_DIARY_COPY.label ?? "")}</button></p>`
        : "")
    + (canCopyEntries
        ? `<p class="split-report-copy"><button type="button" data-diary-entries-copy>${escapeHtml(MONEY_DIARY_ENTRIES_COPY.label ?? "")}</button></p>`
        : "")
    + `<form onsubmit="return false" data-diary-form>
        <div class="split-form-row">
          <label>${escapeHtml(MONEY_DIARY.amountLabel ?? "")}<input data-diary-amount type="number" min="0.01" step="0.01" inputmode="decimal" required value="${escapeHtml(draft.amount ?? "")}" placeholder="${escapeHtml(MONEY_DIARY.amountPlaceholder ?? "")}"></label>
          <label>${escapeHtml(MONEY_DIARY.categoryLabel ?? "")}<select data-diary-category>${BUDGETS.categories.map((category) =>
            `<option${category === draft.category ? " selected" : ""}>${escapeHtml(category)}</option>`).join("")}</select></label>
          <label>${escapeHtml(MONEY_DIARY.dateLabel ?? "")}<input data-diary-date type="date" required value="${escapeHtml(draft.date ?? diaryToday())}"></label>
        </div>
        <label>${escapeHtml(MONEY_DIARY.noteLabel ?? "")}<input data-diary-note maxlength="${MONEY_DIARY.noteMaxLength ?? 200}" value="${escapeHtml(draft.note ?? "")}" placeholder="${escapeHtml(MONEY_DIARY.notePlaceholder ?? "")}"></label>
        <button type="submit" class="split-primary-btn" data-diary-save>${escapeHtml(diaryEditingId ? MONEY_DIARY.saveLabel ?? "" : MONEY_DIARY.addLabel ?? "")}</button>
        ${diaryEditingId ? `<button type="button" class="split-text-btn" data-diary-cancel>${escapeHtml(MONEY_DIARY.cancelLabel ?? "")}</button>` : ""}
      </form>`
    + `<p role="status">${escapeHtml(diaryStatus)}</p>`
    + (diaryEntries.length
        ? diaryEntries.map((entry) => `<p class="split-budget-line">${escapeHtml(fillItemised(MONEY_DIARY.entryLine, {
            date: String(entry.date).slice(0, 10),
            category: entry.category,
            amount: money(Number(entry.amount) || 0),
            noteSuffix: entry.note
              ? fillItemised(MONEY_DIARY.entryNoteSuffix, { note: entry.note })
              : "" }))}
            <button type="button" class="split-budget-btn" data-diary-edit="${escapeHtml(entry.id)}">${escapeHtml(MONEY_DIARY.editLabel ?? "")}</button>
            <button type="button" class="split-budget-btn" data-diary-delete="${escapeHtml(entry.id)}">${escapeHtml(MONEY_DIARY.deleteLabel ?? "")}</button></p>`).join("")
        : `<p class="split-empty">${escapeHtml(MONEY_DIARY.emptyText ?? "")}</p>`)
    + (diaryEntries.length < diaryTotal
        ? `<p class="split-empty">${escapeHtml(fillItemised(MONEY_DIARY.shownLine, { shown: diaryEntries.length, total: diaryTotal }))}
           <button type="button" class="split-budget-btn" data-diary-more>${escapeHtml(MONEY_DIARY.loadMoreLabel ?? "")}</button></p>`
        : "");
  box.querySelector("[data-diary-form]")?.addEventListener("submit", async () => {
    const amount = Number(box.querySelector("[data-diary-amount]")?.value);
    diaryDraft = {
      amount: box.querySelector("[data-diary-amount]")?.value ?? "",
      category: box.querySelector("[data-diary-category]")?.value ?? "",
      date: box.querySelector("[data-diary-date]")?.value ?? "",
      note: box.querySelector("[data-diary-note]")?.value ?? "",
    };
    if (!Number.isFinite(amount) || amount <= 0
        || amount > BUDGETS.maxAmount || !diaryDraft.date) {
      diaryStatus = MONEY_DIARY.failedLabel ?? "";
      renderMoneyDiary();
      return;
    }
    const saveBtn = box.querySelector("[data-diary-save]");
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = MONEY_DIARY.savingLabel ?? ""; }
    try {
      const { data: result, error } = await supabase.rpc(
        RPCS.saveSplitMoneyDiaryEntry, {
          p_id: diaryEditingId, p_date: diaryDraft.date,
          p_amount: Math.round(amount * 100) / 100,
          p_category: diaryDraft.category,
          p_note: diaryDraft.note.trim() || null });
      if (error || result?.ok === false) throw error ?? new Error("save failed");
      diaryMonth = diaryMonthOf(diaryDraft.date);
      diaryEditingId = null;
      diaryDraft = null;
      diaryStatus = MONEY_DIARY.savedLabel ?? "";
      await loadMoneyDiary();
    } catch (error) {
      console.warn("Money diary spend could not save.", error);
      diaryStatus = MONEY_DIARY.failedLabel ?? "";
      renderMoneyDiary();
    }
  });
  box.querySelector("[data-diary-cancel]")?.addEventListener("click", () => {
    diaryEditingId = null;
    diaryDraft = null;
    diaryStatus = "";
    renderMoneyDiary();
  });
  box.querySelectorAll("[data-diary-month]").forEach((btn) =>
    btn.addEventListener("click", () => {
      diaryMonth = shiftDiaryMonth(diaryMonth, Number(btn.dataset.diaryMonth));
      diaryEntries = [];
      void loadMoneyDiary();
    }));
  box.querySelector("[data-diary-more]")?.addEventListener("click",
    () => void loadMoneyDiary({ append: true }));
  box.querySelector("[data-diary-copy]")?.addEventListener("click", async (event) => {
    const text = buildMoneyDiaryCopyText(diarySummary, monthName);
    try {
      await navigator.clipboard.writeText(text);
      event.target.textContent = MONEY_DIARY_COPY.copiedLabel ?? "";
      if (supabase && userId) {
        void Promise.resolve(supabase.rpc(RPCS.recordSplitMoneyDiaryCopy,
          { p_lines: text.split("\n").length, p_month: diaryMonth }))
          .catch(() => {});
      }
    } catch {
      event.target.textContent = MONEY_DIARY_COPY.failedLabel ?? "";
    }
  });
  box.querySelector("[data-diary-entries-copy]")
    ?.addEventListener("click", async (event) => {
      const btn = event.target;
      btn.disabled = true;
      try {
        // Own entries for the month on screen; the server
        // records only a count of copies and entries.
        const { data: result, error } = await supabase.rpc(
          RPCS.mySplitMoneyDiaryEntriesCopy, { p_month: diaryMonth });
        if (error || result?.ok === false
            || !Array.isArray(result?.entries)
            || !result.entries.length) {
          throw error ?? new Error("entries copy failed");
        }
        await navigator.clipboard.writeText(
          buildMoneyDiaryEntriesCopyText(result.entries, monthName));
        btn.textContent = MONEY_DIARY_ENTRIES_COPY.copiedLabel ?? "";
      } catch {
        btn.textContent = MONEY_DIARY_ENTRIES_COPY.failedLabel ?? "";
      } finally {
        btn.disabled = false;
      }
    });
  box.querySelectorAll("[data-diary-edit]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const entry = diaryEntries.find((row) => String(row.id) === btn.dataset.diaryEdit);
      if (!entry) return;
      diaryEditingId = entry.id;
      diaryDraft = { amount: String(entry.amount), category: entry.category,
        date: String(entry.date).slice(0, 10), note: entry.note ?? "" };
      diaryStatus = "";
      renderMoneyDiary();
    }));
  box.querySelectorAll("[data-diary-delete]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      try {
        const { data: result, error } = await supabase.rpc(
          RPCS.deleteSplitMoneyDiaryEntry, { p_id: btn.dataset.diaryDelete });
        if (error || result?.ok === false) throw error ?? new Error("delete failed");
        if (diaryEditingId === btn.dataset.diaryDelete) {
          diaryEditingId = null;
          diaryDraft = null;
        }
        diaryStatus = MONEY_DIARY.deletedLabel ?? "";
        await loadMoneyDiary();
      } catch (error) {
        console.warn("Money diary spend could not delete.", error);
        diaryStatus = MONEY_DIARY.deleteFailedLabel ?? "";
        renderMoneyDiary();
      }
    }));
}

// --- Savings goals -----------------------------------------------------
// Your own goals (SPLIT.goals): name, target, saved so far, plain
// text progress. Private; signed-out sees only the intro line.
// Pure line builder (unit-tested by extraction).
function buildGoalLine(goal) {
  const saved = Number(goal.saved) || 0;
  const target = Number(goal.target) || 0;
  const pct = target > 0 ? Math.min(100, Math.round((saved / target) * 1000) / 10) : 0;
  const template = target > 0 && saved >= target ? GOALS.reachedLine : GOALS.line;
  return (template ?? "")
    .replace("{title}", goal.title).replace("{saved}", money(saved))
    .replace("{target}", money(target))
    .replace("{pct}", String(pct % 1 ? pct : Math.round(pct)))
    .replace("{left}", money(Math.max(target - saved, 0)));
}
// Goal forecast (SPLIT.goals.forecast): pace from everything
// saved since each goal started. Pure builder (unit-tested by
// extraction): reached goals, paced goals with a finish date,
// and new/untouched goals with only needed-a-week lines.
const FORECAST = GOALS.forecast ?? {};
let forecastCounted = false;
function buildGoalForecast(goals, nowMs, cfg) {
  const horizons = (Array.isArray(cfg?.horizonsWeeks)
    && cfg.horizonsWeeks.length >= 2)
    ? cfg.horizonsWeeks : [4, 12];
  const minAgeDays = Number(cfg?.minAgeDays) || 1;
  const rows = (goals ?? []).map((goal) => {
    const saved = Number(goal.saved) || 0;
    const target = Number(goal.target) || 0;
    const left = Math.max(target - saved, 0);
    const ageDays = (nowMs - (Date.parse(goal.createdAt) || nowMs))
      / 86400000;
    const weekly = left > 0 && saved > 0 && ageDays >= minAgeDays
      ? saved / ageDays * 7 : 0;
    const weeksLeft = weekly > 0 ? left / weekly : 0;
    return { title: goal.title, left, reached: target > 0 && left <= 0,
      weekly, weeksLeft,
      etaMs: weekly > 0 ? nowMs + weeksLeft * 7 * 86400000 : 0,
      needed: horizons.map((weeks) => left / weeks) };
  });
  return { rows, horizons,
    count: rows.length,
    totalLeft: rows.reduce((sum, row) => sum + row.left, 0),
    weeklyTotal: rows.reduce((sum, row) => sum + row.weekly, 0) };
}
const goalFill = (text, values) => Object.entries(values).reduce(
  (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
  text ?? "");
function renderGoalForecast() {
  const box = byId("splitGoalsForecast");
  if (!box) return;
  const show = Boolean(userId && splitSettings.goalsForecast
    && splitGoals.length);
  box.hidden = !show;
  if (!show) { box.innerHTML = ""; return; }
  const data = buildGoalForecast(splitGoals, Date.now(), FORECAST);
  const [shortWeeks, longWeeks] = data.horizons;
  const lines = data.rows.map((row) => {
    const values = { title: row.title, left: money(row.left),
      weekly: money(Math.round(row.weekly)),
      weeks: Math.max(1, Math.ceil(row.weeksLeft)),
      date: row.etaMs ? new Date(row.etaMs).toLocaleDateString(
        "en-IN", { day: "numeric", month: "short", year: "numeric" }) : "",
      neededShort: money(Math.ceil(row.needed[0])),
      neededLong: money(Math.ceil(row.needed[1])),
      shortWeeks, longWeeks };
    return goalFill(row.reached ? FORECAST.reachedLine
      : row.weekly > 0 ? FORECAST.paceLine : FORECAST.neededLine,
      values);
  });
  const summary = goalFill(FORECAST.summaryLine, {
    left: money(data.totalLeft), count: data.count,
    weekly: money(Math.round(data.weeklyTotal)) });
  // Copy goal forecast (SPLIT.goals.forecast.copy): heading,
  // summary, per-goal lines and note as plain text, clipboard
  // only; only a count of real copies is recorded.
  const FORECAST_COPY = FORECAST.copy ?? {};
  const copyLines = [summary, ...lines, FORECAST.note ?? ""].filter(Boolean);
  const copyButton = splitSettings.goalsForecastCopy
    ? `<button type="button" id="splitGoalsForecastCopy">${escapeHtml(FORECAST_COPY.label ?? "")}</button>`
    : "";
  box.innerHTML = `
    <h3>${escapeHtml(FORECAST.title ?? "")}</h3>
    <p class="split-empty">${escapeHtml(summary)}</p>
    ${lines.map((line) =>
      `<p class="split-budget-line">${escapeHtml(line)}</p>`).join("")}
    <p class="split-empty">${escapeHtml(FORECAST.note ?? "")}</p>
    ${copyButton}`;
  const copyEl = byId("splitGoalsForecastCopy");
  if (copyEl) copyEl.addEventListener("click", async () => {
    if (!splitSettings.goalsForecastCopy) return;
    try {
      await navigator.clipboard.writeText(
        [FORECAST_COPY.heading ?? "", ...copyLines]
          .filter(Boolean).join("\n"));
      copyEl.textContent = FORECAST_COPY.copiedLabel ?? "";
      if (supabase && userId) {
        void Promise.resolve(supabase.rpc(
          RPCS.recordSplitGoalsForecastCopy)).catch(() => {});
      }
    } catch {
      copyEl.textContent = FORECAST_COPY.failedLabel ?? "";
    }
    setTimeout(() => {
      copyEl.textContent = FORECAST_COPY.label ?? "";
    }, FORECAST_COPY.feedbackMs ?? 2500);
  });
  if (!forecastCounted && supabase) {
    forecastCounted = true;
    void supabase.rpc(RPCS.recordSplitGoalsForecastView);
  }
}
async function loadGoals() {
  if (!supabase || !userId) { renderGoals(); return; }
  try {
    const { data: result, error } = await supabase.rpc(RPCS.mySplitGoals);
    if (error) throw error;
    splitGoals = Array.isArray(result?.goals) ? result.goals : [];
    if (result?.enabled === false) splitSettings.goals = false;
    if (result?.forecastEnabled === false) splitSettings.goalsForecast = false;
    if (result?.forecastCopyEnabled === false) splitSettings.goalsForecastCopy = false;
  } catch (error) {
    console.warn("Split savings goals could not load.", error);
  }
  renderGoals();
  renderSavingsClubs();
}
function renderGoals() {
  const card = byId("splitGoalsCard");
  if (!card) return;
  card.hidden = !(splitSettings.enabled && splitSettings.goals);
  if (card.hidden) return;
  byId("splitGoalsTitle").textContent = GOALS.title ?? "";
  byId("splitGoalsIntro").textContent = userId ? GOALS.intro : GOALS.signedOut;
  const form = byId("splitGoalForm");
  const list = byId("splitGoalsList");
  if (form) form.hidden = !userId;
  if (!userId) { list.innerHTML = ""; renderGoalForecast(); return; }
  byId("splitGoalNameLabel").textContent = GOALS.nameLabel ?? "";
  const nameInput = byId("splitGoalName");
  nameInput.placeholder = GOALS.namePlaceholder ?? "";
  nameInput.maxLength = GOALS.titleMaxLength ?? 80;
  byId("splitGoalTargetLabel").textContent = GOALS.targetLabel ?? "";
  byId("splitGoalTarget").placeholder = GOALS.targetPlaceholder ?? "";
  byId("splitGoalSavedLabel").textContent = GOALS.savedLabel ?? "";
  byId("splitGoalSaved").placeholder = GOALS.savedPlaceholder ?? "";
  byId("splitGoalAdd").textContent = GOALS.addLabel ?? "";
  const typed = new Map([...list.querySelectorAll("[data-goal-add-input]")]
    .map((input) => [input.dataset.goalAddInput, input.value]));
  list.innerHTML = splitGoals.length ? splitGoals.map((goal) => `
    <div class="split-budget-row">
      <p class="split-budget-line">${escapeHtml(buildGoalLine(goal))}</p>
      <span class="split-budget-controls">
        <input type="number" min="1" step="0.01" inputmode="decimal"
          data-goal-add-input="${escapeHtml(goal.id)}"
          value="${escapeHtml(typed.get(String(goal.id)) ?? "")}"
          placeholder="${escapeHtml(GOALS.addSavingsPlaceholder ?? "")}"
          aria-label="${escapeHtml(GOALS.addSavingsLabel ?? "")}">
        <button type="button" class="split-budget-btn" data-goal-add="${escapeHtml(goal.id)}">${escapeHtml(GOALS.addSavingsLabel ?? "")}</button>
        <button type="button" class="split-budget-btn" data-goal-remove="${escapeHtml(goal.id)}">${escapeHtml(GOALS.removeLabel ?? "")}</button>
      </span>
    </div>`).join("")
    : `<p class="split-empty">${escapeHtml(GOALS.empty ?? "")}</p>`;
  renderGoalForecast();
}
document.addEventListener("submit", async (event) => {
  if (event.target.id !== "splitGoalForm") return;
  const status = byId("splitGoalsStatus");
  if (!supabase || !userId) { if (status) status.textContent = GOALS.signedOut; return; }
  const title = byId("splitGoalName").value.trim();
  const target = Number(byId("splitGoalTarget").value);
  const savedRaw = byId("splitGoalSaved").value;
  const saved = savedRaw === "" ? 0 : Number(savedRaw);
  if (!title || !Number.isFinite(target) || target <= 0
      || target > (GOALS.maxAmount ?? 100000000)
      || !Number.isFinite(saved) || saved < 0
      || saved > (GOALS.maxAmount ?? 100000000)) {
    if (status) status.textContent = GOALS.invalid;
    return;
  }
  try {
    const { error } = await supabase.rpc(RPCS.addSplitGoal, {
      p_title: title,
      p_target: Math.round(target * 100) / 100,
      p_saved: Math.round(saved * 100) / 100,
    });
    if (error) throw error;
    event.target.reset();
    if (status) status.textContent = GOALS.added;
    await loadGoals();
  } catch (error) {
    console.warn("Split savings goal could not save.", error);
    if (status) status.textContent = GOALS.failed;
  }
});
document.addEventListener("click", async (event) => {
  const addId = event.target.closest("[data-goal-add]")?.dataset.goalAdd;
  const removeId = event.target.closest("[data-goal-remove]")?.dataset.goalRemove;
  if (!addId && !removeId) return;
  const status = byId("splitGoalsStatus");
  if (!supabase || !userId) { if (status) status.textContent = GOALS.signedOut; return; }
  try {
    if (addId) {
      const input = document.querySelector(`[data-goal-add-input="${addId}"]`);
      const amount = Number(input?.value);
      if (!Number.isFinite(amount) || amount <= 0
          || amount > (GOALS.maxAmount ?? 100000000)) {
        if (status) status.textContent = GOALS.invalidSavings;
        return;
      }
      const { error } = await supabase.rpc(RPCS.addSplitGoalSavings,
        { p_id: addId, p_amount: Math.round(amount * 100) / 100 });
      if (error) throw error;
      if (status) status.textContent = GOALS.updated;
    } else {
      const { error } = await supabase.rpc(RPCS.deleteSplitGoal,
        { p_id: removeId });
      if (error) throw error;
      if (status) status.textContent = GOALS.removed;
    }
    await loadGoals();
  } catch (error) {
    console.warn("Split savings goal could not update.", error);
    if (status) status.textContent = GOALS.failed;
  }
});



// --- Group savings club ------------------------------------------------
// Save towards one goal together (SPLIT.savingsClub):
// create/join by code, members @username log contributions,
// progress + per-member totals, club notes. Member-only.
// Pure helpers first (unit-tested by extraction).
const SAVINGS_CLUB = SPLIT.savingsClub ?? {};
const savingsClubFill = (text, values) => Object.entries(values)
  .reduce((out, [key, value]) =>
    out.replaceAll(`{${key}}`, String(value)), text ?? "");
function buildSavingsClubSections(clubs) {
  const open = (clubs ?? []).filter(
    (club) => club.status === "open");
  const past = (clubs ?? []).filter(
    (club) => club.status !== "open");
  return { open, past };
}
function savingsClubProgressLine(club) {
  const saved = Number(club.savedTotal ?? 0);
  const goal = Number(club.goalAmount ?? 0);
  const pct = goal > 0
    ? Math.min(100, Math.round((saved / goal) * 1000) / 10) : 0;
  const template = goal > 0 && saved >= goal
    ? SAVINGS_CLUB.reachedLine : SAVINGS_CLUB.progressLine;
  return savingsClubFill(template, {
    saved: money(saved), goal: money(goal),
    pct: pct % 1 ? pct : Math.round(pct),
    left: money(Math.max(goal - saved, 0)) });
}
// Copy savings club (SPLIT.savingsClub.copy): one club as
// plain text, clipboard only. Pure builder (unit-tested by
// extraction); counts are recorded server-side from the
// real club after a membership check, never the text.
const SAVINGS_CLUB_COPY = SAVINGS_CLUB.copy ?? {};
function buildSavingsClubCopyText(club) {
  const saved = Number(club.savedTotal ?? 0);
  const goal = Number(club.goalAmount ?? 0);
  const pct = goal > 0
    ? Math.min(100, Math.round((saved / goal) * 1000) / 10) : 0;
  const lines = [savingsClubFill(SAVINGS_CLUB_COPY.heading,
      { name: club.name ?? "" }),
    savingsClubFill(goal > 0 && saved >= goal
      ? SAVINGS_CLUB_COPY.reachedLine
      : SAVINGS_CLUB_COPY.goalLine, {
        goal: money(goal), saved: money(saved),
        pct: pct % 1 ? pct : Math.round(pct),
        left: money(Math.max(goal - saved, 0)) })];
  if (club.targetDate) lines.push(savingsClubFill(
    SAVINGS_CLUB_COPY.targetLine, { date: new Date(
      `${club.targetDate}T00:00:00`).toLocaleDateString(
        "en-IN", { day: "numeric", month: "short",
          year: "numeric" }) }));
  if (club.status !== "open")
    lines.push(SAVINGS_CLUB_COPY.closedLine);
  lines.push("", SAVINGS_CLUB_COPY.membersTitle);
  (club.members ?? []).forEach((member) => lines.push(
    savingsClubFill(SAVINGS_CLUB_COPY.memberLine, {
      username: member.username ?? "",
      amount: money(Number(member.contributed ?? 0)) })));
  if ((club.contributions ?? []).length) {
    lines.push("", SAVINGS_CLUB_COPY.contributionsTitle);
    club.contributions.forEach((entry) => lines.push(
      savingsClubFill(SAVINGS_CLUB_COPY.contributionLine, {
        username: entry.username ?? "",
        amount: money(Number(entry.amount ?? 0)) })));
  }
  if ((club.notes ?? []).length) {
    lines.push("", SAVINGS_CLUB_COPY.notesTitle);
    club.notes.forEach((note) => lines.push(savingsClubFill(
      SAVINGS_CLUB_COPY.noteLine, {
        username: note.username ?? "", body: note.body })));
  }
  return lines.join("\n");
}
let savingsClubs = [], savingsClubsState = "loading";
let savingsClubsCounted = false, savingsClubStatus = "";
let savingsClubsSignature = null, savingsClubsBusy = false;
async function loadSavingsClubs() {
  if (!supabase || !userId) { renderSavingsClubs(); return; }
  if (savingsClubsBusy) return;
  savingsClubsBusy = true;
  try {
    const countView = !savingsClubsCounted;
    const { data: result, error } = await supabase.rpc(
      RPCS.mySplitSavingsClubs, { p_count_view: countView });
    if (error || !result) {
      if (!savingsClubs.length) savingsClubsState = "unavailable";
    } else if (result.enabled === false) {
      splitSettings.savingsClub = false;
    } else if (result.copyEnabled === false) {
      splitSettings.savingsClubCopy = false;
      savingsClubs = Array.isArray(result.clubs)
        ? result.clubs : [];
      savingsClubsState = "ready";
    } else {
      if (countView) savingsClubsCounted = true;
      savingsClubs = Array.isArray(result.clubs)
        ? result.clubs : [];
      savingsClubsState = "ready";
    }
  } catch (error) {
    console.warn("Split savings clubs could not load.", error);
    if (!savingsClubs.length) savingsClubsState = "unavailable";
  } finally { savingsClubsBusy = false; }
  renderSavingsClubs();
}
async function savingsClubAction(run, done) {
  const { data, error } = await run();
  if (error || data?.ok === false) {
    savingsClubStatus = done(null);
    renderSavingsClubs(); return null;
  }
  savingsClubStatus = done(data);
  await loadSavingsClubs();
  return data;
}
function renderSavingsClubs() {
  const card = byId("splitSavingsClubCard");
  const el = byId("splitSavingsClub");
  if (!card || !el) return;
  card.hidden = !(splitSettings.enabled
    && splitSettings.savingsClub);
  if (card.hidden) return;
  const signature = JSON.stringify([savingsClubsState,
    savingsClubStatus, userId, splitSettings.savingsClubCopy,
    savingsClubs]);
  if (signature === savingsClubsSignature && el.children.length)
    return;
  savingsClubsSignature = signature;
  const drafts = {};
  el.querySelectorAll("[data-sclub-draft]").forEach((input) => {
    if (input.value) drafts[input.dataset.sclubDraft] = input.value;
  });
  const head = `<h2>${escapeHtml(SAVINGS_CLUB.title ?? "")}</h2>
    <p class="split-empty">${escapeHtml(userId
      ? SAVINGS_CLUB.intro : SAVINGS_CLUB.signedOut)}</p>`;
  if (!userId) { el.innerHTML = head; return; }
  const renderOne = (club) => {
    const isOpen = club.status === "open";
    const members = (club.members ?? []).map((member) => {
      const tags = [member.isMe ? SAVINGS_CLUB.you : "",
        member.isCreator ? SAVINGS_CLUB.creator : ""]
        .filter(Boolean).join(", ");
      return `<li><span>${escapeHtml(savingsClubFill(
        SAVINGS_CLUB.memberLine, {
          username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}`,
          amount: money(Number(member.contributed ?? 0)) }))}</span></li>`;
    }).join("");
    const contributions = (club.contributions ?? []).length
      ? `<ul>${club.contributions.map((entry) => `
        <li><span>${escapeHtml(savingsClubFill(
          SAVINGS_CLUB.contributionLine, {
            username: entry.username ?? "",
            amount: money(Number(entry.amount ?? 0)) }))}</span>
        ${entry.isMe ? `<button type="button" class="split-budget-btn" data-sclub-contribution-delete="${escapeHtml(entry.id)}">${escapeHtml(SAVINGS_CLUB.deleteContribution ?? "")}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="split-empty">${escapeHtml(SAVINGS_CLUB.contributionsEmpty ?? "")}</p>`;
    const notes = (club.notes ?? []).length
      ? `<ul>${club.notes.map((note) => `
        <li><span>${escapeHtml(savingsClubFill(
          SAVINGS_CLUB.noteLine, {
            username: note.username ?? "", body: note.body }))}</span>
        ${note.isMe ? `<button type="button" class="split-budget-btn" data-sclub-note-delete="${escapeHtml(note.id)}">${escapeHtml(SAVINGS_CLUB.deleteNote ?? "")}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="split-empty">${escapeHtml(SAVINGS_CLUB.notesEmpty ?? "")}</p>`;
    const dateText = club.targetDate
      ? new Date(`${club.targetDate}T00:00:00`).toLocaleDateString(
          "en-IN", { day: "numeric", month: "short",
            year: "numeric" }) : "";
    return `<div>
      <h3>${escapeHtml(savingsClubFill(SAVINGS_CLUB.clubLine,
        { name: club.name ?? "" }))}${isOpen ? "" : ` \u00b7 ${escapeHtml(SAVINGS_CLUB.closed ?? "")}`}</h3>
      <p class="split-empty">${escapeHtml(savingsClubFill(
        SAVINGS_CLUB.codeLine, { code: club.code ?? "" }))}</p>
      ${dateText ? `<p class="split-empty">${escapeHtml(savingsClubFill(SAVINGS_CLUB.targetLine, { date: dateText }))}</p>` : ""}
      ${splitSettings.savingsClubCopy ? `<div class="split-form-row"><button type="button" class="split-budget-btn" data-sclub-copy="${escapeHtml(club.id)}">${escapeHtml(SAVINGS_CLUB_COPY.label ?? "")}</button></div>` : ""}
      <p class="split-empty">${escapeHtml(SAVINGS_CLUB.membersTitle ?? "")}</p>
      <ul>${members}</ul>
      <p class="split-budget-line">${escapeHtml(SAVINGS_CLUB.progressTitle ?? "")} \u00b7 ${escapeHtml(savingsClubProgressLine(club))}</p>
      <p class="split-empty">${escapeHtml(SAVINGS_CLUB.contributionsTitle ?? "")}</p>
      ${contributions}
      ${isOpen ? `<form class="split-form-row" data-sclub-contribution="${escapeHtml(club.id)}">
        <input data-sclub-draft="contribution-${escapeHtml(club.id)}" type="number" min="0.01" max="${SAVINGS_CLUB.contributionMax}" step="0.01" inputmode="decimal" placeholder="${escapeHtml(SAVINGS_CLUB.contributionPlaceholder ?? "")}" aria-label="${escapeHtml(SAVINGS_CLUB.contributionLabel ?? "")}" value="${escapeHtml(drafts[`contribution-${club.id}`] ?? "")}">
        <button type="submit" class="split-budget-btn">${escapeHtml(SAVINGS_CLUB.contributionAdd ?? "")}</button>
      </form>
      ${club.isCreator ? `<form class="split-form-row" data-sclub-goal="${escapeHtml(club.id)}">
        <input data-sclub-draft="goal-${escapeHtml(club.id)}" type="number" min="0.01" max="${SAVINGS_CLUB.goalMax}" step="0.01" inputmode="decimal" aria-label="${escapeHtml(SAVINGS_CLUB.goalLabel ?? "")}" value="${escapeHtml(drafts[`goal-${club.id}`] ?? club.goalAmount ?? "")}">
        <input data-sclub-draft="date-${escapeHtml(club.id)}" type="date" aria-label="${escapeHtml(SAVINGS_CLUB.dateLabel ?? "")}" value="${escapeHtml(drafts[`date-${club.id}`] ?? club.targetDate ?? "")}">
        <button type="submit" class="split-budget-btn">${escapeHtml(SAVINGS_CLUB.goalSave ?? "")}</button>
      </form>` : ""}
      <p class="split-empty">${escapeHtml(SAVINGS_CLUB.notesTitle ?? "")}</p>
      ${notes}
      <form class="split-form-row" data-sclub-note="${escapeHtml(club.id)}">
        <input data-sclub-draft="note-${escapeHtml(club.id)}" maxlength="${SAVINGS_CLUB.noteMax}" autocomplete="off" placeholder="${escapeHtml(SAVINGS_CLUB.notePlaceholder ?? "")}" aria-label="${escapeHtml(SAVINGS_CLUB.notesTitle ?? "")}" value="${escapeHtml(drafts[`note-${club.id}`] ?? "")}">
        <button type="submit" class="split-budget-btn">${escapeHtml(SAVINGS_CLUB.addNote ?? "")}</button>
      </form>
      <div class="split-form-row">
        <button type="button" class="split-budget-btn" data-sclub-leave="${escapeHtml(club.id)}" data-creator="${club.isCreator ? "1" : ""}">${escapeHtml(club.isCreator ? SAVINGS_CLUB.close : SAVINGS_CLUB.leave)}</button>
      </div>` : `
      <p class="split-empty">${escapeHtml(SAVINGS_CLUB.notesTitle ?? "")}</p>
      ${notes}`}
    </div>`;
  };
  let body;
  if (savingsClubsState === "loading" && !savingsClubs.length)
    body = `<p class="split-empty" role="status">${escapeHtml(SAVINGS_CLUB.loading ?? "")}</p>`;
  else if (savingsClubsState === "unavailable"
      && !savingsClubs.length)
    body = `<p class="split-empty" role="status">${escapeHtml(SAVINGS_CLUB.failed ?? "")}</p>`;
  else {
    const { open, past } = buildSavingsClubSections(savingsClubs);
    body = `${!open.length && !past.length ? `<p class="split-empty">${escapeHtml(SAVINGS_CLUB.empty ?? "")}</p>` : ""}
      ${open.length ? `<p class="split-empty">${escapeHtml(SAVINGS_CLUB.openTitle ?? "")}</p>${open.map(renderOne).join("")}` : ""}
      ${past.length ? `<p class="split-empty">${escapeHtml(SAVINGS_CLUB.pastTitle ?? "")}</p>${past.map(renderOne).join("")}` : ""}`;
  }
  el.innerHTML = `${head}
    <form class="split-form-row" data-sclub-create>
      <input data-sclub-draft="create-name" maxlength="${SAVINGS_CLUB.nameMax}" autocomplete="off" placeholder="${escapeHtml(SAVINGS_CLUB.namePlaceholder ?? "")}" aria-label="${escapeHtml(SAVINGS_CLUB.nameLabel ?? "")}" value="${escapeHtml(drafts["create-name"] ?? "")}">
      <input data-sclub-draft="create-goal" type="number" min="0.01" max="${SAVINGS_CLUB.goalMax}" step="0.01" inputmode="decimal" placeholder="${escapeHtml(SAVINGS_CLUB.goalPlaceholder ?? "")}" aria-label="${escapeHtml(SAVINGS_CLUB.goalLabel ?? "")}" value="${escapeHtml(drafts["create-goal"] ?? "")}">
      <input data-sclub-draft="create-date" type="date" aria-label="${escapeHtml(SAVINGS_CLUB.dateLabel ?? "")}" value="${escapeHtml(drafts["create-date"] ?? "")}">
      <button type="submit" class="split-primary-btn">${escapeHtml(SAVINGS_CLUB.create ?? "")}</button>
    </form>
    <form class="split-form-row" data-sclub-join>
      <input data-sclub-draft="join-code" maxlength="${SAVINGS_CLUB.codeLength}" autocomplete="off" placeholder="${escapeHtml(SAVINGS_CLUB.joinPlaceholder ?? "")}" aria-label="${escapeHtml(SAVINGS_CLUB.joinPlaceholder ?? "")}" value="${escapeHtml(drafts["join-code"] ?? "")}">
      <button type="submit" class="split-budget-btn">${escapeHtml(SAVINGS_CLUB.join ?? "")}</button>
    </form>
    ${body}
    <p role="status">${escapeHtml(savingsClubStatus)}</p>`;
  const draft = (key) =>
    el.querySelector(`[data-sclub-draft="${CSS.escape(key)}"]`)
      ?.value ?? "";
  el.querySelector("[data-sclub-create]")
    ?.addEventListener("submit", (e) => {
      e.preventDefault();
      void savingsClubAction(() => supabase.rpc(
        RPCS.createSplitSavingsClub, {
          p_name: draft("create-name").trim(),
          p_goal_amount: Number(draft("create-goal")) || 0,
          p_target_date: draft("create-date") || null }),
        (data) => (data?.ok ? SAVINGS_CLUB.created
          : SAVINGS_CLUB.createFailed));
    });
  el.querySelector("[data-sclub-join]")
    ?.addEventListener("submit", (e) => {
      e.preventDefault();
      void savingsClubAction(() => supabase.rpc(
        RPCS.joinSplitSavingsClub,
        { p_code: draft("join-code") }),
        (data) => (!data?.ok ? SAVINGS_CLUB.joinFailed
          : data.already ? SAVINGS_CLUB.joinAlready
          : SAVINGS_CLUB.joined));
    });
  el.querySelectorAll("[data-sclub-contribution]")
    .forEach((form) => form.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = form.dataset.sclubContribution;
      void savingsClubAction(() => supabase.rpc(
        RPCS.logSplitSavingsContribution, { p_club: id,
          p_amount: Number(draft(`contribution-${id}`)) || 0 }),
        (data) => (data?.ok ? ""
          : SAVINGS_CLUB.contributionFailed));
    }));
  el.querySelectorAll("[data-sclub-goal]")
    .forEach((form) => form.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = form.dataset.sclubGoal;
      void savingsClubAction(() => supabase.rpc(
        RPCS.setSplitSavingsClubGoal, { p_club: id,
          p_goal_amount: Number(draft(`goal-${id}`)) || 0,
          p_target_date: draft(`date-${id}`) || null }),
        (data) => (data?.ok ? "" : SAVINGS_CLUB.goalFailed));
    }));
  el.querySelectorAll("[data-sclub-note]")
    .forEach((form) => form.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = form.dataset.sclubNote;
      void savingsClubAction(() => supabase.rpc(
        RPCS.addSplitSavingsClubNote, { p_club: id,
          p_body: draft(`note-${id}`) }),
        (data) => (data?.ok ? "" : SAVINGS_CLUB.noteFailed));
    }));
  el.querySelectorAll("[data-sclub-note-delete]")
    .forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void savingsClubAction(() => supabase.rpc(
        RPCS.deleteSplitSavingsClubNote,
        { p_note: btn.dataset.sclubNoteDelete }),
        (data) => (data?.ok ? "" : SAVINGS_CLUB.noteFailed));
    }));
  el.querySelectorAll("[data-sclub-contribution-delete]")
    .forEach((btn) => btn.addEventListener("click", () => {
      btn.disabled = true;
      void savingsClubAction(() => supabase.rpc(
        RPCS.deleteSplitSavingsContribution,
        { p_contribution: btn.dataset.sclubContributionDelete }),
        (data) => (data?.ok ? ""
          : SAVINGS_CLUB.contributionFailed));
    }));
  el.querySelectorAll("[data-sclub-copy]")
    .forEach((btn) => btn.addEventListener("click", async () => {
      const club = savingsClubs.find((entry) =>
        String(entry.id) === btn.dataset.sclubCopy);
      if (!club || !splitSettings.savingsClubCopy) return;
      btn.disabled = true;
      try {
        await navigator.clipboard.writeText(
          buildSavingsClubCopyText(club));
        btn.textContent = SAVINGS_CLUB_COPY.copiedLabel ?? "";
        void Promise.resolve(supabase.rpc(
          RPCS.recordSplitSavingsClubCopy,
          { p_club: club.id })).catch(() => {});
      } catch {
        btn.textContent = SAVINGS_CLUB_COPY.failedLabel ?? "";
      }
      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = SAVINGS_CLUB_COPY.label ?? "";
      }, SAVINGS_CLUB_COPY.feedbackMs ?? 2500);
    }));
  el.querySelectorAll("[data-sclub-leave]")
    .forEach((btn) => btn.addEventListener("click", () => {
      if (!confirm(btn.dataset.creator
          ? SAVINGS_CLUB.closeConfirm
          : SAVINGS_CLUB.leaveConfirm)) return;
      btn.disabled = true;
      void savingsClubAction(() => supabase.rpc(
        RPCS.leaveSplitSavingsClub,
        { p_club: btn.dataset.sclubLeave }),
        (data) => (!data?.ok ? SAVINGS_CLUB.leaveFailed
          : data.closed ? SAVINGS_CLUB.closedDone
          : SAVINGS_CLUB.left));
    }));
}

// --- IOU aging + settle plan -------------------------------------------
// Your own open balances by age: each friend's unsettled parts are
// kept oldest-first (FIFO), so a settlement or an opposite expense
// clears the oldest part before newer ones. Buckets and all copy
// are central in SPLIT.iouAging. Private plain text under Balances;
// viewing it records a count only, once per visit, signed in.
const IOU_AGING = SPLIT.iouAging ?? {};
let iouAgingRecorded = false;
// Pure helpers (unit-tested by extraction).
function iouEvents(friendId, expenses, settlements, share) {
  const events = [];
  expenses.forEach((expense) => {
    if (expense.paidBy === "me" && expense.splitWith.includes(friendId)) {
      events.push({ date: expense.date, delta: share(expense, friendId) });
    } else if (expense.paidBy === friendId && expense.splitWith.includes("me")) {
      events.push({ date: expense.date, delta: -share(expense, "me") });
    }
  });
  settlements.filter((s) => s.friendId === friendId).forEach((s) => {
    events.push({ date: s.date,
      delta: s.direction === "they-paid-me" ? -s.amount : s.amount });
  });
  return events.filter((e) => Math.abs(e.delta) > 0.005)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
function iouLots(events) {
  const lots = [];
  events.forEach((event) => {
    let remaining = event.delta;
    while (Math.abs(remaining) > 0.005 && lots.length
        && Math.sign(lots[0].amount) !== Math.sign(remaining)) {
      const cleared = Math.min(Math.abs(lots[0].amount), Math.abs(remaining));
      lots[0].amount -= Math.sign(lots[0].amount) * cleared;
      remaining -= Math.sign(remaining) * cleared;
      if (Math.abs(lots[0].amount) <= 0.005) lots.shift();
    }
    if (Math.abs(remaining) > 0.005) {
      lots.push({ date: event.date, amount: remaining });
    }
  });
  return lots;
}
function iouAgeDays(date, today) {
  const start = Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.round((end - start) / 86400000));
}
function iouBucketIndex(ageDays, buckets) {
  const index = buckets.findIndex((bucket) =>
    bucket.maxDays === null || ageDays <= bucket.maxDays);
  return index === -1 ? buckets.length - 1 : index;
}
function renderIouAging(balanceRows) {
  const box = byId("splitIouAging");
  if (!box) return;
  if (!splitSettings.enabled || !splitSettings.iouAging
      || !balanceRows.length) {
    box.innerHTML = "";
    return;
  }
  const buckets = IOU_AGING.buckets ?? [];
  const today = new Date().toLocaleDateString("en-CA");
  const expenses = allExpenses();
  const settlements = allSettlements();
  const totals = buckets.map(() => ({ owed: 0, owe: 0 }));
  const plan = balanceRows.map(({ friend, value }) => {
    const lots = iouLots(iouEvents(friend.id, expenses, settlements, shareOf));
    let oldestAge = 0;
    lots.forEach((lot) => {
      const age = iouAgeDays(lot.date, today);
      oldestAge = Math.max(oldestAge, age);
      const bucket = totals[iouBucketIndex(age, buckets)];
      if (bucket) {
        if (lot.amount > 0) bucket.owed += lot.amount;
        else bucket.owe += -lot.amount;
      }
    });
    return { friend, value, oldestAge };
  }).sort((a, b) => b.oldestAge - a.oldestAge
    || Math.abs(b.value) - Math.abs(a.value));
  const fill = (template, values) => Object.entries(values).reduce(
    (out, [key, val]) => out.replaceAll(`{${key}}`, String(val)),
    template ?? "");
  const ageLabel = (days) => days === 0 ? IOU_AGING.ageToday
    : days === 1 ? IOU_AGING.ageOneDay
    : fill(IOU_AGING.ageDays, { days });
  const bucketLines = buckets.flatMap((bucket, index) => [
    ...(totals[index].owed > 0.005 ? [fill(IOU_AGING.owedLine,
      { bucket: bucket.label, amount: money(totals[index].owed) })] : []),
    ...(totals[index].owe > 0.005 ? [fill(IOU_AGING.oweLine,
      { bucket: bucket.label, amount: money(totals[index].owe) })] : []),
  ]);
  const planLines = plan.map(({ friend, value, oldestAge }, index) =>
    fill(value > 0 ? IOU_AGING.planOwedLine : IOU_AGING.planOweLine, {
      rank: index + 1,
      name: friend.username ? `@${friend.username}` : friend.name,
      amount: money(value), age: ageLabel(oldestAge),
    }));
  box.innerHTML = `<p class="split-settle-history-line"><strong>${escapeHtml(IOU_AGING.title ?? "")}</strong></p>`
    + `<p class="split-settle-history-line">${escapeHtml(IOU_AGING.hint ?? "")}</p>`
    + bucketLines.map((line) =>
      `<p class="split-settle-history-line">${escapeHtml(line)}</p>`).join("")
    + `<p class="split-settle-history-line"><strong>${escapeHtml(IOU_AGING.planTitle ?? "")}</strong></p>`
    + planLines.map((line) =>
      `<p class="split-settle-history-line">${escapeHtml(line)}</p>`).join("");
  if (!iouAgingRecorded && supabase && userId) {
    iouAgingRecorded = true;
    void Promise.resolve(
      supabase.rpc(RPCS.recordSplitIouAgingView)).catch(() => {});
  }
}

// --- Settle history ----------------------------------------------------
// Your own past settlements (shared, group and local), newest
// first, plain text under Balances. Opening it records a count
// only, once per visit.
const SETTLE_HISTORY = SPLIT.settleHistory;
let settleHistoryOpen = false;
let settleHistoryRecorded = false;
function buildSettleHistoryLine(settlement, name) {
  const template = settlement.direction === "they-paid-me"
    ? SETTLE_HISTORY.paidYouLine : SETTLE_HISTORY.youPaidLine;
  const date = new Date(`${String(settlement.date).slice(0, 10)}T00:00:00`)
    .toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return template.replace("{name}", name)
    .replace("{amount}", money(settlement.amount)).replace("{date}", date);
}
function renderSettleHistory() {
  const box = byId("splitSettleHistory");
  if (!box) return;
  if (!splitSettings.enabled || !splitSettings.settleHistory) {
    box.innerHTML = "";
    return;
  }
  const rows = [...allSettlements()]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const lines = settleHistoryOpen
    ? (rows.length
      ? rows.map((settlement) => {
          const friend = data.friends.find((entry) => entry.id === settlement.friendId);
          const name = friend?.username ? `@${friend.username}`
            : friend?.name || SETTLE_HISTORY.unknownName;
          return `<p class="split-settle-history-line">${escapeHtml(buildSettleHistoryLine(settlement, name))}</p>`;
        }).join("")
      : `<p class="split-empty">${SETTLE_HISTORY.emptyLabel}</p>`)
    : "";
  box.innerHTML = `<button type="button" class="split-settle-history-btn" data-settle-history aria-expanded="${settleHistoryOpen}">${settleHistoryOpen ? SETTLE_HISTORY.hideLabel : SETTLE_HISTORY.showLabel}</button>${lines}`;
}
document.addEventListener("click", (event) => {
  if (!event.target.closest("[data-settle-history]")) return;
  settleHistoryOpen = !settleHistoryOpen;
  if (settleHistoryOpen && !settleHistoryRecorded && supabase) {
    settleHistoryRecorded = true;
    void Promise.resolve(
      supabase.rpc(RPCS.recordSplitSettleHistoryView)).catch(() => {});
  }
  renderSettleHistory();
});

// --- Export CSV --------------------------------------------------------
// Download your own expenses (local, shared and split-group, the
// same list you see) as a plain-text CSV built on this device.
// Signed-in exports record a count only (toggle re-checked
// server-side); signed-out local expenses still export, uncounted.
const EXPORT_CSV = SPLIT.export;
let splitExportBusy = false;
let splitExportStatus = "";
function exportPersonName(id) {
  if (id === "me") return EXPORT_CSV.youLabel;
  if (typeof id === "string" && id.startsWith("name:")) return id.slice(5);
  const friend = data.friends.find((entry) => entry.id === id);
  if (friend) return friend.username ? `@${friend.username}` : friend.name;
  for (const group of splitGroups) {
    const member = (group.members || []).find((entry) => entry.id === id);
    if (member?.username) return `@${member.username}`;
  }
  return EXPORT_CSV.someoneLabel;
}
const csvCell = (value) => {
  let text = String(value ?? "");
  // Keep a title starting with = + - @ from running as a formula
  // when the file is opened in a spreadsheet.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
function buildSplitExportCsv(expenses) {
  const rows = [...expenses]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((expense) => [
      String(expense.date).slice(0, 10),
      expense.title,
      expense.category || "",
      Number(expense.amount).toFixed(2),
      myShare(expense).toFixed(2),
      exportPersonName(expense.paidBy),
      (expense.splitWith || []).map(exportPersonName).join("; "),
      data.groups.find((group) => group.id === expense.groupId)?.name
        || expense.groupName || "",
      expense.groupExpense ? EXPORT_CSV.typeGroup
        : expense.shared ? EXPORT_CSV.typeShared : EXPORT_CSV.typeLocal,
    ].map(csvCell).join(","));
  return [EXPORT_CSV.columns.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
}
function renderSplitExport() {
  const box = byId("splitExport");
  if (!box) return;
  if (!splitSettings.enabled || !splitSettings.exportCsv) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `<button type="button" class="split-export-btn" data-split-export ${splitExportBusy ? "disabled" : ""}>${splitExportBusy ? EXPORT_CSV.exportingLabel : EXPORT_CSV.buttonLabel}</button>${splitExportStatus ? `<p class="split-empty" role="status">${escapeHtml(splitExportStatus)}</p>` : ""}`;
}
document.addEventListener("click", async (event) => {
  if (!event.target.closest("[data-split-export]") || splitExportBusy) return;
  const expenses = allExpenses();
  if (!expenses.length) {
    splitExportStatus = EXPORT_CSV.empty;
    renderSplitExport();
    return;
  }
  splitExportBusy = true;
  splitExportStatus = "";
  renderSplitExport();
  try {
    if (supabase && userId) {
      const { error } = await supabase.rpc(RPCS.recordSplitExport);
      if (error) throw error;
    }
    const blob = new Blob([buildSplitExportCsv(expenses)],
      { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = EXPORT_CSV.fileName.replace("{date}",
      new Date().toISOString().slice(0, 10));
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    splitExportStatus = expenses.length === 1 ? EXPORT_CSV.doneOne
      : EXPORT_CSV.done.replace("{count}", String(expenses.length));
  } catch (error) {
    console.warn("Split export could not finish.", error);
    splitExportStatus = EXPORT_CSV.failed;
  } finally {
    splitExportBusy = false;
    renderSplitExport();
  }
});


// --- Monthly report ----------------------------------------------------
// Your own month in plain text (SPLIT.report): your share totalled
// by category and by each person you shared with, computed here
// from your own expense list only. Viewing records a count only,
// once per visit; signed-out local expenses still report.
const REPORT = SPLIT.report;
const REPORT_COPY = REPORT.copy ?? {};
let splitReportMonth = "";
let splitReportRecorded = false;
// Pure builder (unit-tested by extraction): expenses in, totals out.
function buildSplitReport(expenses, monthKey) {
  const byCategory = new Map();
  const byPerson = new Map();
  let total = 0;
  let count = 0;
  for (const expense of expenses) {
    if (!String(expense.date).startsWith(monthKey)) continue;
    const participants = [expense.paidBy, ...(expense.splitWith || [])];
    if (!participants.includes("me")) continue;
    const share = Number(expense.amount) / participants.length;
    if (!Number.isFinite(share)) continue;
    total += share;
    count += 1;
    const category = expense.category || REPORT.otherCategory;
    byCategory.set(category, (byCategory.get(category) || 0) + share);
    for (const id of participants) {
      if (id !== "me") byPerson.set(id, (byPerson.get(id) || 0) + share);
    }
  }
  const sorted = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]);
  return { total, count, categories: sorted(byCategory),
    people: sorted(byPerson) };
}
// Pure plain-text builder (unit-tested by extraction): the same
// totals on screen, as copyable text. Nothing leaves the device.
function buildSplitReportText(report, monthName) {
  const fill = (template, values) => Object.entries(values).reduce(
    (text, [key, value]) => text.replace(`{${key}}`, value), template);
  if (!report.count) {
    return [fill(REPORT_COPY.heading ?? "", { month: monthName }),
      fill(REPORT.empty, { month: monthName })].join("\n");
  }
  const lines = [fill(REPORT_COPY.heading ?? "", { month: monthName }),
    fill(REPORT.totalLine, { month: monthName,
      total: money(report.total), count: String(report.count),
      plural: report.count === 1 ? "" : "s" }),
    "", REPORT.categoryTitle,
    ...report.categories.map(([category, amount]) =>
      fill(REPORT.categoryLine, { category, amount: money(amount) })),
    "", REPORT.personTitle,
    ...(report.people.length
      ? report.people.map(([id, amount]) => fill(REPORT.personLine,
          { name: exportPersonName(id), amount: money(amount) }))
      : [REPORT.noPeople])];
  return lines.join("\n");
}
const reportMonthLabel = (monthKey) =>
  new Date(`${monthKey}-01T00:00:00`).toLocaleDateString("en-IN",
    { month: "long", year: "numeric" });
function renderSplitReport() {
  const card = byId("splitReportCard");
  if (!card) return;
  card.hidden = !(splitSettings.enabled && splitSettings.report);
  if (card.hidden) return;
  byId("splitReportTitle").textContent = REPORT.title;
  byId("splitReportIntro").textContent = REPORT.intro;
  byId("splitReportMonthLabel").textContent = REPORT.monthLabel;
  const copyButton = byId("splitReportCopy");
  if (copyButton) {
    copyButton.hidden = !splitSettings.reportCopy;
    copyButton.textContent = REPORT_COPY.button ?? "";
  }
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const months = [...new Set([currentMonth,
    ...allExpenses().map((expense) => String(expense.date).slice(0, 7))
      .filter((month) => /^\d{4}-\d{2}$/.test(month))])].sort().reverse();
  if (!months.includes(splitReportMonth)) splitReportMonth = currentMonth;
  const select = byId("splitReportMonth");
  select.innerHTML = months.map((month) =>
    `<option value="${month}">${escapeHtml(reportMonthLabel(month))}</option>`).join("");
  select.value = splitReportMonth;
  const report = buildSplitReport(allExpenses(), splitReportMonth);
  const monthName = reportMonthLabel(splitReportMonth);
  byId("splitReportBody").innerHTML = !report.count
    ? `<p class="split-empty">${escapeHtml(REPORT.empty.replace("{month}", monthName))}</p>`
    : `<p class="split-report-line">${escapeHtml(REPORT.totalLine
        .replace("{month}", monthName).replace("{total}", money(report.total))
        .replace("{count}", String(report.count))
        .replace("{plural}", report.count === 1 ? "" : "s"))}</p>
      <h3 class="split-report-heading">${escapeHtml(REPORT.categoryTitle)}</h3>
      ${report.categories.map(([category, amount]) =>
        `<p class="split-report-line">${escapeHtml(REPORT.categoryLine
          .replace("{category}", category).replace("{amount}", money(amount)))}</p>`).join("")}
      <h3 class="split-report-heading">${escapeHtml(REPORT.personTitle)}</h3>
      ${report.people.length ? report.people.map(([id, amount]) =>
        `<p class="split-report-line">${escapeHtml(REPORT.personLine
          .replace("{name}", exportPersonName(id)).replace("{amount}", money(amount)))}</p>`).join("")
        : `<p class="split-empty">${escapeHtml(REPORT.noPeople)}</p>`}`;
  if (!splitReportRecorded && supabase && userId) {
    splitReportRecorded = true;
    void Promise.resolve(
      supabase.rpc(RPCS.recordSplitReportView)).catch(() => {});
  }
}
document.addEventListener("change", (event) => {
  if (event.target.id !== "splitReportMonth") return;
  splitReportMonth = event.target.value;
  renderSplitReport();
});
document.addEventListener("click", async (event) => {
  if (event.target.id !== "splitReportCopy") return;
  const status = byId("splitReportCopyStatus");
  const text = buildSplitReportText(
    buildSplitReport(allExpenses(), splitReportMonth),
    reportMonthLabel(splitReportMonth));
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (status) status.textContent = REPORT_COPY.failed ?? "";
    return;
  }
  if (status) status.textContent = REPORT_COPY.copied ?? "";
  if (supabase && userId) {
    void Promise.resolve(
      supabase.rpc(RPCS.recordSplitReportCopy)).catch(() => {});
  }
});


// --- Monthly category insights ----------------------------------------
// Your own spending trend (SPLIT.insights): this month vs last
// month, average month, biggest category and every category's
// trend, computed here from your own expense list only (uneven
// shares included via myShare). Viewing records counts only,
// once per visit; signed-out local expenses still show.
const INSIGHTS = SPLIT.insights ?? {};
let splitInsightsRecorded = false;
const insightsFill = (template, values) => Object.entries(values)
  .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), template ?? "");
// Pure builder (unit-tested by extraction): expenses + month keys
// (oldest first, current month last) in, trend totals out.
function buildSplitInsights(expenses, monthKeys) {
  const monthTotals = monthKeys.map(() => 0);
  const byCategory = new Map();
  let count = 0;
  for (const expense of expenses) {
    const index = monthKeys.indexOf(String(expense.date).slice(0, 7));
    if (index < 0) continue;
    const participants = [expense.paidBy, ...(expense.splitWith || [])];
    if (!participants.includes("me")) continue;
    const share = myShare(expense);
    if (!Number.isFinite(share)) continue;
    count += 1;
    monthTotals[index] += share;
    const category = expense.category || INSIGHTS.otherCategory;
    if (!byCategory.has(category)) {
      byCategory.set(category, monthKeys.map(() => 0));
    }
    byCategory.get(category)[index] += share;
  }
  const last = monthKeys.length - 1;
  const categories = [...byCategory.entries()].map(([category, totals]) => ({
    category,
    current: totals[last],
    previous: last > 0 ? totals[last - 1] : 0,
    average: totals.reduce((sum, value) => sum + value, 0) / monthKeys.length,
  })).sort((a, b) => b.current - a.current || b.average - a.average);
  return {
    count,
    current: monthTotals[last] ?? 0,
    previous: last > 0 ? monthTotals[last - 1] : 0,
    average: monthTotals.reduce((sum, value) => sum + value, 0)
      / Math.max(monthKeys.length, 1),
    categories,
    top: categories.find((row) => row.current > 0) ?? null,
  };
}
// Pure plain-text builder (unit-tested by extraction): the same
// trend lines on screen, as copyable text. Nothing leaves the
// device; only a count of real copies is recorded.
function buildSplitInsightsText(insights, monthKeys, monthCount) {
  const COPY = INSIGHTS.copy ?? {};
  if (!insights.count) {
    return [COPY.heading ?? "",
      insightsFill(INSIGHTS.empty, { count: String(monthCount) })].join("\n");
  }
  const delta = insights.current - insights.previous;
  const deltaText = Math.abs(delta) < 0.005 ? INSIGHTS.deltaSame
    : insightsFill(delta > 0 ? INSIGHTS.deltaUp : INSIGHTS.deltaDown,
      { amount: money(delta) });
  const changeText = (row) => {
    const change = row.current - row.previous;
    return Math.abs(change) < 0.005 ? INSIGHTS.changeSame
      : insightsFill(change > 0 ? INSIGHTS.changeUp : INSIGHTS.changeDown,
        { amount: money(change) });
  };
  const lines = [COPY.heading ?? "",
    insightsFill(INSIGHTS.summaryLine, {
      month: reportMonthLabel(monthKeys[monthKeys.length - 1]),
      total: money(insights.current), delta: deltaText,
      prevMonth: reportMonthLabel(monthKeys[monthKeys.length - 2]) }),
    insightsFill(INSIGHTS.avgLine, {
      count: String(monthCount), amount: money(insights.average) })];
  if (insights.top) lines.push(insightsFill(INSIGHTS.topLine, {
    category: insights.top.category,
    amount: money(insights.top.current),
    pct: String(Math.round((insights.top.current / insights.current) * 100)) }));
  lines.push("", INSIGHTS.trendTitle ?? "",
    ...insights.categories.map((row) => insightsFill(
      INSIGHTS.categoryLine, { category: row.category,
        current: money(row.current), previous: money(row.previous),
        delta: changeText(row), average: money(row.average) })));
  return lines.join("\n");
}
function splitInsightsMonthKeys(monthCount) {
  const now = new Date();
  return Array.from({ length: monthCount }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (monthCount - 1 - i), 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}
document.addEventListener("click", async (event) => {
  if (event.target.id !== "splitInsightsCopy") return;
  const status = byId("splitInsightsCopyStatus");
  const monthCount = Math.max(2, Number(INSIGHTS.months) || 6);
  const monthKeys = splitInsightsMonthKeys(monthCount);
  const text = buildSplitInsightsText(
    buildSplitInsights(allExpenses(), monthKeys), monthKeys, monthCount);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (status) status.textContent = INSIGHTS.copy?.failed ?? "";
    return;
  }
  if (status) status.textContent = INSIGHTS.copy?.copied ?? "";
  if (supabase && userId) {
    void Promise.resolve(
      supabase.rpc(RPCS.recordSplitInsightsCopy)).catch(() => {});
  }
});
function renderSplitInsights() {
  const card = byId("splitInsightsCard");
  if (!card) return;
  card.hidden = !(splitSettings.enabled && splitSettings.insights);
  if (card.hidden) return;
  byId("splitInsightsTitle").textContent = INSIGHTS.title ?? "";
  byId("splitInsightsIntro").textContent = INSIGHTS.intro ?? "";
  const copyButton = byId("splitInsightsCopy");
  if (copyButton) {
    copyButton.hidden = !splitSettings.insightsCopy;
    copyButton.textContent = INSIGHTS.copy?.button ?? "";
  }
  const monthCount = Math.max(2, Number(INSIGHTS.months) || 6);
  const monthKeys = splitInsightsMonthKeys(monthCount);
  const insights = buildSplitInsights(allExpenses(), monthKeys);
  const body = byId("splitInsightsBody");
  if (!insights.count) {
    body.innerHTML = `<p class="split-empty">${escapeHtml(insightsFill(
      INSIGHTS.empty, { count: String(monthCount) }))}</p>`;
    return;
  }
  const delta = insights.current - insights.previous;
  const deltaText = Math.abs(delta) < 0.005 ? INSIGHTS.deltaSame
    : insightsFill(delta > 0 ? INSIGHTS.deltaUp : INSIGHTS.deltaDown,
      { amount: money(delta) });
  const changeText = (row) => {
    const change = row.current - row.previous;
    return Math.abs(change) < 0.005 ? INSIGHTS.changeSame
      : insightsFill(change > 0 ? INSIGHTS.changeUp : INSIGHTS.changeDown,
        { amount: money(change) });
  };
  body.innerHTML = `
    <p class="split-report-line">${escapeHtml(insightsFill(INSIGHTS.summaryLine, {
      month: reportMonthLabel(monthKeys[monthKeys.length - 1]),
      total: money(insights.current), delta: deltaText,
      prevMonth: reportMonthLabel(monthKeys[monthKeys.length - 2]) }))}</p>
    <p class="split-report-line">${escapeHtml(insightsFill(INSIGHTS.avgLine, {
      count: String(monthCount), amount: money(insights.average) }))}</p>
    ${insights.top ? `<p class="split-report-line">${escapeHtml(insightsFill(
      INSIGHTS.topLine, { category: insights.top.category,
        amount: money(insights.top.current),
        pct: String(Math.round((insights.top.current / insights.current) * 100)) }))}</p>` : ""}
    <h3 class="split-report-heading">${escapeHtml(INSIGHTS.trendTitle ?? "")}</h3>
    ${insights.categories.map((row) => `<p class="split-report-line">${escapeHtml(
      insightsFill(INSIGHTS.categoryLine, { category: row.category,
        current: money(row.current), previous: money(row.previous),
        delta: changeText(row), average: money(row.average) }))}</p>`).join("")}`;
  if (!splitInsightsRecorded && supabase && userId) {
    splitInsightsRecorded = true;
    void Promise.resolve(supabase.rpc(RPCS.recordSplitInsightsView,
      { p_categories: insights.categories.length })).catch(() => {});
  }
}

// --- Expense anomaly detector -----------------------------------------
// Your own possible duplicates and unusually large expenses
// (SPLIT.anomaly), worked out here from your own expense list
// only. Nothing is changed; viewing records counts only, once
// per visit; signed-out local expenses still show.
const ANOMALY = SPLIT.anomaly ?? {};
let splitAnomalyRecorded = false;
const anomalyFill = (template, values) => Object.entries(values)
  .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), template ?? "");
// Pure builder (unit-tested by extraction): own expenses in,
// duplicate groups (same normalised title + total, consecutive
// dates within the window) and large expenses (own share well
// above the median own share) out.
function buildSplitAnomalies(expenses) {
  const own = [];
  for (const expense of expenses) {
    const participants = [expense.paidBy, ...(expense.splitWith || [])];
    if (!participants.includes("me")) continue;
    const share = myShare(expense);
    const amount = Number(expense.amount);
    const date = String(expense.date || "").slice(0, 10);
    const title = String(expense.title || "").trim();
    if (!title || !Number.isFinite(amount) || amount <= 0
        || !Number.isFinite(share) || share <= 0
        || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    own.push({ title, amount, share, date,
      key: title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() });
  }
  const windowMs = Math.max(0, Number(ANOMALY.duplicateWindowDays) || 0)
    * 86400000;
  const byKey = new Map();
  for (const item of own) {
    const key = `${item.key}|${Math.round(item.amount * 100)}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(item);
  }
  const duplicates = [];
  for (const items of byKey.values()) {
    if (items.length < 2) continue;
    const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date));
    let cluster = [sorted[0]];
    const flush = () => {
      if (cluster.length >= 2) duplicates.push({
        title: cluster[0].title, amount: cluster[0].amount,
        count: cluster.length, dates: cluster.map((i) => i.date) });
    };
    for (const item of sorted.slice(1)) {
      const gap = Date.parse(item.date)
        - Date.parse(cluster[cluster.length - 1].date);
      if (gap <= windowMs) cluster.push(item);
      else { flush(); cluster = [item]; }
    }
    flush();
  }
  duplicates.sort((a, b) => b.count - a.count || b.amount - a.amount);
  const shares = own.map((i) => i.share).sort((a, b) => a - b);
  const median = shares.length
    ? (shares.length % 2
        ? shares[(shares.length - 1) / 2]
        : (shares[shares.length / 2 - 1] + shares[shares.length / 2]) / 2)
    : 0;
  const threshold = Math.max(Number(ANOMALY.largeMinAmount) || 0,
    (Number(ANOMALY.largeMultiplier) || 0) * median);
  const large = own.length >= (Number(ANOMALY.minExpensesForLarge) || 0)
      && median > 0
    ? own.filter((i) => i.share >= threshold && i.share > median)
        .sort((a, b) => b.share - a.share)
        .map((i) => ({ ...i, median, times: i.share / median }))
    : [];
  return { count: own.length, duplicates, large, median };
}
// Copy anomaly report (SPLIT.anomaly.copy): the same lines
// already on screen as plain text, clipboard only on this
// device; only counts of real copies, duplicate groups and
// large expenses in them are recorded, never names/amounts.
function buildSplitAnomalyText(result) {
  const lines = [ANOMALY.title ?? ""];
  if (!result.duplicates.length && !result.large.length) {
    lines.push(ANOMALY.empty ?? "");
    return lines.join("\n");
  }
  lines.push(anomalyFill(ANOMALY.summaryLine, {
    duplicates: String(result.duplicates.length),
    duplicateWord: result.duplicates.length === 1
      ? ANOMALY.duplicateSingular : ANOMALY.duplicatePlural,
    large: String(result.large.length),
    largeWord: result.large.length === 1
      ? ANOMALY.largeSingular : ANOMALY.largePlural }));
  if (result.duplicates.length) {
    lines.push("", ANOMALY.duplicateTitle ?? "",
      ...result.duplicates.map((row) => anomalyFill(
        ANOMALY.duplicateLine, { title: row.title,
          amount: money(row.amount), count: String(row.count),
          dates: row.dates.join(", ") })));
  }
  if (result.large.length) {
    lines.push("", ANOMALY.largeTitle ?? "",
      ...result.large.map((row) => anomalyFill(
        ANOMALY.largeLine, { title: row.title, date: row.date,
          share: money(row.share),
          times: String(Math.round(row.times * 10) / 10),
          median: money(row.median) })));
  }
  lines.push("", anomalyFill(ANOMALY.note, {
    days: String(ANOMALY.duplicateWindowDays ?? ""),
    multiplier: String(ANOMALY.largeMultiplier ?? ""),
    minAmount: money(Number(ANOMALY.largeMinAmount) || 0) }));
  return lines.join("\n");
}
document.addEventListener("click", async (event) => {
  if (event.target.id !== "splitAnomalyCopy") return;
  const status = byId("splitAnomalyCopyStatus");
  const result = buildSplitAnomalies(allExpenses());
  try {
    await navigator.clipboard.writeText(buildSplitAnomalyText(result));
  } catch {
    if (status) status.textContent = ANOMALY.copy?.failed ?? "";
    return;
  }
  if (status) status.textContent = ANOMALY.copy?.copied ?? "";
  if (supabase && userId) {
    void Promise.resolve(supabase.rpc(RPCS.recordSplitAnomalyCopy,
      { p_duplicates: result.duplicates.length,
        p_large: result.large.length })).catch(() => {});
  }
});
function renderSplitAnomaly() {
  const card = byId("splitAnomalyCard");
  if (!card) return;
  card.hidden = !(splitSettings.enabled && splitSettings.anomaly);
  if (card.hidden) return;
  byId("splitAnomalyTitle").textContent = ANOMALY.title ?? "";
  byId("splitAnomalyIntro").textContent = ANOMALY.intro ?? "";
  const copyButton = byId("splitAnomalyCopy");
  if (copyButton) {
    copyButton.hidden = !splitSettings.anomalyCopy;
    copyButton.textContent = ANOMALY.copy?.button ?? "";
  }
  const result = buildSplitAnomalies(allExpenses());
  const body = byId("splitAnomalyBody");
  if (!result.duplicates.length && !result.large.length) {
    body.innerHTML = `<p class="split-empty">${escapeHtml(ANOMALY.empty ?? "")}</p>`;
  } else {
    body.innerHTML = `
    <p class="split-report-line">${escapeHtml(anomalyFill(ANOMALY.summaryLine, {
      duplicates: String(result.duplicates.length),
      duplicateWord: result.duplicates.length === 1
        ? ANOMALY.duplicateSingular : ANOMALY.duplicatePlural,
      large: String(result.large.length),
      largeWord: result.large.length === 1
        ? ANOMALY.largeSingular : ANOMALY.largePlural }))}</p>
    ${result.duplicates.length ? `<h3 class="split-report-heading">${escapeHtml(ANOMALY.duplicateTitle ?? "")}</h3>
    ${result.duplicates.map((row) => `<p class="split-report-line">${escapeHtml(
      anomalyFill(ANOMALY.duplicateLine, { title: row.title,
        amount: money(row.amount), count: String(row.count),
        dates: row.dates.join(", ") }))}</p>`).join("")}` : ""}
    ${result.large.length ? `<h3 class="split-report-heading">${escapeHtml(ANOMALY.largeTitle ?? "")}</h3>
    ${result.large.map((row) => `<p class="split-report-line">${escapeHtml(
      anomalyFill(ANOMALY.largeLine, { title: row.title, date: row.date,
        share: money(row.share),
        times: String(Math.round(row.times * 10) / 10),
        median: money(row.median) }))}</p>`).join("")}` : ""}
    <p class="split-empty">${escapeHtml(anomalyFill(ANOMALY.note, {
      days: String(ANOMALY.duplicateWindowDays ?? ""),
      multiplier: String(ANOMALY.largeMultiplier ?? ""),
      minAmount: money(Number(ANOMALY.largeMinAmount) || 0) }))}</p>`;
  }
  if (!splitAnomalyRecorded && supabase && userId) {
    splitAnomalyRecorded = true;
    void Promise.resolve(supabase.rpc(RPCS.recordSplitAnomalyView,
      { p_duplicates: result.duplicates.length,
        p_large: result.large.length })).catch(() => {});
  }
}

// --- Uneven split inputs (SPLIT.uneven) -------------------------------
// Custom amount per participant; must add up to the total (cents).
const unevenTyped = new Map();
const fillUneven = (text, values) => Object.entries(values)
  .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), text ?? "");
const unevenName = (id) => id === "me" ? SPLIT_SEARCH.youLabel
  : data.friends.find((friend) => friend.id === id)?.name || "Someone";
function mainParticipants() {
  const paidBy = byId("expensePaidBy")?.value || "me";
  const splitWith = [...document.querySelectorAll("#expenseSplitWith input:checked")]
    .map((input) => input.value).filter((id) => id !== paidBy);
  if (paidBy !== "me" && !splitWith.includes("me")) splitWith.push("me");
  return [paidBy, ...splitWith];
}
function unevenTotalText(entered, total) {
  const left = Math.round((total - entered) * 100) / 100;
  const template = left === 0 ? UNEVEN.totalDoneLine
    : left > 0 ? UNEVEN.totalLine : UNEVEN.totalOverLine;
  return fillUneven(template, { entered: money(entered),
    total: money(total), left: money(left), over: money(-left) });
}
// Equalise (UNEVEN.equalise): equal shares in paise, odd paise
// spread one each so the amounts still add up exactly.
const EQUALISE = UNEVEN.equalise ?? {};
function equalShares(amount, count) {
  const cents = Math.round(amount * 100);
  const base = Math.floor(cents / count);
  const extra = cents - base * count;
  return Array.from({ length: count },
    (_, i) => String((base + (i < extra ? 1 : 0)) / 100));
}
function recordEqualise() {
  if (!splitSettings.unevenEqualise) return;
  void supabase.rpc(RPCS.recordSplitUnevenEqualise).then(() => {}, () => {});
}
function renderUneven() {
  const wrap = byId("expenseUnevenWrap");
  const box = byId("expenseUnevenBox");
  if (!wrap || !box) return;
  wrap.hidden = !splitSettings.uneven;
  byId("expenseUnevenLabel").textContent = UNEVEN.label;
  byId("expenseUnevenIntro").textContent = UNEVEN.intro;
  const on = splitSettings.uneven && byId("expenseUneven").checked;
  box.hidden = !on;
  if (!on) return;
  document.querySelectorAll("[data-uneven-input]").forEach((input) =>
    unevenTyped.set(input.dataset.unevenInput, input.value));
  const participants = mainParticipants();
  const amount = Number(byId("expenseAmount").value) || 0;
  const equal = participants.length && amount > 0
    ? String(Math.round((amount / participants.length) * 100) / 100) : "";
  byId("expenseUnevenInputs").innerHTML = participants.map((id) =>
    `<label>${escapeHtml(fillUneven(UNEVEN.amountLabel, { name: unevenName(id) }))}` +
    `<input type="number" min="0" step="0.01" data-uneven-input="${escapeHtml(id)}" ` +
    `value="${escapeHtml(unevenTyped.get(id) ?? equal)}"></label>`).join("");
  const entered = participants.reduce((sum, id) =>
    sum + (Number(unevenTyped.get(id) ?? equal) || 0), 0);
  byId("expenseUnevenTotal").textContent = participants.length < 2
    ? UNEVEN.needPeople : unevenTotalText(entered, amount);
  const equaliseBtn = byId("expenseEqualise");
  if (equaliseBtn) {
    equaliseBtn.textContent = EQUALISE.label ?? "";
    equaliseBtn.hidden = !splitSettings.unevenEqualise;
  }
}
// Read + validate custom amounts; null when they do not add up.
function readUnevenShares(entries, amount) {
  const shares = {};
  let cents = 0;
  for (const [id, raw] of entries) {
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < 0) return null;
    shares[id] = Math.round(value * 100) / 100;
    cents += Math.round(value * 100);
  }
  return cents === Math.round(amount * 100) ? shares : null;
}
const unevenLine = (expense, nameOf) => expense.shares
  ? fillUneven(UNEVEN.line, { items: [expense.paidBy, ...expense.splitWith]
      .map((id) => fillUneven(UNEVEN.item,
        { name: nameOf(id), amount: money(shareOf(expense, id)) }))
      .join(UNEVEN.joiner) }) : "";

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
          ${splitSettings.copyBalance ? `<button type="button" class="split-text-btn" data-copy-balance="${friend.id}">${escapeHtml(COPY_BALANCE.label ?? "")}</button>` : ""}
          </div>
        </div>`;
      }).join("")
    : `<p class="split-empty">All settled up. Add a shared expense and who owes whom shows up here.</p>`;
  currentBalanceRows = balanceRows;
  renderRecurringFormOptions();
  const shareButton = byId("splitShareSettle");
  if (shareButton) shareButton.hidden = !(splitSettings.share && balanceRows.length);
  renderIouAging(balanceRows);
  renderSettleHistory();
  renderSplitExport();
  renderSplitReport();
  renderSplitInsights();
  renderSplitAnomaly();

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
  renderUneven();

  // Category totals (this month, my share)
  const byCategory = new Map();
  monthExpenses.forEach((expense) =>
    byCategory.set(expense.category, (byCategory.get(expense.category) || 0) + myShare(expense)));
  byId("splitCategoryTotals").innerHTML = [...byCategory.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, total]) => `<span class="split-chip">${escapeHtml(category)} · ${money(total)}</span>`)
    .join("");
  renderBudgets(byCategory);
  renderGoals();

  // Expense list
  const friendName = (id) =>
    id === "me" ? "You" : id.startsWith("name:") ? id.slice(5) : data.friends.find((f) => f.id === id)?.name || "Someone";
  const groupName = (id) => data.groups.find((g) => g.id === id)?.name;
  // Expense search/filter (SPLIT_SEARCH): plain-text search plus
  // person/category filters over own expenses, on this device only.
  const searchTools = byId("splitSearchTools");
  const searchInput = byId("splitExpenseSearch");
  const personFilter = byId("splitPersonFilter");
  const categoryFilter = byId("splitCategoryFilter");
  const searchClear = byId("splitSearchClear");
  const searchCount = byId("splitSearchCount");
  const everyone = allExpenses();
  if (searchTools) {
    searchTools.hidden = !splitSettings.search;
    searchInput.placeholder = SPLIT_SEARCH.searchPlaceholder;
    searchInput.setAttribute("aria-label", SPLIT_SEARCH.searchLabel);
    personFilter.setAttribute("aria-label", SPLIT_SEARCH.personLabel);
    categoryFilter.setAttribute("aria-label", SPLIT_SEARCH.categoryLabel);
    searchClear.textContent = SPLIT_SEARCH.clearLabel;
    const personValue = personFilter.value;
    const people = [...new Map(everyone.flatMap((expense) =>
      [expense.paidBy, ...(expense.splitWith || [])])
      .filter(Boolean).map((id) => [id, id === "me" ? SPLIT_SEARCH.youLabel : friendName(id)])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1]));
    personFilter.innerHTML = `<option value="">${escapeHtml(SPLIT_SEARCH.allPeople)}</option>` +
      people.map(([id, label]) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join("");
    personFilter.value = people.some(([id]) => id === personValue) ? personValue : "";
    const categoryValue = categoryFilter.value;
    const categories = [...new Set(everyone.map((expense) => expense.category).filter(Boolean))].sort();
    categoryFilter.innerHTML = `<option value="">${escapeHtml(SPLIT_SEARCH.allCategories)}</option>` +
      categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
    categoryFilter.value = categories.includes(categoryValue) ? categoryValue : "";
  }
  const query = splitSettings.search ? (searchInput?.value || "").trim().toLowerCase() : "";
  const personWanted = splitSettings.search ? (personFilter?.value || "") : "";
  const categoryWanted = splitSettings.search ? (categoryFilter?.value || "") : "";
  const searching = Boolean(query || personWanted || categoryWanted);
  if (searchClear) searchClear.hidden = !searching;
  const visible = everyone.filter((expense) => {
    if (filter.value && expense.groupId !== filter.value) return false;
    if (personWanted && expense.paidBy !== personWanted
        && !(expense.splitWith || []).includes(personWanted)) return false;
    if (categoryWanted && expense.category !== categoryWanted) return false;
    if (!query) return true;
    const haystack = [expense.title, expense.category, friendName(expense.paidBy),
      ...(expense.splitWith || []).map((id) => friendName(id)),
      groupName(expense.groupId) || expense.groupName || ""]
      .join(" ").toLowerCase();
    return query.split(/\s+/).every((word) => haystack.includes(word));
  });
  if (searchCount) {
    searchCount.textContent = searching
      ? SPLIT_SEARCH.showing.replace("{shown}", String(visible.length))
          .replace("{total}", String(everyone.length))
      : "";
  }
  byId("splitExpenseList").innerHTML = visible.length
    ? visible.map((expense) => `
      <div class="split-expense-row">
        <div>
          <strong>${escapeHtml(expense.title)}</strong>
          <small>${escapeHtml(expense.category)} · ${expense.date} · paid by ${escapeHtml(friendName(expense.paidBy))}${
            expense.splitWith.length ? ` · split with ${expense.splitWith.map((id) => escapeHtml(friendName(id))).join(", ")}` : ""
          }${groupName(expense.groupId) || expense.groupName ? ` · ${escapeHtml(groupName(expense.groupId) || expense.groupName)}` : ""}${expense.recurring ? " · monthly" : ""}${expense.shared ? " · shared" : ""}</small>
          ${expense.shares ? `<small>${escapeHtml(unevenLine(expense, friendName))}</small>` : ""}
          ${receiptHtml(receiptKindOf(expense), expense.id)}
        </div>
        <span>${money(expense.amount)}</span>
        ${splitSettings.duplicate && !expense.groupExpense
          ? `<button type="button" class="split-text-btn" data-duplicate-expense="${expense.id}">${escapeHtml(DUPLICATE.label ?? "")}</button>` : ""}
        ${!expense.groupExpense || expense.createdBy === userId || expense.paidBy === "me"
          ? `<button type="button" class="split-delete-btn" data-delete-expense="${expense.id}" aria-label="Delete ${escapeHtml(expense.title)}">&times;</button>` : ""}
      </div>`).join("")
    : `<p class="split-empty">${searching ? escapeHtml(SPLIT_SEARCH.noMatches) : "Nothing here yet — your first expense takes five seconds."}</p>`;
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
  let shares = null;
  if (splitSettings.uneven && byId("expenseUneven")?.checked) {
    if (splitWith.length < 1) { message.textContent = UNEVEN.needPeople; return; }
    shares = readUnevenShares([paidBy, ...splitWith].map((id) =>
      [id, document.querySelector(`[data-uneven-input="${CSS.escape(id)}"]`)?.value ?? ""]), amount);
    if (!shares) { message.textContent = UNEVEN.invalid; return; }
  }
  const linkedInvolved = isLinked(paidBy) || splitWith.some(isLinked);
  if (linkedInvolved && splitSettings.shared && supabase && userId && !byId("expenseRecurring").checked) {
    const people = [paidBy, ...splitWith].map(personPayload);
    const { error } = await supabase.from(TABLES.splitSharedExpenses).insert({
      shares: shares ? sharedShares(shares) : null,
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
      unevenTyped.clear();
      event.target.reset();
      message.textContent = "Added — now visible on everyone's account.";
      await loadShared();
      return;
    }
    console.warn("Shared expense could not be saved; keeping it local.", error);
    message.textContent = "Shared saving unavailable, so this was kept on your account only.";
  }
  data.expenses.unshift({
    shares,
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
  if (shares && supabase && userId) {
    void supabase.rpc(RPCS.recordSplitUnevenExpense).then(() => {}, () => {});
  }
  unevenTyped.clear();
  event.target.reset();
  message.textContent = splitWith.length ? "Added and split." : "Added.";
  render();
});

byId("expenseUneven")?.addEventListener("change", renderUneven);
byId("expensePaidBy")?.addEventListener("change", renderUneven);
byId("expenseSplitWith")?.addEventListener("change", renderUneven);
byId("expenseAmount")?.addEventListener("input", () => {
  if (!byId("expenseUneven")?.checked) return;
  const participants = mainParticipants();
  const entered = participants.reduce((sum, id) => sum +
    (Number(document.querySelector(
      `[data-uneven-input="${CSS.escape(id)}"]`)?.value) || 0), 0);
  byId("expenseUnevenTotal").textContent = participants.length < 2
    ? UNEVEN.needPeople
    : unevenTotalText(entered, Number(byId("expenseAmount").value) || 0);
});
byId("expenseUnevenInputs")?.addEventListener("input", (event) => {
  unevenTyped.set(event.target.dataset.unevenInput, event.target.value);
  byId("expenseAmount").dispatchEvent(new Event("input"));
});
byId("expenseEqualise")?.addEventListener("click", () => {
  const participants = mainParticipants();
  const amount = Number(byId("expenseAmount").value) || 0;
  if (participants.length < 2 || amount <= 0) {
    byId("expenseUnevenTotal").textContent = participants.length < 2
      ? UNEVEN.needPeople : UNEVEN.invalid;
    return;
  }
  equalShares(amount, participants.length).forEach((value, i) => {
    unevenTyped.set(participants[i], value);
    const input = document.querySelector(
      `[data-uneven-input="${CSS.escape(participants[i])}"]`);
    if (input) input.value = value;
  });
  byId("expenseUnevenTotal").textContent =
    `${unevenTotalText(amount, amount)} ${EQUALISE.doneText ?? ""}`.trim();
  recordEqualise();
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

// Settled search/filter use counts once (count-only, never the text).
let splitSearchRecordTimer = null;
const recordSplitSearch = () => {
  clearTimeout(splitSearchRecordTimer);
  splitSearchRecordTimer = setTimeout(() => {
    if (supabase && userId && splitSettings.search) {
      void supabase.rpc(RPCS.recordSplitExpenseSearch).then(() => {}, () => {});
    }
  }, SPLIT_SEARCH.debounceMs);
};
byId("splitExpenseSearch")?.addEventListener("input", () => { render(); recordSplitSearch(); });
byId("splitPersonFilter")?.addEventListener("change", () => { render(); recordSplitSearch(); });
byId("splitCategoryFilter")?.addEventListener("change", () => { render(); recordSplitSearch(); });
byId("splitSearchClear")?.addEventListener("click", () => {
  byId("splitExpenseSearch").value = "";
  byId("splitPersonFilter").value = "";
  byId("splitCategoryFilter").value = "";
  render();
});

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
  const copyBalanceButton = event.target.closest("[data-copy-balance]");
  if (copyBalanceButton && splitSettings.copyBalance) {
    const friend = data.friends.find((item) => item.id === copyBalanceButton.dataset.copyBalance);
    const value = friend ? computeBalances().get(friend.id) || 0 : 0;
    if (friend && Math.abs(value) > 0.005) {
      const name = friend.username ? `@${friend.username}` : friend.name;
      const text = (value > 0 ? COPY_BALANCE.owesYouLine : COPY_BALANCE.youOweLine)
        .replace("{name}", name).replace("{amount}", money(Math.abs(value)));
      try {
        await navigator.clipboard.writeText(text);
        copyBalanceButton.textContent = COPY_BALANCE.copiedLabel ?? "";
        // Count only (never names or amounts); fire-and-forget.
        if (supabase && userId) void supabase.rpc(RPCS.recordSplitCopyBalance).then(() => {}, () => {});
      } catch {
        copyBalanceButton.textContent = COPY_BALANCE.failedLabel ?? "";
      }
      setTimeout(() => { copyBalanceButton.textContent = COPY_BALANCE.label ?? ""; }, COPY_BALANCE.feedbackMs);
    }
    return;
  }
  const duplicateId = event.target.closest("[data-duplicate-expense]")?.dataset.duplicateExpense;
  if (duplicateId && splitSettings.duplicate) {
    const expense = allExpenses().find((item) => item.id === duplicateId);
    if (expense) {
      byId("expenseTitle").value = expense.title ?? "";
      byId("expenseAmount").value = expense.amount ?? "";
      const category = byId("expenseCategory");
      if ([...category.options].some((o) => o.value === expense.category)) category.value = expense.category;
      const paidBy = byId("expensePaidBy");
      if ([...paidBy.options].some((o) => o.value === expense.paidBy)) paidBy.value = expense.paidBy;
      const wanted = new Set(expense.splitWith || []);
      document.querySelectorAll("#expenseSplitWith input").forEach((input) => { input.checked = wanted.has(input.value); });
      const group = byId("expenseGroup");
      if (expense.groupId && [...group.options].some((o) => o.value === expense.groupId)) group.value = expense.groupId;
      else group.value = "";
      byId("expenseRecurring").checked = Boolean(expense.recurring);
      const unevenBox = byId("expenseUneven");
      if (unevenBox) {
        unevenBox.checked = Boolean(expense.shares && splitSettings.uneven);
        unevenTyped.clear();
        if (expense.shares) Object.entries(expense.shares).forEach(([id, value]) => unevenTyped.set(id, String(value)));
        renderUneven();
      }
      byId("splitFormMessage").textContent = DUPLICATE.doneText ?? "";
      byId("splitExpenseForm")?.scrollIntoView({ behavior: "smooth", block: "start" });
      byId("expenseTitle")?.focus({ preventScroll: true });
      if (supabase && userId) void supabase.rpc(RPCS.recordSplitDuplicate).then(() => {}, () => {});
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
      if (!error) { await cleanupOwnReceipts("group", deleteId); await loadSplitGroups(); return; }
      console.warn("Group expense could not be deleted.", error);
      return;
    }
    const sharedExpense = sharedExpenses.find((expense) => expense.id === deleteId);
    if (sharedExpense && supabase && userId) {
      if (sharedExpense.createdBy === userId) {
        const { error } = await supabase.from(TABLES.splitSharedExpenses).delete().eq("id", deleteId);
        if (!error) {
          await cleanupOwnReceipts("shared", deleteId);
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
    await cleanupOwnReceipts("local", deleteId);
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

// Receipt attach/view/remove (plain-text buttons on expense rows).
document.addEventListener("click", async (event) => {
  const attach = event.target.closest("[data-receipt-attach]")?.dataset.receiptAttach;
  const viewId = event.target.closest("[data-receipt-view]")?.dataset.receiptView;
  const removeId = event.target.closest("[data-receipt-remove]")?.dataset.receiptRemove;
  if (!attach && !viewId && !removeId) return;
  if (!supabase || !userId) { setReceiptStatus(RECEIPTS.signedOut); return; }
  if (attach) {
    if (!splitSettings.receipts) { setReceiptStatus(RECEIPTS.off); return; }
    const splitAt = attach.indexOf(":");
    pendingReceipt = { kind: attach.slice(0, splitAt), expenseId: attach.slice(splitAt + 1) };
    const input = byId("splitReceiptInput");
    if (input) { input.accept = RECEIPTS.accept; input.value = ""; input.click(); }
    return;
  }
  const receipt = splitReceipts.find((r) => String(r.id) === String(viewId || removeId));
  if (!receipt) return;
  if (viewId) {
    const opened = window.open("", "_blank");
    try {
      const { data, error } = await supabase.storage
        .from(BUCKETS.splitReceipts)
        .createSignedUrl(receipt.path, RECEIPTS.signedUrlTtlSeconds);
      if (error || !data?.signedUrl) throw error || new Error("no url");
      void supabase.rpc(RPCS.recordSplitReceiptView, { p_id: receipt.id })
        .then(() => {}, () => {});
      if (opened) opened.location.href = data.signedUrl;
      else window.open(data.signedUrl, "_blank");
    } catch (error) {
      opened?.close();
      console.warn("Receipt could not be opened.", error);
      setReceiptStatus(RECEIPTS.viewFailed);
    }
    return;
  }
  if (!window.confirm(`${RECEIPTS.removeLabel}?`)) return;
  try {
    await removeReceipt(receipt);
    setReceiptStatus(RECEIPTS.removed);
    render();
    renderSplitGroups();
  } catch (error) {
    console.warn("Receipt could not be removed.", error);
    setReceiptStatus(RECEIPTS.removeFailed);
  }
});
byId("splitReceiptInput")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  const pending = pendingReceipt;
  pendingReceipt = null;
  if (!file || !pending || !supabase || !userId) return;
  if (!RECEIPTS.mimeTypes.includes(file.type) || file.size > RECEIPTS.maxBytes) {
    setReceiptStatus(RECEIPTS.tooLarge);
    return;
  }
  setReceiptStatus(RECEIPTS.attachingLabel);
  const path = `${userId}/${uid()}.${RECEIPTS.extensions[file.type]}`;
  try {
    const { error: uploadError } = await supabase.storage
      .from(BUCKETS.splitReceipts)
      .upload(path, file, { contentType: file.type, upsert: false });
    if (uploadError) throw uploadError;
    const { error } = await supabase.rpc(RPCS.attachSplitReceipt, {
      p_kind: pending.kind, p_expense_id: pending.expenseId, p_path: path });
    if (error) {
      await supabase.storage.from(BUCKETS.splitReceipts).remove([path]);
      throw error;
    }
    setReceiptStatus(RECEIPTS.attached);
    await loadReceipts();
  } catch (error) {
    console.warn("Receipt could not be attached.", error);
    setReceiptStatus(RECEIPTS.failed);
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
const SGT = SPLIT_GROUPS.templates.labels;
const SGB = SPLIT_GROUPS.budgets;
const SGP = SPLIT_GROUPS.presets ?? {};
const SGCS = SPLIT_GROUPS.copySummary ?? {};
const SGSO = SPLIT_GROUPS.settleOptimizer ?? {};
const SGSOC = SGSO.copy ?? {};
const SGA = SPLIT_GROUPS.activity ?? {};
const SGAC = SGA.copy ?? {};
const SGSH = SPLIT_GROUPS.shopping ?? {};
const SGSD = SPLIT_GROUPS.settlementDay ?? {};
let settlementDays = [];
let settlementDaysLoaded = false;
let settlementDaysFailed = false;
// Group settlement day (v591 BIG) pure helpers (unit-
// tested by extraction): snapshot lines in integer
// paise from the existing settle plan, and each line's
// honest state (a closed settlement's unconfirmed
// lines stay outstanding, never silently settled).
function settlementLinesFromPlan(transfers) {
  return (transfers ?? [])
    .map((t) => ({ from: t.from, to: t.to,
      amountPaise: Math.round(Number(t.amount) * 100) }))
    .filter((line) => line.from && line.to
      && line.from !== line.to && line.amountPaise >= 1);
}
const settlementHistoryFilters = new Map();
// Settlement history status filter (v592 SMALL) pure
// helpers (unit-tested by extraction): a settlement is
// open, closed (every line confirmed) or outstanding
// (closed with unconfirmed lines kept honest).
function settlementHistoryStatus(settlement) {
  if (!settlement || settlement.status === "open")
    return "open";
  return (settlement.lines ?? []).some(
    (line) => line.state !== "confirmed")
    ? "outstanding" : "closed";
}
function filterSettlementHistory(settlements, filter) {
  if (!filter || filter === "all")
    return settlements ?? [];
  return (settlements ?? []).filter(
    (item) => settlementHistoryStatus(item) === filter);
}
function settlementLineState(line, settlement) {
  if (line.state === "confirmed") return "confirmed";
  if (settlement?.status === "closed")
    return "outstanding";
  return line.state === "paid" ? "paid" : "pending";
}
function settlementDayHtml(group, readOnly, transfers,
    usernameOf) {
  const head = `<h4>${escapeHtml(SGSD.title ?? "")}</h4>`
    + `<p class="split-empty">${escapeHtml(SGSD.intro ?? "")}</p>`;
  if (!settlementDaysLoaded)
    return head + `<p class="split-empty">${escapeHtml(SGSD.loading ?? "")}</p>`;
  if (settlementDaysFailed)
    return head + `<p class="split-empty">${escapeHtml(SGSD.unavailable ?? "")}</p>`;
  const mine = settlementDays
    .filter((item) => item.groupId === group.id);
  const open = mine.find((item) => item.status === "open");
  const history = mine.filter((item) => item.status !== "open");
  const isCreator = group.createdBy === userId;
  const dayText = (value) =>
    String(value ?? "").slice(0, 10);
  const headLine = (item) => item.kind === "monthly"
    ? sgFill(SGSD.monthlyLine ?? "", {
        day: item.monthlyDay,
        date: dayText(item.settlementDate),
        username: escapeHtml(item.createdByUsername
          || usernameOf(item.createdBy)) })
    : sgFill(SGSD.oneOffLine ?? "", {
        date: dayText(item.settlementDate),
        username: escapeHtml(item.createdByUsername
          || usernameOf(item.createdBy)) });
  const lineRows = (item) => (item.lines ?? [])
    .map((line) => {
      const state = settlementLineState(line, item);
      const note = state === "confirmed"
        ? (SGSD.confirmedLine ?? "")
        : state === "outstanding"
          ? (SGSD.outstandingLine ?? "")
          : state === "paid"
            ? sgFill(SGSD.paidLine ?? "", {
                username: escapeHtml(line.toUsername
                  || usernameOf(line.toUser)) })
            : (SGSD.pendingLine ?? "");
      const action = readOnly || item.status !== "open"
        ? ""
        : state === "pending" && line.fromUser === userId
          ? `<button type="button" class="split-group-action" data-sgsd-paid="${line.id}">${escapeHtml(SGSD.markPaid ?? "")}</button>`
          : state === "paid" && line.toUser === userId
            ? `<button type="button" class="split-group-action" data-sgsd-confirm="${line.id}">${escapeHtml(SGSD.confirm ?? "")}</button>`
            : "";
      return `<div class="split-balance-row"><div>`
        + `<strong>${sgFill(SGSD.line ?? "", {
            from: escapeHtml(line.fromUsername
              || usernameOf(line.fromUser)),
            to: escapeHtml(line.toUsername
              || usernameOf(line.toUser)),
            amount: money(Number(line.amountPaise) / 100) })}</strong>`
        + `<small>${escapeHtml(note)}</small>`
        + (action
          ? `<span class="split-chip-list">${action}</span>`
          : "")
        + `</div></div>`;
    }).join("");
  let body = "";
  if (!splitSettings.groupSettlementDay)
    body += `<p class="split-empty">${escapeHtml(SGSD.off ?? "")}</p>`;
  const historyFilterCfg = SGSD.historyFilter ?? {};
  const historyFilterOn =
    splitSettings.groupSettlementDay
    && splitSettings.groupSettlementHistoryFilter;
  const historyFilter = historyFilterOn
    ? (settlementHistoryFilters.get(group.id) ?? "all")
    : "all";
  if (historyFilterOn && mine.length) {
    body += `<p class="split-chip-list" aria-label="${escapeHtml(historyFilterCfg.label ?? "")}">`
      + (historyFilterCfg.options ?? []).map(([id, label]) =>
          `<button type="button" class="split-group-action" data-sgsd-history-filter="${group.id}:${escapeHtml(id)}" aria-pressed="${String(historyFilter === id)}">${escapeHtml(historyFilter === id ? `${label} \u2713` : label)}</button>`).join("")
      + `</p>`;
  }
  if (historyFilter !== "all") {
    const visible = filterSettlementHistory(
      mine, historyFilter);
    if (!visible.length) {
      body += `<p class="split-empty">${escapeHtml(historyFilterCfg.empty?.[historyFilter] ?? "")}</p>`;
    }
    for (const item of visible) {
      body += `<p class="split-empty"><strong>${escapeHtml(item.status === "open" ? (SGSD.openTitle ?? "") : (SGSD.historyTitle ?? ""))}</strong></p>`
        + `<p class="split-empty">${headLine(item)}</p>`
        + (item.status === "open" ? ""
          : `<p class="split-empty">${escapeHtml(sgFill(
              item.closeReason === "all_confirmed"
                ? (SGSD.closedAllLine ?? "")
                : (SGSD.closedOrganiserLine ?? ""),
              { date: dayText(item.closedAt) }))}</p>`)
        + lineRows(item)
        + (!readOnly && isCreator && item.status === "open"
          ? `<p class="split-empty"><button type="button" class="split-group-action" data-sgsd-close="${item.id}">${escapeHtml(SGSD.close ?? "")}</button></p>`
          : "");
    }
    return head + body;
  }
  if (open) {
    body += `<p class="split-empty"><strong>${escapeHtml(SGSD.openTitle ?? "")}</strong></p>`
      + `<p class="split-empty">${headLine(open)}</p>`
      + lineRows(open)
      + (!readOnly && isCreator
        ? `<p class="split-empty"><button type="button" class="split-group-action" data-sgsd-close="${open.id}">${escapeHtml(SGSD.close ?? "")}</button></p>`
        : "");
  } else if (splitSettings.groupSettlementDay
      && !readOnly && isCreator) {
    body += transfers.length
      ? `<form onsubmit="return false" class="split-group-expense-form" data-sgsd-create="${group.id}">`
        + `<div class="split-form-row">`
        + `<label>${escapeHtml(SGSD.kindLabel ?? "")}<select id="sgsdKind-${group.id}">`
        + (SGSD.kinds ?? []).map(([id, label]) =>
            `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join("")
        + `</select></label>`
        + `<label>${escapeHtml(SGSD.monthlyDayLabel ?? "")}<input id="sgsdDay-${group.id}" type="number" min="${SGSD.minMonthlyDay ?? 1}" max="${SGSD.maxMonthlyDay ?? 28}" value="${SGSD.defaultMonthlyDay ?? 1}"></label></div>`
        + `<div class="split-form-row"><label>${escapeHtml(SGSD.dateLabel ?? "")}<input id="sgsdDate-${group.id}" type="date"></label></div>`
        + transfers.map((t) =>
            `<p class="split-empty">${sgFill(SGSD.line ?? "", {
              from: escapeHtml(usernameOf(t.from)),
              to: escapeHtml(usernameOf(t.to)),
              amount: money(t.amount) })}</p>`).join("")
        + `<button type="submit" class="split-primary-btn">${escapeHtml(SGSD.create ?? "")}</button></form>`
      : `<p class="split-empty">${escapeHtml(SGSD.settledEmpty ?? "")}</p>`;
  } else if (!mine.length) {
    body += `<p class="split-empty">${escapeHtml(
      splitSettings.groupSettlementDay && !isCreator
        ? (SGSD.creatorOnly ?? "") : (SGSD.empty ?? ""))}</p>`;
  }
  if (history.length) {
    body += `<p class="split-empty"><strong>${escapeHtml(SGSD.historyTitle ?? "")}</strong></p>`
      + history.map((item) =>
          `<p class="split-empty">${headLine(item)}</p>`
          + `<p class="split-empty">${escapeHtml(sgFill(
              item.closeReason === "all_confirmed"
                ? (SGSD.closedAllLine ?? "")
                : (SGSD.closedOrganiserLine ?? ""),
              { date: dayText(item.closedAt) }))}</p>`
          + lineRows(item)).join("");
  }
  return head + body;
}
const SGEA = SPLIT_GROUPS.expenseApprovals ?? {};
let expenseProposals = [];
let expenseApprovalModes = new Map();
let expenseApprovalsLoaded = false;
let expenseApprovalsFailed = false;
const editingProposals = new Map();
// Group expense approvals (v598 BIG) pure helpers (unit-
// tested by extraction): only an approved proposal ever
// counts towards balances (it becomes a real expense);
// pending/rejected/withdrawn never do. The proposer can
// never decide their own proposal.
function proposalAffectsBalances(item) {
  return item?.status === "approved";
}
function canDecideProposal(item, me) {
  return item?.status === "pending"
    && Boolean(me) && item.proposerId !== me;
}
function splitProposals(items) {
  const pending = [], history = [];
  for (const item of items ?? []) {
    (item.status === "pending" ? pending : history)
      .push(item);
  }
  return { pending, history };
}
// Approval status filter (v599 SMALL) pure helper
// (unit-tested by extraction): All keeps everything,
// a status keeps only that status.
function filterProposalsByStatus(items, status) {
  if (!status || status === "all") return [...(items ?? [])];
  return (items ?? []).filter(
    (item) => item.status === status);
}
const approvalStatusFilters = new Map();
function effectiveApprovalMode(mode, featureOn) {
  return Boolean(mode) && featureOn !== false;
}
function approvalModeOf(group) {
  return expenseApprovalModes.get(group.id) === true;
}
function expenseApprovalsHtml(group, readOnly, usernameOf) {
  const head = `<h4>${escapeHtml(SGEA.title ?? "")}</h4>`
    + `<p class="split-empty">${escapeHtml(SGEA.intro ?? "")}</p>`;
  if (!expenseApprovalsLoaded)
    return head + `<p class="split-empty">${escapeHtml(SGEA.loading ?? "")}</p>`;
  if (expenseApprovalsFailed)
    return head + `<p class="split-empty">${escapeHtml(SGEA.unavailable ?? "")}</p>`;
  const mode = approvalModeOf(group);
  const featureOn = splitSettings.groupExpenseApprovals;
  const isCreator = group.createdBy === userId;
  const mine = expenseProposals
    .filter((item) => item.groupId === group.id);
  const { pending, history } = splitProposals(mine);
  let body = "";
  if (!featureOn)
    body += `<p class="split-empty">${escapeHtml(SGEA.off ?? "")}</p>`;
  body += `<p class="split-empty">${escapeHtml(
    effectiveApprovalMode(mode, featureOn)
      ? (SGEA.modeOnLine ?? "") : (SGEA.modeOffLine ?? ""))}</p>`;
  if (!readOnly && featureOn) {
    body += isCreator
      ? `<p class="split-empty"><button type="button" class="split-group-action" data-sgea-mode="${group.id}:${mode ? "0" : "1"}">${escapeHtml(mode ? (SGEA.turnOff ?? "") : (SGEA.turnOn ?? ""))}</button></p>`
      : `<p class="split-empty">${escapeHtml(SGEA.creatorOnlyMode ?? "")}</p>`;
  }
  const row = (item) => {
    const meta = [
      escapeHtml(item.category || "Other"),
      sgFill(SGEA.proposedByLine ?? "", {
        username: escapeHtml(item.proposerUsername
          || usernameOf(item.proposerId)),
        payer: escapeHtml(item.paidByUsername
          || usernameOf(item.paidBy)) }),
      sgFill(SG.splitAmongLine, {
        count: (item.splitAmong || []).length }),
      String(item.createdAt || "").slice(0, 10),
    ].filter(Boolean).join(" \u00b7 ");
    let extra = "";
    if (item.status !== "pending") {
      const line = item.status === "approved"
        ? SGEA.statusApproved
        : item.status === "rejected"
          ? SGEA.statusRejected : SGEA.statusWithdrawn;
      extra += `<small>${sgFill(line ?? "", {
        username: escapeHtml(item.decidedByUsername
          || item.proposerUsername || "member") })}</small>`;
      if (item.status === "rejected" && item.rejectReason) {
        extra += `<small>${sgFill(SGEA.rejectReasonLine ?? "", {
          reason: escapeHtml(item.rejectReason) })}</small>`;
      }
    }
    let actions = "";
    if (!readOnly && item.status === "pending") {
      if (canDecideProposal(item, userId)) {
        actions = `<span class="split-chip-list">`
          + `<button type="button" class="split-group-action" data-sgea-approve="${item.id}">${escapeHtml(SGEA.approve ?? "")}</button>`
          + `<input id="sgeaReason-${item.id}" maxlength="${SGEA.reasonMax ?? 200}" placeholder="${escapeHtml(SGEA.rejectReasonPlaceholder ?? "")}" aria-label="${escapeHtml(SGEA.rejectReasonLabel ?? "")}">`
          + `<button type="button" class="split-group-action" data-sgea-reject="${item.id}">${escapeHtml(SGEA.reject ?? "")}</button></span>`;
      } else if (item.proposerId === userId) {
        actions = `<span class="split-chip-list">`
          + (featureOn
            ? `<button type="button" class="split-group-action" data-sgea-edit="${item.id}">${escapeHtml(SGEA.edit ?? "")}</button>`
            : "")
          + `<button type="button" class="split-group-action" data-sgea-withdraw="${item.id}">${escapeHtml(SGEA.withdraw ?? "")}</button></span>`
          + (editingProposals.get(group.id) === item.id
            ? `<small>${escapeHtml(SGEA.editingLine ?? "")} <button type="button" class="split-group-action" data-sgea-cancel-edit="${group.id}">${escapeHtml(SGEA.cancelEdit ?? "")}</button></small>`
            : "");
      }
    }
    return `<div class="split-expense-row"><div>`
      + `<strong>${escapeHtml(item.title)}</strong>`
      + `<small>${meta}</small>${extra}${actions}</div>`
      + `<span>${money(Number(item.amountPaise) / 100)}</span></div>`;
  };
  const statusFilter = SGEA.statusFilter ?? {};
  const filterOn = splitSettings
    .groupExpenseApprovalStatusFilter;
  const status = filterOn
    ? (approvalStatusFilters.get(group.id) ?? "all")
    : "all";
  if (filterOn && mine.length) {
    body += `<p class="split-empty"><span class="split-chip-list">`
      + (statusFilter.filters ?? []).map(([id, label]) =>
          `<button type="button" class="split-group-action" data-sgea-status-filter="${group.id}:${id}" aria-pressed="${id === status}">${escapeHtml(label)}</button>`).join("")
      + `</span></p>`;
  }
  const visiblePending = filterProposalsByStatus(
    pending, status);
  const visibleHistory = filterProposalsByStatus(
    history, status);
  if (status === "all" || status === "pending") {
    body += `<p class="split-empty"><strong>${escapeHtml(SGEA.pendingTitle ?? "")}</strong></p>`
      + (visiblePending.length
        ? visiblePending.map(row).join("")
        : `<p class="split-empty">${escapeHtml(statusFilter.empty?.pending ?? SGEA.emptyPending ?? "")}</p>`);
  }
  if (visibleHistory.length) {
    body += `<p class="split-empty"><strong>${escapeHtml(SGEA.historyTitle ?? "")}</strong></p>`
      + visibleHistory.map(row).join("");
  } else if (filterOn && status !== "all"
      && status !== "pending") {
    body += `<p class="split-empty">${escapeHtml(statusFilter.empty?.[status] ?? "")}</p>`;
  }
  return head + body;
}

const SGBC = SPLIT_GROUPS.budgetChallenge ?? {};
let budgetChallenges = [];
let budgetChallengesLoaded = false;
let budgetChallengesFailed = false;
// Group budget challenge (v612 BIG) pure helpers
// (unit-tested by extraction): period bounds mirror
// the server (weekly Mon-Sun, monthly calendar month,
// IST day given), progress state in integer paise, and
// active/history split. Progress itself is read
// server-side from existing group expenses.
function budgetChallengePeriod(kind, dayIso) {
  const day = new Date(`${String(dayIso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return null;
  const iso = (date) => date.toISOString().slice(0, 10);
  if (kind === "weekly") {
    const start = new Date(day);
    start.setUTCDate(day.getUTCDate()
      - ((day.getUTCDay() + 6) % 7));
    const end = new Date(start);
    end.setUTCDate(start.getUTCDate() + 6);
    return { start: iso(start), end: iso(end) };
  }
  if (kind === "monthly") {
    const start = new Date(Date.UTC(
      day.getUTCFullYear(), day.getUTCMonth(), 1));
    const end = new Date(Date.UTC(
      day.getUTCFullYear(), day.getUTCMonth() + 1, 0));
    return { start: iso(start), end: iso(end) };
  }
  return null;
}
function budgetChallengeProgressState(spentPaise, targetPaise) {
  const spent = Math.max(0, Math.round(Number(spentPaise) || 0));
  const target = Math.max(0, Math.round(Number(targetPaise) || 0));
  return {
    spentPaise: spent,
    targetPaise: target,
    leftPaise: Math.max(target - spent, 0),
    overPaise: Math.max(spent - target, 0),
    over: spent > target,
  };
}
function splitBudgetChallenges(items) {
  const active = [], history = [];
  for (const item of items ?? []) {
    (item.status === "active" ? active : history).push(item);
  }
  return { active, history };
}
// Budget challenge history category filter (v613
// SMALL) pure helpers (unit-tested by extraction):
// central categories present in past challenges, in
// central order, and All/category matching.
function budgetChallengeHistoryCategories(items, central) {
  const present = new Set((items ?? [])
    .map((item) => item?.category).filter(Boolean));
  return (central ?? []).filter(
    (category) => present.has(category));
}
function budgetChallengeMatchesHistoryCategory(item, category) {
  if (!category || category === "all") return true;
  return item?.category === category;
}
const budgetChallengeHistoryFilters = new Map();
function budgetChallengeHtml(group, readOnly, usernameOf) {
  const head = `<h4>${escapeHtml(SGBC.title ?? "")}</h4>`
    + `<p class="split-empty">${escapeHtml(SGBC.intro ?? "")}</p>`;
  if (!budgetChallengesLoaded)
    return head + `<p class="split-empty">${escapeHtml(SGBC.loading ?? "")}</p>`;
  if (budgetChallengesFailed)
    return head + `<p class="split-empty">${escapeHtml(SGBC.unavailable ?? "")}</p>`;
  const featureOn = splitSettings.groupBudgetChallenge;
  const isCreator = group.createdBy === userId;
  const mine = budgetChallenges
    .filter((item) => item.groupId === group.id);
  const { active, history } = splitBudgetChallenges(mine);
  const progressRows = (item) => {
    const rows = item.progress ?? [];
    if (!rows.length)
      return `<p class="split-empty">${escapeHtml(SGBC.noMembers ?? "")}</p>`;
    return rows.map((row) => {
      const state = budgetChallengeProgressState(
        row.spentPaise, item.targetPaise);
      return `<p class="split-empty">${sgFill(
        state.over ? (SGBC.progressOverLine ?? "")
          : (SGBC.progressLine ?? ""), {
          username: escapeHtml(row.username
            || usernameOf(row.userId)),
          spent: money(state.spentPaise / 100),
          target: money(state.targetPaise / 100),
          left: money(state.leftPaise / 100),
          over: money(state.overPaise / 100) })}</p>`;
    }).join("");
  };
  const row = (item) => {
    let body = `<p class="split-empty"><strong>${sgFill(SGBC.line ?? "", {
      category: escapeHtml(item.category ?? ""),
      period: escapeHtml(SGBC.periodLabels?.[item.periodKind]
        ?? item.periodKind ?? ""),
      start: escapeHtml(String(item.periodStart ?? "").slice(0, 10)),
      end: escapeHtml(String(item.periodEnd ?? "").slice(0, 10)),
      target: money(Number(item.targetPaise) / 100),
      username: escapeHtml(item.createdByUsername
        || usernameOf(item.createdBy)) })}</strong></p>`
      + progressRows(item);
    if (item.status !== "active") {
      body += `<p class="split-empty">${escapeHtml(
        item.closeReason === "creator"
          ? (SGBC.closedCreatorLine ?? "")
          : (SGBC.closedPeriodLine ?? ""))}</p>`;
    } else if (!readOnly) {
      body += `<p class="split-empty"><span class="split-chip-list">`
        + (item.mine
          ? `<button type="button" class="split-group-action" data-sgbc-opt-out="${item.id}">${escapeHtml(SGBC.optOut ?? "")}</button>`
          : featureOn
            ? `<button type="button" class="split-group-action" data-sgbc-opt-in="${item.id}">${escapeHtml(SGBC.optIn ?? "")}</button>`
            : "")
        + (isCreator
          ? `<button type="button" class="split-group-action" data-sgbc-close="${item.id}">${escapeHtml(SGBC.close ?? "")}</button>`
          : "")
        + `</span></p>`;
    }
    return body;
  };
  let body = "";
  if (!featureOn)
    body += `<p class="split-empty">${escapeHtml(SGBC.off ?? "")}</p>`;
  if (active.length) {
    body += `<p class="split-empty"><strong>${escapeHtml(SGBC.activeTitle ?? "")}</strong></p>`
      + active.map(row).join("");
  }
  if (!readOnly && featureOn && isCreator) {
    body += `<form onsubmit="return false" class="split-group-expense-form" data-sgbc-create="${group.id}">`
      + `<div class="split-form-row">`
      + `<label>${escapeHtml(SGBC.categoryLabel ?? "")}<select id="sgbcCategory-${group.id}">`
      + (SPLIT_GROUPS.categories ?? []).map((category) =>
          `<option>${escapeHtml(category)}</option>`).join("")
      + `</select></label>`
      + `<label>${escapeHtml(SGBC.periodLabel ?? "")}<select id="sgbcPeriod-${group.id}">`
      + (SGBC.periods ?? []).map(([id, label]) =>
          `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join("")
      + `</select></label></div>`
      + `<div class="split-form-row"><label>${escapeHtml(SGBC.targetLabel ?? "")}<input id="sgbcTarget-${group.id}" type="number" min="1" step="0.01" required></label></div>`
      + `<button type="submit" class="split-primary-btn">${escapeHtml(SGBC.start ?? "")}</button></form>`;
  } else if (!mine.length) {
    body += `<p class="split-empty">${escapeHtml(
      featureOn && !isCreator
        ? (SGBC.creatorOnly ?? "") : (SGBC.empty ?? ""))}</p>`;
  }
  if (history.length) {
    const historyFilter = SGBC.historyCategoryFilter ?? {};
    const filterOn = featureOn
      && splitSettings.groupBudgetChallengeHistoryFilter;
    const presentCategories =
      budgetChallengeHistoryCategories(
        history, SPLIT_GROUPS.categories);
    let category = filterOn
      ? (budgetChallengeHistoryFilters.get(group.id) ?? "all")
      : "all";
    if (category !== "all"
        && !presentCategories.includes(category)) {
      category = "all";
      budgetChallengeHistoryFilters.set(group.id, "all");
    }
    body += `<p class="split-empty"><strong>${escapeHtml(SGBC.historyTitle ?? "")}</strong></p>`;
    if (filterOn && presentCategories.length) {
      body += `<p class="split-empty">${escapeHtml(historyFilter.label ?? "")} <span class="split-chip-list">`
        + ["all", ...presentCategories].map((value) =>
            `<button type="button" class="split-group-action" data-sgbc-history-filter="${group.id}:${escapeHtml(value)}" aria-pressed="${value === category}">${escapeHtml(value === "all" ? (historyFilter.allLabel ?? "All") : value)}</button>`).join("")
        + `</span></p>`;
    }
    const visibleHistory = history.filter((item) =>
      budgetChallengeMatchesHistoryCategory(item, category));
    body += visibleHistory.length
      ? visibleHistory.map(row).join("")
      : `<p class="split-empty">${escapeHtml(historyFilter.empty ?? "")}</p>`;
  }
  return head + body;
}
let shoppingItems = [];
let shoppingLoaded = false;
let shoppingFailed = false;
const shoppingFilters = new Map();
const shoppingSearches = new Map();
// Group shopping list (v575 BIG) pure helpers (unit-
// tested by extraction): prices parse to integer paise
// (empty = null, invalid = undefined), needed/bought +
// search filtering, and the convert selection (bought,
// actual price set, not already converted).
function parsePricePaise(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return undefined;
  const [rupees, paise = ""] = text.split(".");
  const total = Number(rupees) * 100
    + Number(paise.padEnd(2, "0"));
  return total >= 1 && total <= (SGSH.maxPaise ?? 100000000)
    ? total : undefined;
}
function filterShoppingItems(items, filter, query) {
  const needle = String(query ?? "").trim().toLowerCase();
  return (items ?? []).filter((item) => {
    if (filter === "needed" && item.boughtById) return false;
    if (filter === "bought" && !item.boughtById) return false;
    if (!needle) return true;
    return [item.name, item.qty, item.note,
      item.createdByUsername, item.boughtByUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(needle));
  });
}
function shoppingConvertSelection(items) {
  const chosen = (items ?? []).filter((item) =>
    item.boughtById && Number(item.actualPaise) >= 1
    && !item.converted);
  return { items: chosen,
    totalPaise: chosen.reduce((sum, item) =>
      sum + Number(item.actualPaise), 0) };
}
function shoppingDefaultPayer(items, me) {
  const buyers = [...new Set((items ?? [])
    .map((item) => item.boughtById).filter(Boolean))];
  return buyers.length === 1 ? buyers[0] : me;
}
// Shopping list totals (v576 SMALL) pure helper
// (unit-tested by extraction): integer paise totals from
// priced items only -- estimated for needed items, actual
// for bought items; null when that side has no prices.
function shoppingTotals(items) {
  let estimatedPaise = null, actualPaise = null;
  for (const item of items ?? []) {
    if (!item.boughtById && Number(item.estimatedPaise) >= 1)
      estimatedPaise = (estimatedPaise ?? 0)
        + Number(item.estimatedPaise);
    if (item.boughtById && Number(item.actualPaise) >= 1)
      actualPaise = (actualPaise ?? 0) + Number(item.actualPaise);
  }
  return { estimatedPaise, actualPaise };
}
const shoppingTotalsViewed = new Set();
function shoppingTotalsHtml(group, items) {
  const cfg = SGSH.totals ?? {};
  if (!splitSettings.groupShoppingTotals || !items.length)
    return "";
  if (!shoppingTotalsViewed.has(group.id)) {
    shoppingTotalsViewed.add(group.id);
    // Count of views only; amounts never leave the device.
    void supabase?.rpc(RPCS.recordSplitGroupShoppingTotals,
      { p_group: group.id })?.then(() => {}, () => {});
  }
  const totals = shoppingTotals(items);
  const text = totals.estimatedPaise !== null
      && totals.actualPaise !== null
    ? sgFill(cfg.line ?? "", {
        estimated: money(totals.estimatedPaise / 100),
        actual: money(totals.actualPaise / 100) })
    : totals.estimatedPaise !== null
      ? sgFill(cfg.estimatedOnlyLine ?? "", {
          estimated: money(totals.estimatedPaise / 100) })
      : totals.actualPaise !== null
        ? sgFill(cfg.actualOnlyLine ?? "", {
            actual: money(totals.actualPaise / 100) })
        : (cfg.noPricesLine ?? "");
  return `<p class="split-empty">${escapeHtml(text)}</p>`;
}
function shoppingHtml(group, readOnly) {
  if (readOnly) return "";
  const head = `<h4>${escapeHtml(SGSH.title ?? "")}</h4>`
    + `<p class="split-empty">${escapeHtml(SGSH.intro ?? "")}</p>`;
  if (!splitSettings.groupShopping)
    return head + `<p class="split-empty">${escapeHtml(SGSH.off ?? "")}</p>`;
  if (!shoppingLoaded)
    return head + `<p class="split-empty">${escapeHtml(SGSH.loading ?? "")}</p>`;
  if (shoppingFailed)
    return head + `<p class="split-empty">${escapeHtml(SGSH.unavailable ?? "")}</p>`;
  const items = shoppingItems
    .filter((item) => item.groupId === group.id);
  const filter = shoppingFilters.get(group.id) ?? "all";
  const query = shoppingSearches.get(group.id) ?? "";
  const visible = filterShoppingItems(items, filter, query);
  const isCreator = group.createdBy === userId;
  const rows = visible.map((item) => {
    const meta = [
      item.qty ? escapeHtml(item.qty) : "",
      sgFill(SGSH.addedByLine ?? "", {
        username: escapeHtml(item.createdByUsername || "member") }),
      item.estimatedPaise ? sgFill(SGSH.estimatedLine ?? "", {
        amount: money(Number(item.estimatedPaise) / 100) }) : "",
      item.note ? escapeHtml(item.note) : "",
      item.boughtById
        ? (item.actualPaise
          ? sgFill(SGSH.boughtActualLine ?? "", {
              username: escapeHtml(item.boughtByUsername || "member"),
              amount: money(Number(item.actualPaise) / 100) })
          : sgFill(SGSH.boughtLine ?? "", {
              username: escapeHtml(item.boughtByUsername || "member") }))
        : "",
      item.converted ? escapeHtml(SGSH.convertedLine ?? "") : "",
    ].filter(Boolean).join(" \u00b7 ");
    const actions = item.converted ? ""
      : item.boughtById
        ? `<button type="button" class="split-group-action" data-sgsh-unmark="${item.id}">${escapeHtml(SGSH.unmark ?? "")}</button>`
        : `<input id="sgshActual-${item.id}" type="number" min="0" step="0.01" placeholder="${escapeHtml(SGSH.actualLabel ?? "")}" aria-label="${escapeHtml(SGSH.actualLabel ?? "")}">
           <button type="button" class="split-group-action" data-sgsh-bought="${item.id}">${escapeHtml(SGSH.markBought ?? "")}</button>`;
    const canDelete = item.mine || isCreator;
    return `<div class="split-expense-row"><div>`
      + `<strong>${escapeHtml(item.name)}</strong>`
      + `<small>${meta}</small>`
      + (actions ? `<span class="split-chip-list">${actions}</span>` : "")
      + `</div>`
      + (item.actualPaise
        ? `<span>${money(Number(item.actualPaise) / 100)}</span>` : "")
      + (canDelete
        ? `<button type="button" class="split-delete-btn" data-sgsh-delete="${item.id}" aria-label="${escapeHtml(SGSH.deleteLabel ?? "")} ${escapeHtml(item.name)}">&times;</button>`
        : "")
      + `</div>`;
  }).join("");
  const empty = !items.length ? (SGSH.empty ?? "")
    : query.trim() ? (SGSH.emptySearch ?? "")
    : filter === "needed" ? (SGSH.emptyNeeded ?? "")
    : filter === "bought" ? (SGSH.emptyBought ?? "")
    : (SGSH.empty ?? "");
  const selection = shoppingConvertSelection(items);
  const members = group.members || [];
  const payer = shoppingDefaultPayer(selection.items, userId);
  const memberOptions = members.map((member) =>
    `<option value="${member.id}" ${member.id === payer ? "selected" : ""}>@${escapeHtml(member.username || "")}</option>`).join("");
  const splitChecks = members.map((member) =>
    `<label class="split-chip split-chip-check"><input type="checkbox" id="sgshAmong-${group.id}-${member.id}" value="${member.id}" checked> @${escapeHtml(member.username || "")}</label>`).join("");
  const hasBought = items.some((item) => item.boughtById);
  return head
    + `<form onsubmit="return false" class="split-inline-form" data-sgsh-search-form="${group.id}">`
    + `<input id="sgshSearch-${group.id}" maxlength="${SGSH.searchMax ?? 80}" value="${escapeHtml(query)}" placeholder="${escapeHtml(SGSH.searchPlaceholder ?? "")}" aria-label="${escapeHtml(SGSH.searchLabel ?? "")}" data-sgsh-search="${group.id}"></form>`
    + `<p class="split-empty"><span class="split-chip-list">`
    + (SGSH.filters ?? []).map(([id, label]) =>
        `<button type="button" class="split-group-action" data-sgsh-filter="${group.id}:${id}" aria-pressed="${id === filter}">${escapeHtml(label)}</button>`).join("")
    + `</span></p>`
    + shoppingTotalsHtml(group, items)
    + (visible.length ? rows
        : `<p class="split-empty">${escapeHtml(empty)}</p>`)
    + (hasBought
        ? `<p class="split-empty"><button type="button" class="split-group-action" data-sgsh-clear="${group.id}">${escapeHtml(SGSH.clearBought ?? "")}</button></p>`
        : "")
    + `<form onsubmit="return false" class="split-group-expense-form" data-sgsh-add="${group.id}">`
    + `<div class="split-form-row">`
    + `<label>${escapeHtml(SGSH.nameLabel ?? "")}<input id="sgshName-${group.id}" maxlength="${SGSH.nameMax ?? 80}" required placeholder="${escapeHtml(SGSH.namePlaceholder ?? "")}"></label>`
    + `<label>${escapeHtml(SGSH.qtyLabel ?? "")}<input id="sgshQty-${group.id}" maxlength="${SGSH.qtyMax ?? 40}" placeholder="${escapeHtml(SGSH.qtyPlaceholder ?? "")}"></label></div>`
    + `<div class="split-form-row">`
    + `<label>${escapeHtml(SGSH.estimatedLabel ?? "")}<input id="sgshEstimated-${group.id}" type="number" min="0" step="0.01"></label>`
    + `<label>${escapeHtml(SGSH.noteLabel ?? "")}<input id="sgshNote-${group.id}" maxlength="${SGSH.noteMax ?? 200}" placeholder="${escapeHtml(SGSH.notePlaceholder ?? "")}"></label></div>`
    + `<button type="submit" class="split-primary-btn">${escapeHtml(SGSH.add ?? "")}</button></form>`
    + `<h4>${escapeHtml(SGSH.convertTitle ?? "")}</h4>`
    + `<p class="split-empty">${escapeHtml(SGSH.convertIntro ?? "")}</p>`
    + (selection.items.length
      ? `<p class="split-empty">${escapeHtml(sgFill(SGSH.convertTotalLine ?? "", { count: selection.items.length, total: money(selection.totalPaise / 100) }))}</p>`
        + `<form onsubmit="return false" class="split-group-expense-form" data-sgsh-convert="${group.id}">`
        + `<div class="split-form-row">`
        + `<label>${escapeHtml(SGSH.expenseTitleLabel ?? "")}<input id="sgshTitle-${group.id}" maxlength="${SGSH.nameMax ?? 80}" value="${escapeHtml(SGSH.expenseTitleDefault ?? "")}" required></label>`
        + `<label>${escapeHtml(SG.paidBy)}<select id="sgshPaidBy-${group.id}">${memberOptions}</select></label></div>`
        + `<div class="split-form-row"><label>Category<select id="sgshCategory-${group.id}">`
        + SPLIT_GROUPS.categories.map((category) =>
            `<option ${category === SGSH.defaultCategory ? "selected" : ""}>${escapeHtml(category)}</option>`).join("")
        + `</select></label></div>`
        + `<fieldset class="split-friends-field"><legend>${escapeHtml(SG.splitAmong)}</legend>`
        + `<div class="split-chip-list">${splitChecks}</div></fieldset>`
        + `<button type="submit" class="split-primary-btn">${escapeHtml(SGSH.convert ?? "")}</button></form>`
      : `<p class="split-empty">${escapeHtml(SGSH.convertEmpty ?? "")}</p>`);
}

let splitGroupBudgets = new Map();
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
    among.forEach((id) => {
      const share = expense.shares && Object.hasOwn(expense.shares, id)
        ? Number(expense.shares[id]) || 0
        : Number(expense.amount) / among.length;
      bump(id, id === expense.paidBy ? Number(expense.amount) - share : -share);
    });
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

// Fewest-transfer optimizer (SPLIT_GROUPS.settleOptimizer):
// exact minimum via partitioning balances (in paise) into the
// most zero-sum subgroups; each subgroup of k settles in k-1
// transfers, so total = people - subgroups, and no plan can do
// fewer. Beyond maxExactMembers people with a balance, or if
// balances do not net to zero, the largest-first list is used.
// Pure builder (unit-tested by extraction).
function optimizeSettleTransfers(balances) {
  const people = [...balances.entries()]
    .map(([id, value]) => ({ id, paise: Math.round(value * 100) }))
    .filter((person) => person.paise !== 0);
  const greedy = settleAllTransfers(balances);
  const result = { transfers: greedy, exact: false,
    saved: 0, people: people.length };
  if (!people.length) return { ...result, exact: true };
  if (people.reduce((sum, p) => sum + p.paise, 0) !== 0) return result;
  if (people.length > (SGSO.maxExactMembers ?? 12)) return result;
  const n = people.length;
  const size = 1 << n;
  const sums = new Array(size).fill(0);
  for (let mask = 1; mask < size; mask += 1) {
    const bit = mask & -mask;
    const index = Math.log2(bit);
    sums[mask] = sums[mask ^ bit] + people[index].paise;
  }
  // best[mask] = most zero-sum subgroups mask splits into.
  const best = new Array(size).fill(-Infinity);
  const choice = new Array(size).fill(0);
  best[0] = 0;
  for (let mask = 1; mask < size; mask += 1) {
    const first = mask & -mask;
    for (let sub = mask; sub; sub = (sub - 1) & mask) {
      if (!(sub & first) || sums[sub] !== 0) continue;
      const rest = best[mask ^ sub];
      if (rest !== -Infinity && rest + 1 > best[mask]) {
        best[mask] = rest + 1;
        choice[mask] = sub;
      }
    }
  }
  if (best[size - 1] === -Infinity) return result;
  const transfers = [];
  for (let mask = size - 1; mask; mask ^= choice[mask]) {
    const sub = new Map(people
      .filter((_, index) => choice[mask] & (1 << index))
      .map((person) => [person.id, person.paise / 100]));
    transfers.push(...settleAllTransfers(sub));
  }
  return { transfers, exact: true, people: n,
    saved: Math.max(0, greedy.length - transfers.length) };
}
const settleOptimizerRecorded = new Set();
function settleOptimizerHtml(group, plan) {
  if (!splitSettings.groupSettleOptimizer || !plan.transfers.length)
    return "";
  if (!settleOptimizerRecorded.has(group.id) && supabase
      && RPCS.recordSplitSettleOptimizerView) {
    settleOptimizerRecorded.add(group.id);
    supabase.rpc(RPCS.recordSplitSettleOptimizerView, {
      p_group: group.id, p_transfers: plan.transfers.length,
      p_saved: plan.saved }).then(() => {}, () => {});
  }
  const total = plan.transfers.reduce((sum, t) => sum + t.amount, 0);
  const largest = Math.max(...plan.transfers.map((t) => t.amount));
  const pay = plan.transfers.filter((t) => t.from === userId);
  const receive = plan.transfers.filter((t) => t.to === userId);
  const payTotal = pay.reduce((sum, t) => sum + t.amount, 0);
  const receiveTotal = receive.reduce((sum, t) => sum + t.amount, 0);
  const yourLine = pay.length && receive.length
    ? sgFill(SGSO.yourBothLine,
        { pay: money(payTotal), receive: money(receiveTotal) })
    : pay.length ? sgFill(SGSO.yourPayLine,
        { amount: money(payTotal), count: pay.length })
    : receive.length ? sgFill(SGSO.yourReceiveLine,
        { amount: money(receiveTotal), count: receive.length })
    : (SGSO.yourNoneLine ?? "");
  const lines = settleOptimizerLines(plan, yourLine, total, largest);
  return `<h4>${escapeHtml(SGSO.title ?? "")}</h4>`
    + lines.map((line) =>
        `<p class="split-empty">${escapeHtml(line)}</p>`).join("")
    + (splitSettings.groupSettleOptimizerCopy
      ? `<p class="split-empty"><button type="button" class="split-group-action" data-sg-copy-settle="${group.id}">${escapeHtml(SGSOC.label ?? "")}</button></p>`
      : "");
}
// Summary lines for the optimizer plan (shared by the panel
// and the copy text). Pure apart from money/sgFill.
function settleOptimizerLines(plan, yourLine, total, largest) {
  return [
    sgFill(SGSO.summaryLine, { count: plan.transfers.length,
      total: money(total), largest: money(largest) }),
    plan.saved ? sgFill(SGSO.savedLine, { saved: plan.saved }) : "",
    plan.exact ? (SGSO.exactLine ?? "") : (SGSO.largeLine ?? ""),
    yourLine,
  ].filter(Boolean);
}
// Copy settle plan text (SPLIT_GROUPS.settleOptimizer.copy):
// heading, summary lines and each transfer, plain text only.
// Pure builder (unit-tested by extraction).
function settleOptimizerCopyText(group, plan, lines, usernameOf) {
  return [
    sgFill(SGSOC.heading ?? "", { name: group.name ?? "" }),
    ...lines,
    SGSOC.transfersTitle ?? "",
    ...plan.transfers.map((t) => sgFill(SGSOC.transferLine ?? "", {
      from: usernameOf(t.from), to: usernameOf(t.to),
      amount: money(t.amount) })),
  ].join("\n");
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
    splitSettings.groupTemplates = result?.templatesEnabled !== false;
    if (result?.activityEnabled !== undefined)
      splitSettings.groupActivity = result.activityEnabled !== false;
    splitGroupsLoaded = true;
    try {
      const { data: budgetResult, error: budgetError } =
        await supabase.rpc(RPCS.mySplitGroupBudgets);
      if (budgetError) throw budgetError;
      splitSettings.groupBudgets = budgetResult?.enabled !== false;
      if (budgetResult?.alertEnabled !== undefined) splitSettings.groupBudgetAlert = budgetResult.alertEnabled !== false;
      splitGroupBudgets = new Map((budgetResult?.budgets || [])
        .map((budget) => [budget.groupId, budget]));
    } catch (budgetError) {
      console.warn("Split group budgets could not load.", budgetError);
    }
    try {
      const { data: shoppingResult, error: shoppingError } =
        await supabase.rpc(RPCS.mySplitGroupShopping);
      if (shoppingError) throw shoppingError;
      splitSettings.groupShopping =
        shoppingResult?.enabled !== false;
      if (shoppingResult?.totalsEnabled !== undefined)
        splitSettings.groupShoppingTotals =
          shoppingResult.totalsEnabled !== false;
      shoppingItems = Array.isArray(shoppingResult?.items)
        ? shoppingResult.items : [];
      shoppingLoaded = true;
      shoppingFailed = false;
    } catch (shoppingError) {
      console.warn("Split group shopping could not load.",
        shoppingError);
      shoppingLoaded = true;
      shoppingFailed = true;
    }
    try {
      const { data: settlementResult, error: settlementError } =
        await supabase.rpc(RPCS.mySplitGroupSettlementDays);
      if (settlementError) throw settlementError;
      splitSettings.groupSettlementDay =
        settlementResult?.enabled !== false;
      settlementDays = Array.isArray(settlementResult?.settlements)
        ? settlementResult.settlements : [];
      settlementDaysLoaded = true;
      settlementDaysFailed = false;
    } catch (settlementError) {
      console.warn("Split group settlement days could not load.",
        settlementError);
      settlementDaysLoaded = true;
      settlementDaysFailed = true;
    }
    try {
      const { data: approvalResult, error: approvalError } =
        await supabase.rpc(RPCS.mySplitGroupExpenseApprovals);
      if (approvalError) throw approvalError;
      splitSettings.groupExpenseApprovals =
        approvalResult?.enabled !== false;
      expenseProposals = Array.isArray(approvalResult?.proposals)
        ? approvalResult.proposals : [];
      expenseApprovalModes = new Map(
        (approvalResult?.modes || [])
          .map((entry) => [entry.groupId,
            entry.approvalMode === true]));
      expenseApprovalsLoaded = true;
      expenseApprovalsFailed = false;
    } catch (approvalError) {
      console.warn("Split group expense approvals could not load.",
        approvalError);
      expenseApprovalsLoaded = true;
      expenseApprovalsFailed = true;
    }
    try {
      const { data: challengeResult, error: challengeError } =
        await supabase.rpc(RPCS.mySplitGroupBudgetChallenges);
      if (challengeError) throw challengeError;
      splitSettings.groupBudgetChallenge =
        challengeResult?.enabled !== false;
      budgetChallenges = Array.isArray(challengeResult?.challenges)
        ? challengeResult.challenges : [];
      budgetChallengesLoaded = true;
      budgetChallengesFailed = false;
    } catch (challengeError) {
      console.warn("Split group budget challenges could not load.",
        challengeError);
      budgetChallengesLoaded = true;
      budgetChallengesFailed = true;
    }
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
    ? groupBudgetAlertHtml() + splitGroups.map((group) => groupHtml(group, false)).join("")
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

// This month's group spent (IST month, from expense dates).
function groupMonthSpent(group) {
  const month = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
  }).format(new Date());
  return (group.expenses || [])
    .filter((expense) => String(expense.date).slice(0, 7) === month)
    .reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
}
// Group budget alert line (SPLIT_GROUPS.budgets.alert): one
// plain-text line naming your groups over this month's budget
// or near it; count-only view recorded once per visit. Pure
// builder (unit-tested by extraction).
const SGB_ALERT = SGB.alert ?? {};
let groupBudgetAlertRecorded = false;
function buildGroupBudgetAlertLine(groups, spentOf, budgetOf) {
  const items = [];
  for (const group of groups) {
    const budget = budgetOf(group), spent = spentOf(group);
    if (!budget) continue;
    if (spent > budget) items.push(sgFill(SGB_ALERT.overItem,
      { group: group.name, over: money(spent - budget) }));
    else if (spent * 100 >= budget * (SGB_ALERT.thresholdPercent ?? 80))
      items.push(sgFill(SGB_ALERT.nearItem,
        { group: group.name, left: money(budget - spent) }));
  }
  return items.length
    ? sgFill(SGB_ALERT.line, { items: items.join(SGB_ALERT.joiner ?? " \u00b7 ") })
    : "";
}
function groupBudgetAlertHtml() {
  if (!splitSettings.groupBudgets || !splitSettings.groupBudgetAlert) return "";
  const line = buildGroupBudgetAlertLine(splitGroups, groupMonthSpent,
    (group) => Number(splitGroupBudgets.get(group.id)?.amount) || 0);
  if (!line) return "";
  if (!groupBudgetAlertRecorded && supabase && RPCS.recordSplitGroupBudgetAlertView) {
    groupBudgetAlertRecorded = true;
    supabase.rpc(RPCS.recordSplitGroupBudgetAlertView).then(() => {}, () => {});
  }
  return `<p class="split-empty">${escapeHtml(line)}</p>`;
}
// Group budget line (SPLIT_GROUPS.budgets): this month's group
// spent vs the member-set budget.
function groupBudgetHtml(group, readOnly) {
  const budget = splitGroupBudgets.get(group.id);
  const spent = groupMonthSpent(group);
  const amount = Number(budget?.amount || 0);
  const line = !amount
    ? sgFill(SGB.noBudgetLine, { spent: money(spent) })
    : sgFill(spent > amount ? SGB.overLine : SGB.spentLine, {
        spent: money(spent), budget: money(amount),
        left: money(Math.max(amount - spent, 0)),
        over: money(Math.max(spent - amount, 0)) });
  const setBy = budget?.setByUsername
    ? ` \u00b7 ${sgFill(SGB.setByLine, { username: escapeHtml(budget.setByUsername) })}` : "";
  if (readOnly || !splitSettings.groupBudgets) {
    return `<p class="split-empty">${splitSettings.groupBudgets ? `${line}${setBy}` : SGB.off}</p>`;
  }
  return `<p class="split-empty">${line}${setBy}</p>
    <form onsubmit="return false" class="split-inline-form" data-sgb-set="${group.id}">
      <input id="sgbAmount-${group.id}" type="number" min="1" step="0.01"
        value="${amount ? escapeHtml(String(amount)) : ""}"
        placeholder="${SGB.amountLabel}" aria-label="${SGB.amountLabel}">
      <button type="submit">${SGB.setLabel}</button>
      ${amount ? `<button type="button" data-sgb-remove="${group.id}">${SGB.removeLabel}</button>` : ""}
    </form>`;
}

// Group activity feed (SPLIT_GROUPS.activity): timeline from
// data members already see -- group created, members joined,
// expenses added, settlements, comments. Pure builder apart
// from money/sgFill/escapeHtml (unit-tested by extraction).
function buildGroupActivity(group, usernameOf, plain = false) {
  const esc = plain ? (value) => String(value ?? "") : escapeHtml;
  const entries = [];
  const push = (at, text) => {
    if (at && text) entries.push({ at: String(at), text });
  };
  push(group.createdAt, sgFill(SGA.createdLine ?? "",
    { username: esc(usernameOf(group.createdBy)) }));
  for (const member of group.members || []) {
    if (member.id === group.createdBy) continue;
    push(member.joinedAt, sgFill(SGA.joinedLine ?? "",
      { username: esc(member.username || "member") }));
  }
  for (const expense of group.expenses || []) {
    push(expense.createdAt || expense.date,
      sgFill(SGA.expenseLine ?? "", {
        username: esc(usernameOf(expense.createdBy)),
        title: esc(expense.title || ""),
        amount: money(expense.amount) }));
  }
  for (const item of group.settlements || []) {
    push(item.date, sgFill(SGA.settledLine ?? "", {
      from: esc(usernameOf(item.fromUser)),
      to: esc(usernameOf(item.toUser)),
      amount: money(item.amount) }));
  }
  const titleOf = new Map((group.expenses || [])
    .map((expense) => [expense.id, expense.title || ""]));
  for (const comment of group.comments || []) {
    push(comment.createdAt, sgFill(SGA.commentLine ?? "", {
      username: esc(comment.username || "member"),
      title: esc(titleOf.get(comment.expenseId) || "") }));
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at));
}
// Copy group activity (SPLIT_GROUPS.activity.copy): the
// activity lines as plain text, clipboard only.
function groupActivityCopyText(group, usernameOf) {
  const entries = buildGroupActivity(group, usernameOf, true);
  return { entries, text: [
    sgFill(SGAC.heading ?? "", { name: group.name || "" }),
    ...entries.map((entry) => sgFill(SGA.entryLine ?? "{text}",
      { text: entry.text, date: entry.at.slice(0, 10) })),
  ].join("\n") };
}
function groupActivityHtml(group, usernameOf) {
  if (!splitSettings.groupActivity) return "";
  const entries = buildGroupActivity(group, usernameOf);
  return `<h4>${escapeHtml(SGA.title ?? "")}</h4>`
    + `<p class="split-empty">${escapeHtml(SGA.intro ?? "")}</p>`
    + (entries.length && splitSettings.groupActivityCopy
      ? `<p class="split-empty"><button type="button" class="split-group-action" data-sg-copy-activity="${group.id}">${escapeHtml(SGAC.label ?? "")}</button></p>`
      : "")
    + (entries.length
      ? entries.map((entry) => `<p class="split-empty">${sgFill(
          SGA.entryLine ?? "{text}",
          { text: entry.text, date: entry.at.slice(0, 10) })}</p>`).join("")
      : `<p class="split-empty">${escapeHtml(SGA.empty ?? "")}</p>`);
}
// Expense comments (SPLIT_GROUPS.activity): text only, own
// delete, @username. Only group members ever receive these.
function expenseCommentsHtml(group, expense, readOnly) {
  if (!splitSettings.groupActivity || readOnly) return "";
  const comments = (group.comments || [])
    .filter((comment) => comment.expenseId === expense.id);
  const rows = comments.map((comment) =>
    `<small>@${escapeHtml(comment.username || "member")} \u00b7 ${
      String(comment.createdAt || "").slice(0, 10)} \u00b7 ${
      escapeHtml(comment.body || "")}${
      comment.mine
        ? ` <button type="button" class="split-group-action" data-sg-delete-comment="${comment.id}">${escapeHtml(SGA.deleteLabel ?? "")}</button>`
        : ""}</small>`).join("");
  return rows
    + `<form onsubmit="return false" class="split-inline-form" data-sg-comment="${expense.id}">`
    + `<input id="sgComment-${expense.id}" maxlength="${SGA.maxLength ?? 500}" required placeholder="${escapeHtml(SGA.commentPlaceholder ?? "")}" aria-label="${escapeHtml(SGA.commentPlaceholder ?? "")}">`
    + `<button type="submit">${escapeHtml(SGA.commentLabel ?? "")}</button></form>`;
}
function groupUnreadHtml(group, readOnly) {
  const unread = Number(group.unreadComments) || 0;
  if (!splitSettings.groupActivity || readOnly || !unread) return "";
  const line = unread === 1 ? (SGA.unreadOne ?? "")
    : sgFill(SGA.unreadLine ?? "", { count: unread });
  return `<p class="split-empty">${escapeHtml(line)} `
    + `<button type="button" class="split-group-action" data-sg-mark-read="${group.id}">${escapeHtml(SGA.markReadLabel ?? "")}</button></p>`;
}

function groupHtml(group, readOnly) {
  const members = group.members || [];
  const byMemberId = new Map(members.map((member) => [member.id, member]));
  const labelOf = (id) => id === userId ? SG.you
    : `@${byMemberId.get(id)?.username || "member"}`;
  const usernameOf = (id) => byMemberId.get(id)?.username
    || (id === userId ? ownProfile?.username : null) || "member";
  const balances = groupBalances(group);
  const settlePlan = splitSettings.groupSettleOptimizer
    ? optimizeSettleTransfers(balances)
    : { transfers: settleAllTransfers(balances), exact: false, saved: 0 };
  const transfers = settlePlan.transfers;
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
          sgFill(SG.splitAmongLine, { count: (expense.splitAmong || []).length })}</small>
        ${expense.shares ? `<small>${escapeHtml(fillUneven(UNEVEN.line, { items: (expense.splitAmong || []).map((id) => fillUneven(UNEVEN.item, { name: usernameOf(id), amount: money(Number(expense.shares[id]) || 0) })).join(UNEVEN.joiner) }))}</small>` : ""}
        ${receiptHtml("group", expense.id, readOnly)}
        ${expenseCommentsHtml(group, expense, readOnly)}</div>
        <span>${money(expense.amount)}</span>
        ${(expense.createdBy === userId || expense.paidBy === userId) && !readOnly
          ? `<button type="button" class="split-delete-btn" data-sg-delete-expense="${expense.id}" aria-label="${SG.deleteExpense} ${escapeHtml(expense.title)}">&times;</button>` : ""}
      </div>`).join("")
    : `<p class="split-empty">${SG.noExpenses}</p>`;
  const templateRows = (group.templates || []).length
    ? group.templates.map((tpl) => `<div class="split-expense-row">
        <div><strong>${escapeHtml(tpl.title)}</strong>
        <small>${escapeHtml(tpl.category || "Other")} · ${sgFill(SG.paidByLine, { username: escapeHtml(usernameOf(tpl.paidBy)) })} · ${sgFill(SG.splitAmongLine, { count: (tpl.splitAmong || []).length })} · ${tpl.cadence === "weekly" ? SGT.everyWeek : tpl.cadence === "monthly" ? SGT.everyMonth : SGT.manualLine}${tpl.nextDue ? ` · ${sgFill(SGT.nextDue, { date: String(tpl.nextDue).slice(0, 10) })}` : ""}${tpl.paused ? ` · ${SGT.pausedLine}` : ""}</small></div>
        <span>${money(tpl.amount)}</span>
        ${!readOnly && splitSettings.groupTemplates ? `<button type="button" class="split-group-action" data-sgt-apply="${tpl.id}">${SGT.addNow}</button>` : ""}
        ${!readOnly && tpl.createdBy === userId && tpl.cadence !== "once" && splitSettings.groupTemplates ? `<button type="button" class="split-group-action" data-sgt-pause="${tpl.id}:${tpl.paused ? "0" : "1"}">${tpl.paused ? SGT.resume : SGT.pause}</button>` : ""}
        ${!readOnly && tpl.createdBy === userId ? `<button type="button" class="split-delete-btn" data-sgt-delete="${tpl.id}" aria-label="${SGT.deleteLabel} ${escapeHtml(tpl.title)}">&times;</button>` : ""}
      </div>`).join("")
    : `<p class="split-empty">${SGT.empty}</p>`;
  const templateChecks = members.map((member) => `
    <label class="split-chip split-chip-check"><input type="checkbox" id="sgtAmong-${group.id}-${member.id}" value="${member.id}" checked> @${escapeHtml(member.username || "")}</label>`).join("");
  const memberOptions = members.map((member) =>
    `<option value="${member.id}" ${member.id === userId ? "selected" : ""}>@${escapeHtml(member.username || "")}</option>`).join("");
  const splitChecks = members.map((member) => `
    <label class="split-chip split-chip-check"><input type="checkbox" id="sgAmong-${group.id}-${member.id}" value="${member.id}" checked> @${escapeHtml(member.username || "")}</label>`).join("");
  return `<section class="split-group-block" id="${SPLIT.groupSavedSearches?.groupAnchorPrefix ?? "splitGroup-"}${group.id}" aria-label="${escapeHtml(group.name)}">
    <div class="split-group-head">
      <h3>${escapeHtml(group.name)}</h3>
      <small>${sgFill(members.length === 1 ? SG.memberOne : SG.members,
        { count: members.length })}</small>
      <span class="split-group-actions">
        ${splitSettings.groupCopySummary ? `<button type="button" class="split-group-action" data-sg-copy-summary="${group.id}">${SGCS.label}</button>` : ""}
        <button type="button" class="split-group-action" data-sg-leave="${group.id}">${SG.leave}</button>
        ${isCreator && !readOnly
          ? `<button type="button" class="split-group-action is-danger" data-sg-delete="${group.id}">${SG.deleteGroup}</button>` : ""}
      </span>
    </div>
    <div class="split-chip-list">${memberRows}</div>
    ${groupUnreadHtml(group, readOnly)}
    ${isCreator && !readOnly ? `<form onsubmit="return false" class="split-inline-form split-group-add-member" data-sg-add-member="${group.id}">
      <input id="sgAddMember-${group.id}" maxlength="25" required placeholder="${SG.addMemberPlaceholder}" aria-label="${SG.addMemberPlaceholder}">
      <button type="submit">${SG.addMember}</button></form>` : ""}
    <h4>${SGB.title}</h4>
    ${groupBudgetHtml(group, readOnly)}
    <h4>${SG.balancesTitle}</h4>
    ${balanceRows || `<p class="split-empty">${SG.allSettled}</p>`}
    <h4>${SG.settleAllTitle}</h4>
    ${settleOptimizerHtml(group, settlePlan)}
    ${transferRows}
    ${settlementDayHtml(group, readOnly, transfers, usernameOf)}
    ${expenseApprovalsHtml(group, readOnly, usernameOf)}
    ${budgetChallengeHtml(group, readOnly, usernameOf)}
    ${readOnly ? "" : `<form onsubmit="return false" class="split-group-expense-form" data-sg-expense="${group.id}">
      <h4>${SG.addExpenseTitle}</h4>
      ${effectiveApprovalMode(approvalModeOf(group), splitSettings.groupExpenseApprovals) ? `<p class="split-empty">${escapeHtml(SGEA.proposeHint ?? "")}</p>` : ""}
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
      ${splitSettings.uneven ? `<label class="split-check"><input type="checkbox" data-sg-uneven="${group.id}"> ${escapeHtml(UNEVEN.label)}</label>
      <div data-sg-uneven-box="${group.id}" hidden>
        <p class="split-empty">${escapeHtml(UNEVEN.intro)}</p>
        <div class="split-form-row" data-sg-uneven-inputs="${group.id}"></div>
        <p class="split-empty" data-sg-uneven-total="${group.id}" role="status"></p>
        ${splitSettings.unevenEqualise ? `<button type="button" class="split-text-btn" data-sg-equalise="${group.id}">${escapeHtml(EQUALISE.label ?? "")}</button>` : ""}
      </div>` : ""}
      <button type="submit" class="split-primary-btn">${editingProposals.has(group.id) ? escapeHtml(SGEA.saveEdit ?? "") : effectiveApprovalMode(approvalModeOf(group), splitSettings.groupExpenseApprovals) ? escapeHtml(SGEA.propose ?? "") : SG.addExpense}</button>
    </form>`}
    <h4>${SGT.title}</h4>
    <p class="split-empty">${splitSettings.groupTemplates ? SGT.intro : SGT.off}</p>
    ${templateRows}
    ${readOnly || !splitSettings.groupTemplates ? "" : `<form onsubmit="return false" class="split-group-expense-form" data-sgt-create="${group.id}">
      <h4>${SGT.createTitle}</h4>
      ${splitSettings.groupPresets ? `<p class="split-empty">${SGP.labels?.intro ?? ""}</p>
      <div class="split-chip-list">${(SGP.items || []).map((preset) => `<button type="button" class="split-group-action" data-sgt-preset="${group.id}:${preset.id}">${escapeHtml(preset.label)}</button>`).join("")}</div>` : ""}
      <div class="split-form-row">
        <label>${SG.addExpenseTitle}<input id="sgtTitle-${group.id}" maxlength="80" required placeholder="${SG.expenseTitlePlaceholder}"></label>
        <label>${SG.amountPlaceholder}<input id="sgtAmount-${group.id}" type="number" min="1" step="0.01" required placeholder="${SG.amountPlaceholder}"></label>
      </div>
      <div class="split-form-row">
        <label>${SG.paidBy}<select id="sgtPaidBy-${group.id}">${memberOptions}</select></label>
        <label>Category<select id="sgtCategory-${group.id}">${SPLIT_GROUPS.categories.map((category) => `<option>${escapeHtml(category)}</option>`).join("")}</select></label>
      </div>
      <div class="split-form-row">
        <label>${SGT.cadence}<select id="sgtCadence-${group.id}">${SPLIT_GROUPS.templates.cadences.map((cadence) => `<option value="${cadence.id}">${cadence.label}</option>`).join("")}</select></label>
        <label>${SGT.firstDue}<input id="sgtFirstDue-${group.id}" type="date"></label>
      </div>
      <fieldset class="split-friends-field"><legend>${SG.splitAmong}</legend>
        <div class="split-chip-list">${templateChecks}</div></fieldset>
      <button type="submit" class="split-primary-btn">${SGT.create}</button>
    </form>`}
    ${shoppingHtml(group, readOnly)}
    <h4>${SG.expensesTitle}</h4>
    ${expenseRows}
    ${readOnly ? "" : groupActivityHtml(group, usernameOf)}
  </section>`;
}

function bindSplitGroupActions(list) {
  // Group expense approvals (v598 BIG) actions: creator
  // mode toggle, another member approves/rejects (with
  // reason), proposer edits (via the expense form below)
  // or withdraws.
  list.querySelectorAll("[data-sgea-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const [groupId, on] = btn.dataset.sgeaMode.split(":");
      const status = byId("splitGroupsStatus");
      btn.disabled = true;
      const { data: result, error } = await supabase.rpc(
        RPCS.setSplitGroupApprovalMode,
        { p_group: groupId, p_on: on === "1" });
      if (status) status.textContent =
        error || result?.ok === false
          ? (SGEA.modeFailed ?? "")
          : on === "1" ? (SGEA.modeOnDone ?? "")
            : (SGEA.modeOffDone ?? "");
      if (!error && result?.ok !== false)
        await loadSplitGroups();
      else btn.disabled = false;
    });
  });
  list.querySelectorAll(
    "[data-sgea-approve], [data-sgea-reject],"
    + " [data-sgea-withdraw]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const status = byId("splitGroupsStatus");
      const proposalId = btn.dataset.sgeaApprove
        || btn.dataset.sgeaReject
        || btn.dataset.sgeaWithdraw;
      let rpc, args, done, failed;
      if (btn.dataset.sgeaApprove) {
        rpc = RPCS.approveSplitGroupExpenseProposal;
        args = { p_proposal: proposalId };
        done = SGEA.approved; failed = SGEA.approveFailed;
      } else if (btn.dataset.sgeaReject) {
        const reason = byId(`sgeaReason-${proposalId}`)
          ?.value.trim() || "";
        if (!reason) {
          if (status) status.textContent =
            SGEA.rejectReasonNeeded ?? "";
          byId(`sgeaReason-${proposalId}`)?.focus();
          return;
        }
        rpc = RPCS.rejectSplitGroupExpenseProposal;
        args = { p_proposal: proposalId, p_reason: reason };
        done = SGEA.rejected; failed = SGEA.rejectFailed;
      } else {
        rpc = RPCS.withdrawSplitGroupExpenseProposal;
        args = { p_proposal: proposalId };
        done = SGEA.withdrawn; failed = SGEA.withdrawFailed;
      }
      btn.disabled = true;
      const { data: result, error } =
        await supabase.rpc(rpc, args);
      if (status) status.textContent =
        error || result?.ok === false
          ? (failed ?? "") : (done ?? "");
      if (!error && result?.ok !== false)
        await loadSplitGroups();
      else btn.disabled = false;
    });
  });
  list.querySelectorAll("[data-sgea-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = expenseProposals
        .find((entry) => entry.id === btn.dataset.sgeaEdit);
      if (!item) return;
      editingProposals.set(item.groupId, item.id);
      renderSplitGroups();
      const groupId = item.groupId;
      const title = byId(`sgTitle-${groupId}`);
      if (!title) return;
      title.value = item.title ?? "";
      byId(`sgAmount-${groupId}`).value =
        (Number(item.amountPaise) / 100).toFixed(2);
      byId(`sgCategory-${groupId}`).value =
        item.category || "Other";
      byId(`sgPaidBy-${groupId}`).value = item.paidBy;
      document.querySelectorAll(
        `input[id^="sgAmong-${groupId}-"]`)
        .forEach((input) => {
          input.checked = (item.splitAmong || [])
            .includes(input.value);
        });
      const status = byId("splitGroupsStatus");
      if (status) status.textContent = SGEA.editingLine ?? "";
      title.scrollIntoView({ block: "center" });
      title.focus();
    });
  });
  list.querySelectorAll("[data-sgea-cancel-edit]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        editingProposals.delete(btn.dataset.sgeaCancelEdit);
        renderSplitGroups();
      });
    });
  // Approval status filter (v599 SMALL): plain status
  // chips per group; count of uses only.
  list.querySelectorAll("[data-sgea-status-filter]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const [groupId, filter] =
          btn.dataset.sgeaStatusFilter.split(":");
        if ((approvalStatusFilters.get(groupId)
            ?? "all") === filter) return;
        approvalStatusFilters.set(groupId, filter);
        renderSplitGroups();
        void supabase?.rpc(
          RPCS.recordSplitApprovalStatusFilter)
          ?.then(() => {}, () => {});
      });
    });
  // Settlement history status filter (v592 SMALL):
  // plain status chips per group; count of uses only.
  list.querySelectorAll("[data-sgsd-history-filter]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const [groupId, filter] =
          btn.dataset.sgsdHistoryFilter.split(":");
        if (settlementHistoryFilters.get(groupId)
            === filter) return;
        settlementHistoryFilters.set(groupId, filter);
        renderSplitGroups();
        void supabase?.rpc(
          RPCS.recordSplitGroupSettlementHistoryFilter)
          ?.then(() => {}, () => {});
      });
    });
  // Group settlement day (v591 BIG) actions.
  list.querySelectorAll("[data-sgsd-create]")
    .forEach((form) => {
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const groupId = form.dataset.sgsdCreate;
        const status = byId("splitGroupsStatus");
        const group = splitGroups
          .find((item) => item.id === groupId);
        if (!group) return;
        const balances = groupBalances(group);
        const plan = splitSettings.groupSettleOptimizer
          ? optimizeSettleTransfers(balances)
          : { transfers: settleAllTransfers(balances) };
        const kind = byId(`sgsdKind-${groupId}`).value;
        const { data: result, error } = await supabase.rpc(
          RPCS.createSplitGroupSettlementDay, {
            p_group: groupId,
            p_kind: kind,
            p_monthly_day: kind === "monthly"
              ? Number(byId(`sgsdDay-${groupId}`).value)
              : null,
            p_settlement_date: kind === "one_off"
              ? (byId(`sgsdDate-${groupId}`).value || null)
              : null,
            p_lines: settlementLinesFromPlan(plan.transfers),
          });
        if (status) status.textContent =
          error || result?.ok === false
            ? (SGSD.createFailed ?? "")
            : (SGSD.created ?? "");
        if (!error && result?.ok !== false)
          await loadSplitGroups();
      });
    });
  list.querySelectorAll(
    "[data-sgsd-paid], [data-sgsd-confirm],"
    + " [data-sgsd-close]")
    .forEach((btn) => {
      btn.addEventListener("click", async () => {
        const status = byId("splitGroupsStatus");
        btn.disabled = true;
        const rpc = btn.dataset.sgsdPaid
          ? RPCS.markSplitGroupSettlementPaid
          : btn.dataset.sgsdConfirm
            ? RPCS.confirmSplitGroupSettlementReceived
            : RPCS.closeSplitGroupSettlementDay;
        const args = btn.dataset.sgsdClose
          ? { p_settlement: btn.dataset.sgsdClose }
          : { p_line: btn.dataset.sgsdPaid
              || btn.dataset.sgsdConfirm };
        const done = btn.dataset.sgsdPaid
          ? SGSD.markedPaid
          : btn.dataset.sgsdConfirm
            ? SGSD.confirmed : SGSD.closed;
        const failed = btn.dataset.sgsdPaid
          ? SGSD.markPaidFailed
          : btn.dataset.sgsdConfirm
            ? SGSD.confirmFailed : SGSD.closeFailed;
        const { data: result, error } =
          await supabase.rpc(rpc, args);
        if (status) status.textContent =
          error || result?.ok === false
            ? (failed ?? "") : (done ?? "");
        if (!error && result?.ok !== false)
          await loadSplitGroups();
        else btn.disabled = false;
      });
    });

  // Group budget challenge (v612 BIG) actions: creator
  // starts/closes, members opt in/out.
  list.querySelectorAll("[data-sgbc-create]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const groupId = form.dataset.sgbcCreate;
      const status = byId("splitGroupsStatus");
      const targetPaise = parsePricePaise(
        byId(`sgbcTarget-${groupId}`).value);
      if (!targetPaise
          || targetPaise < (SGBC.targetMinPaise ?? 100)
          || targetPaise > (SGBC.targetMaxPaise ?? 10000000)) {
        if (status) status.textContent = SGBC.startFailed ?? "";
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.createSplitGroupBudgetChallenge, {
          p_group: groupId,
          p_category: byId(`sgbcCategory-${groupId}`).value,
          p_target_paise: targetPaise,
          p_period_kind: byId(`sgbcPeriod-${groupId}`).value,
        });
      if (status) status.textContent =
        error || result?.ok === false
          ? (SGBC.startFailed ?? "") : (SGBC.started ?? "");
      if (!error && result?.ok !== false)
        await loadSplitGroups();
    });
  });
  list.querySelectorAll(
    "[data-sgbc-opt-in], [data-sgbc-opt-out], [data-sgbc-close]")
    .forEach((btn) => {
      btn.addEventListener("click", async () => {
        const status = byId("splitGroupsStatus");
        btn.disabled = true;
        let result; let error; let done; let failed;
        if (btn.dataset.sgbcClose) {
          ({ data: result, error } = await supabase.rpc(
            RPCS.closeSplitGroupBudgetChallenge,
            { p_challenge: btn.dataset.sgbcClose }));
          done = SGBC.closed; failed = SGBC.closeFailed;
        } else {
          const optIn = Boolean(btn.dataset.sgbcOptIn);
          ({ data: result, error } = await supabase.rpc(
            RPCS.setSplitGroupBudgetChallengeOptIn, {
              p_challenge: btn.dataset.sgbcOptIn
                || btn.dataset.sgbcOptOut,
              p_opt_in: optIn }));
          done = optIn ? SGBC.optedIn : SGBC.optedOut;
          failed = SGBC.optFailed;
        }
        if (status) status.textContent =
          error || result?.ok === false
            ? (failed ?? "") : (done ?? "");
        if (!error && result?.ok !== false)
          await loadSplitGroups();
        else btn.disabled = false;
      });
    });
  // Budget challenge history category filter (v613
  // SMALL): plain category chips per group; count of
  // uses only.
  list.querySelectorAll("[data-sgbc-history-filter]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const raw = btn.dataset.sgbcHistoryFilter;
        const splitAt = raw.indexOf(":");
        const groupId = raw.slice(0, splitAt);
        const category = raw.slice(splitAt + 1);
        if ((budgetChallengeHistoryFilters.get(groupId)
            ?? "all") === category) return;
        budgetChallengeHistoryFilters.set(groupId, category);
        renderSplitGroups();
        void supabase?.rpc(
          RPCS.recordSplitBudgetChallengeHistoryCategoryFilter)
          ?.then(() => {}, () => {});
      });
    });
  // Group shopping list (v575 BIG) actions.
  const shoppingStatus = () => byId("splitGroupsStatus");
  list.querySelectorAll("[data-sgsh-search]").forEach((input) => {
    input.addEventListener("input", () => {
      const groupId = input.dataset.sgshSearch;
      shoppingSearches.set(groupId, input.value);
      const caret = input.selectionStart;
      renderSplitGroups();
      const next = byId(`sgshSearch-${groupId}`);
      if (next) {
        next.focus();
        try { next.setSelectionRange(caret, caret); }
        catch { /* search box only */ }
      }
    });
  });
  list.querySelectorAll("[data-sgsh-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [groupId, filter] = btn.dataset.sgshFilter.split(":");
      shoppingFilters.set(groupId, filter);
      renderSplitGroups();
      list.querySelector(
        `[data-sgsh-filter="${groupId}:${filter}"]`)?.focus();
    });
  });
  list.querySelectorAll("[data-sgsh-add]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const groupId = form.dataset.sgshAdd;
      const status = shoppingStatus();
      const estimated = parsePricePaise(
        byId(`sgshEstimated-${groupId}`).value);
      if (estimated === undefined) {
        status.textContent = SGSH.invalidPrice ?? "";
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.addSplitGroupShoppingItem, {
          p_group: groupId,
          p_name: byId(`sgshName-${groupId}`).value.trim(),
          p_qty: byId(`sgshQty-${groupId}`).value.trim(),
          p_estimated_paise: estimated,
          p_note: byId(`sgshNote-${groupId}`).value.trim(),
        });
      status.textContent = error || result?.ok === false
        ? (SGSH.addFailed ?? "") : (SGSH.added ?? "");
      if (!error && result?.ok !== false) {
        for (const part of ["Name", "Qty", "Estimated", "Note"]) {
          const field = byId(`sgsh${part}-${groupId}`);
          if (field) field.value = "";
        }
        await loadSplitGroups();
      }
    });
  });
  list.querySelectorAll("[data-sgsh-convert]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const groupId = form.dataset.sgshConvert;
      const status = shoppingStatus();
      const paidBy = byId(`sgshPaidBy-${groupId}`).value;
      const among = [...form.querySelectorAll(
        "input[id^=sgshAmong-]:checked")]
        .map((input) => input.value);
      if (!among.includes(paidBy)) among.push(paidBy);
      const { data: result, error } = await supabase.rpc(
        RPCS.convertSplitGroupShopping, {
          p_group: groupId,
          p_title: byId(`sgshTitle-${groupId}`).value.trim(),
          p_category: byId(`sgshCategory-${groupId}`).value,
          p_paid_by: paidBy,
          p_split_among: among,
        });
      status.textContent = error || result?.ok === false
        ? (SGSH.convertFailed ?? "") : (SGSH.converted ?? "");
      if (!error && result?.ok !== false)
        await loadSplitGroups();
    });
  });
  list.querySelectorAll(
    "[data-sgsh-bought], [data-sgsh-unmark],"
    + " [data-sgsh-delete], [data-sgsh-clear]")
    .forEach((btn) => {
      btn.addEventListener("click", async () => {
        const status = shoppingStatus();
        btn.disabled = true;
        let result; let error; let done; let failed;
        if (btn.dataset.sgshBought) {
          const itemId = btn.dataset.sgshBought;
          const actual = parsePricePaise(
            byId(`sgshActual-${itemId}`)?.value);
          if (actual === undefined) {
            status.textContent = SGSH.invalidPrice ?? "";
            btn.disabled = false;
            return;
          }
          ({ data: result, error } = await supabase.rpc(
            RPCS.setSplitGroupShoppingBought, {
              p_item: itemId, p_bought: true,
              p_actual_paise: actual }));
          done = SGSH.markedBought; failed = SGSH.boughtFailed;
        } else if (btn.dataset.sgshUnmark) {
          ({ data: result, error } = await supabase.rpc(
            RPCS.setSplitGroupShoppingBought, {
              p_item: btn.dataset.sgshUnmark,
              p_bought: false, p_actual_paise: null }));
          done = SGSH.unmarked; failed = SGSH.boughtFailed;
        } else if (btn.dataset.sgshDelete) {
          ({ data: result, error } = await supabase.rpc(
            RPCS.deleteSplitGroupShoppingItem,
            { p_item: btn.dataset.sgshDelete }));
          done = SGSH.deleted; failed = SGSH.deleteFailed;
        } else {
          ({ data: result, error } = await supabase.rpc(
            RPCS.clearSplitGroupShoppingBought,
            { p_group: btn.dataset.sgshClear }));
          done = SGSH.cleared; failed = SGSH.clearFailed;
        }
        status.textContent = error || result?.ok === false
          ? (failed ?? "") : (done ?? "");
        if (!error && result?.ok !== false)
          await loadSplitGroups();
        else btn.disabled = false;
      });
    });
  const renderGroupUneven = (form) => {
    const groupId = form.dataset.sgExpense;
    const box = form.querySelector(`[data-sg-uneven-box="${groupId}"]`);
    if (!box) return;
    const on = form.querySelector(`[data-sg-uneven="${groupId}"]`)?.checked;
    box.hidden = !on;
    if (!on) return;
    const group = splitGroups.find((entry) => entry.id === groupId);
    const paidBy = byId(`sgPaidBy-${groupId}`).value;
    const among = [...form.querySelectorAll("input[id^=sgAmong-]:checked")]
      .map((input) => input.value).filter((id) => id !== paidBy);
    if (!among.includes(paidBy)) among.unshift(paidBy);
    const typed = new Map([...form.querySelectorAll("[data-sg-uneven-input]")]
      .map((input) => [input.dataset.sgUnevenInput, input.value]));
    const amount = Number(byId(`sgAmount-${groupId}`).value) || 0;
    const equal = among.length && amount > 0
      ? String(Math.round((amount / among.length) * 100) / 100) : "";
    form.querySelector(`[data-sg-uneven-inputs="${groupId}"]`).innerHTML =
      among.map((id) => {
        const member = (group?.members || []).find((entry) => entry.id === id);
        const name = id === userId ? SPLIT_SEARCH.youLabel
          : `@${member?.username || ""}`;
        return `<label>${escapeHtml(fillUneven(UNEVEN.amountLabel, { name }))}` +
          `<input type="number" min="0" step="0.01" data-sg-uneven-input="${id}" ` +
          `value="${escapeHtml(typed.get(id) ?? equal)}"></label>`;
      }).join("");
    const entered = among.reduce((sum, id) =>
      sum + (Number(typed.get(id) ?? equal) || 0), 0);
    form.querySelector(`[data-sg-uneven-total="${groupId}"]`).textContent =
      among.length < 2 ? UNEVEN.needPeople : unevenTotalText(entered, amount);
  };
  list.querySelectorAll("[data-sg-expense]").forEach((form) => {
    form.addEventListener("change", () => renderGroupUneven(form));
    form.addEventListener("input", (event) => {
      if (event.target.matches("[data-sg-uneven-input]")
          || event.target.id.startsWith("sgAmount-")) {
        const groupId = form.dataset.sgExpense;
        const inputs = [...form.querySelectorAll("[data-sg-uneven-input]")];
        const entered = inputs.reduce((sum, input) =>
          sum + (Number(input.value) || 0), 0);
        const total = form.querySelector(`[data-sg-uneven-total="${groupId}"]`);
        if (total && inputs.length >= 2) {
          total.textContent = unevenTotalText(entered,
            Number(byId(`sgAmount-${groupId}`).value) || 0);
        }
      }
    });
  });
  list.querySelectorAll("[data-sg-equalise]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const form = btn.closest("[data-sg-expense]");
      const groupId = btn.dataset.sgEqualise;
      const inputs = [...form.querySelectorAll("[data-sg-uneven-input]")];
      const amount = Number(byId(`sgAmount-${groupId}`).value) || 0;
      const total = form.querySelector(`[data-sg-uneven-total="${groupId}"]`);
      if (inputs.length < 2 || amount <= 0) {
        if (total) total.textContent = inputs.length < 2
          ? UNEVEN.needPeople : UNEVEN.invalid;
        return;
      }
      equalShares(amount, inputs.length).forEach((value, i) => {
        inputs[i].value = value;
      });
      if (total) total.textContent =
        `${unevenTotalText(amount, amount)} ${EQUALISE.doneText ?? ""}`.trim();
      recordEqualise();
    });
  });
  list.querySelectorAll("[data-sg-comment]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const expenseId = form.dataset.sgComment;
      const status = byId("splitGroupsStatus");
      const input = byId(`sgComment-${expenseId}`);
      const body = input?.value.trim() || "";
      if (!body) return;
      const { data: result, error } = await supabase.rpc(
        RPCS.addSplitGroupExpenseComment,
        { p_expense: expenseId, p_body: body });
      if (error || !result?.ok) {
        status.textContent = SGA.commentFailed ?? "";
        return;
      }
      if (input) input.value = "";
      status.textContent = SGA.commented ?? "";
      await loadSplitGroups();
    });
  });
  list.querySelectorAll("[data-sgb-set]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const groupId = form.dataset.sgbSet;
      const status = byId("splitGroupsStatus");
      const amount = Number(byId(`sgbAmount-${groupId}`).value);
      if (!Number.isFinite(amount) || amount <= 0) {
        status.textContent = SGB.invalid;
        return;
      }
      const { error } = await supabase.rpc(RPCS.setSplitGroupBudget,
        { p_group: groupId, p_amount: Math.round(amount * 100) / 100 });
      status.textContent = error ? SGB.failed : SGB.saved;
      if (!error) await loadSplitGroups();
    });
  });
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
      const among = [...form.querySelectorAll("input[id^=sgAmong-]:checked")]
        .map((input) => input.value);
      if (!among.includes(paidBy)) among.push(paidBy);
      let shares = null;
      if (splitSettings.uneven
          && form.querySelector(`[data-sg-uneven="${groupId}"]`)?.checked) {
        if (among.length < 2) { status.textContent = UNEVEN.needPeople; return; }
        shares = readUnevenShares(among.map((id) => [id,
          form.querySelector(`[data-sg-uneven-input="${id}"]`)?.value ?? ""]),
          Number(byId(`sgAmount-${groupId}`).value));
        if (!shares) { status.textContent = UNEVEN.invalid; return; }
      }
      const editingId = editingProposals.get(groupId);
      const values = {
        p_title: byId(`sgTitle-${groupId}`).value.trim(),
        p_amount: Number(byId(`sgAmount-${groupId}`).value),
        p_category: byId(`sgCategory-${groupId}`).value,
        p_paid_by: paidBy,
        p_split_among: among,
        p_shares: shares,
      };
      const { data: result, error } = editingId
        ? await supabase.rpc(
            RPCS.editSplitGroupExpenseProposal,
            { p_proposal: editingId, ...values })
        : await supabase.rpc(RPCS.addSplitGroupExpense,
            { p_group: groupId, ...values });
      const failed = error || result?.ok === false;
      status.textContent = failed
        ? (editingId ? (SGEA.editFailed ?? "")
            : SG.expenseFailed)
        : editingId ? (SGEA.edited ?? "")
          : result?.status === "pending"
            ? (SGEA.proposed ?? "") : SG.expenseAdded;
      if (!failed) {
        editingProposals.delete(groupId);
        await loadSplitGroups();
      }
    });
  });
  list.querySelectorAll("[data-sgt-create]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const groupId = form.dataset.sgtCreate;
      const status = byId("splitGroupsStatus");
      const paidBy = byId(`sgtPaidBy-${groupId}`).value;
      const among = [...form.querySelectorAll("input[type=checkbox]:checked")]
        .map((input) => input.value);
      if (!among.includes(paidBy)) among.push(paidBy);
      const cadence = byId(`sgtCadence-${groupId}`).value;
      const { error } = await supabase.rpc(RPCS.createSplitGroupTemplate, {
        p_group: groupId,
        p_title: byId(`sgtTitle-${groupId}`).value.trim(),
        p_amount: Number(byId(`sgtAmount-${groupId}`).value),
        p_category: byId(`sgtCategory-${groupId}`).value,
        p_cadence: cadence,
        p_first_due: cadence === "once" ? null
          : byId(`sgtFirstDue-${groupId}`).value || null,
        p_paid_by: paidBy,
        p_split_among: among,
      });
      status.textContent = error ? SGT.createFailed : SGT.created;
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
  const tplApply = event.target.closest("[data-sgt-apply]")?.dataset.sgtApply;
  const tplPause = event.target.closest("[data-sgt-pause]")?.dataset.sgtPause;
  const tplDelete = event.target.closest("[data-sgt-delete]")?.dataset.sgtDelete;
  const budgetRemove = event.target.closest("[data-sgb-remove]")?.dataset.sgbRemove;
  const deleteComment = event.target.closest("[data-sg-delete-comment]")
    ?.dataset.sgDeleteComment;
  const markRead = event.target.closest("[data-sg-mark-read]")
    ?.dataset.sgMarkRead;
  const presetBtn = event.target.closest("[data-sgt-preset]");
  if (presetBtn) {
    const [groupId, presetId] = presetBtn.dataset.sgtPreset.split(":");
    const preset = (SGP.items || []).find((item) => item.id === presetId);
    if (!preset) return;
    byId(`sgtTitle-${groupId}`).value = preset.title;
    byId(`sgtCategory-${groupId}`).value = preset.category;
    byId(`sgtCadence-${groupId}`).value = preset.cadence;
    if (status) status.textContent = SGP.labels?.filled ?? "";
    byId(`sgtAmount-${groupId}`)?.focus();
    if (supabase && userId) void supabase.rpc(RPCS.recordSplitGroupPresetUse).then(() => {}, () => {});
    return;
  }
  const copyActivityBtn = event.target.closest("[data-sg-copy-activity]");
  if (copyActivityBtn) {
    const group = splitGroups.find(
      (entry) => entry.id === copyActivityBtn.dataset.sgCopyActivity);
    if (!group || !splitSettings.groupActivity
        || !splitSettings.groupActivityCopy) return;
    const members = group.members || [];
    const usernameOf = (id) => members.find((m) => m.id === id)?.username
      || (id === userId ? ownProfile?.username : null) || "member";
    const { entries, text } = groupActivityCopyText(group, usernameOf);
    if (!entries.length) return;
    try {
      await navigator.clipboard.writeText(text);
      copyActivityBtn.textContent = SGAC.copied ?? "";
      // Count only; group/members/amounts never leave this device.
      if (supabase && userId) void supabase.rpc(
        RPCS.recordSplitGroupActivityCopy,
        { p_group: group.id, p_entries: entries.length })
        .then(() => {}, () => {});
    } catch { copyActivityBtn.textContent = SGAC.failed ?? ""; }
    setTimeout(() => { copyActivityBtn.textContent = SGAC.label ?? ""; },
      SGAC.feedbackMs ?? 1800);
    return;
  }
  const copySettleBtn = event.target.closest("[data-sg-copy-settle]");
  if (copySettleBtn) {
    const group = splitGroups.find(
      (entry) => entry.id === copySettleBtn.dataset.sgCopySettle);
    if (!group || !splitSettings.groupSettleOptimizer
        || !splitSettings.groupSettleOptimizerCopy) return;
    const members = group.members || [];
    const usernameOf = (id) => members.find((m) => m.id === id)?.username
      || (id === userId ? ownProfile?.username : null) || "member";
    const plan = optimizeSettleTransfers(groupBalances(group));
    if (!plan.transfers.length) return;
    const total = plan.transfers.reduce((sum, t) => sum + t.amount, 0);
    const largest = Math.max(...plan.transfers.map((t) => t.amount));
    const pay = plan.transfers.filter((t) => t.from === userId);
    const receive = plan.transfers.filter((t) => t.to === userId);
    const payTotal = pay.reduce((sum, t) => sum + t.amount, 0);
    const receiveTotal = receive.reduce((sum, t) => sum + t.amount, 0);
    const yourLine = pay.length && receive.length
      ? sgFill(SGSO.yourBothLine,
          { pay: money(payTotal), receive: money(receiveTotal) })
      : pay.length ? sgFill(SGSO.yourPayLine,
          { amount: money(payTotal), count: pay.length })
      : receive.length ? sgFill(SGSO.yourReceiveLine,
          { amount: money(receiveTotal), count: receive.length })
      : (SGSO.yourNoneLine ?? "");
    const lines = settleOptimizerLines(plan, yourLine, total, largest);
    try {
      await navigator.clipboard.writeText(
        settleOptimizerCopyText(group, plan, lines, usernameOf));
      copySettleBtn.textContent = SGSOC.copied ?? "";
      // Count only; group/members/amounts never leave this device.
      if (supabase && userId) void supabase.rpc(
        RPCS.recordSplitSettleOptimizerCopy,
        { p_group: group.id, p_transfers: plan.transfers.length })
        .then(() => {}, () => {});
    } catch { copySettleBtn.textContent = SGSOC.failed ?? ""; }
    setTimeout(() => { copySettleBtn.textContent = SGSOC.label ?? ""; },
      SGSOC.feedbackMs ?? 2000);
    return;
  }
  const copyBtn = event.target.closest("[data-sg-copy-summary]");
  if (copyBtn) {
    const group = splitGroups.find((entry) => entry.id === copyBtn.dataset.sgCopySummary);
    if (!group) return;
    const members = group.members || [];
    const usernameOf = (id) => members.find((m) => m.id === id)?.username
      || (id === userId ? ownProfile?.username : null) || "member";
    const balances = groupBalances(group);
    const transfers = splitSettings.groupSettleOptimizer
      ? optimizeSettleTransfers(balances).transfers
      : settleAllTransfers(balances);
    const expenses = group.expenses || [];
    const total = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const lines = [
      sgFill(SGCS.heading, { name: group.name }),
      sgFill(SGCS.membersLine, { members: members.map((m) => `@${m.username || ""}`).join(", ") }),
      sgFill(expenses.length === 1 ? SGCS.totalLineOne : SGCS.totalLine,
        { count: expenses.length, total: money(total) }),
      SGCS.balancesTitle,
      ...[...balances.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
        .map(([id, value]) => sgFill(Math.abs(value) <= 0.005 ? SGCS.settledLine
          : value > 0 ? SGCS.isOwedLine : SGCS.owesLine,
          { username: usernameOf(id), amount: money(value) })),
      SGCS.settleTitle,
      ...(transfers.length ? transfers.map((t) => sgFill(SGCS.settleLine,
        { from: usernameOf(t.from), to: usernameOf(t.to), amount: money(t.amount) }))
        : [SGCS.allSettled]),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      copyBtn.textContent = SGCS.copied;
      if (supabase && userId) void supabase.rpc(RPCS.recordSplitGroupCopySummary).then(() => {}, () => {});
    } catch { copyBtn.textContent = SGCS.failed; }
    setTimeout(() => { copyBtn.textContent = SGCS.label; }, SGCS.feedbackMs ?? 1600);
    return;
  }
  if (!settle && !leave && !deleteGroup && !remove && !deleteExpense
      && !tplApply && !tplPause && !tplDelete && !budgetRemove
      && !deleteComment && !markRead) return;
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
  } else if (tplApply) {
    const { error } = await supabase.rpc(RPCS.applySplitGroupTemplate,
      { p_template: tplApply });
    status.textContent = error ? SGT.addFailed : SGT.added;
    if (!error) await loadSplitGroups();
  } else if (tplPause) {
    const [templateId, paused] = tplPause.split(":");
    const { error } = await supabase.rpc(RPCS.setSplitGroupTemplatePaused,
      { p_template: templateId, p_paused: paused === "1" });
    status.textContent = error ? SGT.pauseFailed
      : paused === "1" ? SGT.pausedLine : SGT.resume;
    if (!error) await loadSplitGroups();
  } else if (tplDelete) {
    if (!window.confirm(SGT.deleteConfirm)) return;
    const { error } = await supabase.rpc(RPCS.deleteSplitGroupTemplate,
      { p_template: tplDelete });
    status.textContent = error ? SGT.deleteFailed : SGT.deleted;
    if (!error) await loadSplitGroups();
  } else if (budgetRemove) {
    const { error } = await supabase.rpc(RPCS.deleteSplitGroupBudget,
      { p_group: budgetRemove });
    status.textContent = error ? SGB.failed : SGB.removed;
    if (!error) await loadSplitGroups();
  } else if (deleteComment) {
    const { data: result, error } = await supabase.rpc(
      RPCS.deleteSplitGroupExpenseComment, { p_id: deleteComment });
    status.textContent = error || !result?.ok
      ? (SGA.deleteFailed ?? "") : (SGA.deleted ?? "");
    if (!error && result?.ok) await loadSplitGroups();
  } else if (markRead) {
    const { data: result, error } = await supabase.rpc(
      RPCS.markSplitGroupCommentsRead, { p_group: markRead });
    status.textContent = error || !result?.ok
      ? (SGA.markReadFailed ?? "") : (SGA.markedRead ?? "");
    if (!error && result?.ok) await loadSplitGroups();
  } else if (deleteExpense) {
    const { error } = await supabase.rpc(RPCS.deleteSplitGroupExpense,
      { p_expense: deleteExpense });
    status.textContent = error ? SG.expenseDeleteFailed : SG.expenseDeleted;
    if (!error) { await cleanupOwnReceipts("group", deleteExpense); await loadSplitGroups(); }
  }
});


// --- Split recurring expenses (weekly/monthly shared templates) ----
// Server truth via my_split_recurring, which also adds due ones as
// normal shared expenses on open (no background scheduler). Plain
// text and existing split rows/chips only; copy central in
// SPLIT_RECURRING.
const SR = SPLIT_RECURRING.labels;
const SRF = SPLIT_RECURRING.forecast ?? {};
const SRFC = SRF.copy ?? {};
let splitRecurringForecast = null;
let splitRecurringForecastState = "idle";
let splitRecurringForecastCounted = false;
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
    void loadSplitRecurringForecast();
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
    renderSplitRecurringForecast();
    return;
  }
  if (!splitSettings.recurring) {
    form.hidden = true;
    list.innerHTML = `<p class="split-empty">${SR.off}</p>` +
      splitRecurring.map((tpl) => recurringHtml(tpl, true)).join("");
    renderSplitRecurringForecast();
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
  renderSplitRecurringForecast();
}

// Recurring forecast (SPLIT_RECURRING.forecast): next 30 days
// from your own templates, server-expanded; plain rows only.
async function loadSplitRecurringForecast() {
  if (!supabase || !userId || !splitSettings.recurring
      || !splitSettings.recurringForecast) {
    renderSplitRecurringForecast();
    return;
  }
  if (!splitRecurringForecast) {
    splitRecurringForecastState = "loading";
    renderSplitRecurringForecast();
  }
  try {
    const { data: result, error } = await supabase.rpc(
      RPCS.mySplitRecurringForecast,
      { p_count: !splitRecurringForecastCounted });
    if (error || !result) throw error ?? new Error("forecast");
    splitRecurringForecastCounted = true;
    if (result.enabled === false) {
      splitSettings.recurringForecast = false;
      splitRecurringForecast = null;
    } else {
      splitRecurringForecast = result;
    }
    splitRecurringForecastState = "ready";
  } catch (error) {
    console.warn("Split recurring forecast could not load.", error);
    splitRecurringForecastState = "unavailable";
  }
  renderSplitRecurringForecast();
}

function renderSplitRecurringForecast() {
  const box = byId("splitRecurringForecast");
  if (!box) return;
  const days = SRF.days ?? 30;
  if (!splitSettings.enabled || !splitSettings.recurring
      || !splitSettings.recurringForecast || !userId
      || (splitRecurringLoaded && !splitRecurring.length)) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  const head = `<h3>${escapeHtml(SRF.title ?? "")}</h3>`;
  if (splitRecurringForecastState === "unavailable"
      && !splitRecurringForecast) {
    box.innerHTML = head + `<p class="split-empty">${escapeHtml(
      srFill(SRF.unavailableLine ?? "", { days }))}</p>`;
    return;
  }
  if (!splitRecurringForecast) {
    box.innerHTML = head + `<p class="split-empty">${escapeHtml(
      srFill(SRF.loadingLine ?? "", { days }))}</p>`;
    return;
  }
  const due = Array.isArray(splitRecurringForecast.due)
    ? splitRecurringForecast.due : [];
  if (!due.length) {
    box.innerHTML = head + `<p class="split-empty">${escapeHtml(
      srFill(SRF.emptyLine ?? "", { days }))}</p>`;
    return;
  }
  const summary = srFill(SRF.summaryLine ?? "", {
        count: due.length, days,
        total: money(splitRecurringForecast.total),
        share: money(splitRecurringForecast.yourShare),
        pay: money(splitRecurringForecast.youPay) });
  // Copy recurring forecast (SRF.copy): heading, summary and
  // one line per due item, clipboard only; count-only record.
  const copyButton = splitSettings.recurringForecastCopy
    ? `<button type="button" class="split-group-action" id="splitRecurringForecastCopy">${escapeHtml(SRFC.label ?? "")}</button>`
    : "";
  box.innerHTML = head + copyButton
    + `<p class="split-empty">${escapeHtml(srFill(SRF.summaryLine ?? "", {
        count: due.length, days,
        total: money(splitRecurringForecast.total),
        share: money(splitRecurringForecast.yourShare),
        pay: money(splitRecurringForecast.youPay) }))}</p>`
    + due.map((item) => `<div class="split-expense-row">
        <div><strong>${escapeHtml(item.title)}</strong>
        <small>${escapeHtml(srFill(SRF.rowLine ?? "", {
          date: srDate(item.date),
          cadence: item.cadence === "weekly" ? SR.everyWeek : SR.everyMonth,
          username: item.paidByUsername || "member",
          share: money(item.yourShare) }))}</small></div>
        <span>${money(item.amount)}</span>
      </div>`).join("");
  const copyEl = byId("splitRecurringForecastCopy");
  if (copyEl) copyEl.addEventListener("click", async () => {
    if (!splitSettings.recurringForecastCopy) return;
    try {
      await navigator.clipboard.writeText([
        SRFC.heading ?? "", summary,
        ...due.map((item) => srFill(SRFC.rowLine ?? "", {
          date: srDate(item.date), title: item.title,
          amount: money(item.amount), share: money(item.yourShare) })),
      ].join("\n"));
      copyEl.textContent = SRFC.copiedLabel ?? "";
      void supabase.rpc(RPCS.recordSplitRecurringForecastCopy,
        { p_items: due.length }).catch(() => {});
    } catch { copyEl.textContent = SRFC.failedLabel ?? ""; }
    setTimeout(() => { copyEl.textContent = SRFC.label ?? ""; },
      SRFC.feedbackMs ?? 2500);
  });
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
