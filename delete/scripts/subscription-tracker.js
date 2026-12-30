// Split subscription tracker (v626 BIG): your own
// subscriptions only, never public -- name, amount
// stored as integer paise, central cycle, next
// renewal date, category from the central Split
// categories and central status. Search plus
// status and category filters and a plain
// monthly-equivalent line for your active ones.
// No reminders and no payment action. Own-only,
// no public counts. Copy and limits central in
// SPLIT.subscriptions. Signed-out hides the card
// (no sign-in prompt); text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, SPLIT }
  from "./config.js";
import { supabase } from "./supabase.js";

const ST = SPLIT.subscriptions ?? {};
const CATEGORIES = SPLIT.budgets?.categories ?? [];
const card = document.querySelector(
  "#splitSubscriptionsCard");
const panel = document.querySelector(
  "#splitSubscriptions");
if (card && panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // rupee text to integer paise, paise formatting,
  // monthly-equivalent total and search/filter match.
  function subscriptionPaise(value, cfg) {
    const text = String(value ?? "").trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const [rupees, fraction = ""] = text.split(".");
    const paise = Number(rupees) * 100
      + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(paise) || paise <= 0
        || paise > (Number(cfg?.amountMaxPaise)
          || 100000000)) return null;
    return paise;
  }
  function subscriptionMoney(paise) {
    const value = Number(paise) || 0;
    return `₹${(value / 100).toLocaleString("en-IN", {
      minimumFractionDigits: value % 100 ? 2 : 0,
      maximumFractionDigits: 2 })}`;
  }
  function subscriptionMonthlyPaise(items, cycles) {
    const perYear = new Map((cycles ?? [])
      .map(([id, , count]) => [id, Number(count) || 0]));
    const yearly = (items ?? [])
      .filter((item) => item?.status === "active")
      .reduce((sum, item) => sum
        + (Number(item.amountPaise) || 0)
          * (perYear.get(item.cycle) || 0), 0);
    return Math.round(yearly / 12);
  }
  function subscriptionRenewalSoon(item, today,
      windowDays) {
    if (item?.status !== "active"
        || !subscriptionValidDate(item?.renewalDate)
        || !subscriptionValidDate(today)) return false;
    const start = Date.parse(`${today}T00:00:00Z`);
    const end = start
      + Math.max(0, Number(windowDays) || 0) * 86400000;
    const when = Date.parse(
      `${item.renewalDate}T00:00:00Z`);
    return when >= start && when <= end;
  }
  function subscriptionMatches(item, query, status,
      category, renewalSoon = false, today = "",
      windowDays = 0) {
    if (status && status !== "all"
        && item?.status !== status) return false;
    if (category && category !== "all"
        && item?.category !== category) return false;
    if (renewalSoon && !subscriptionRenewalSoon(
        item, today, windowDays)) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.name, item?.category]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function subscriptionValidDate(value) {
    const text = String(value ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const date = new Date(`${text}T00:00:00Z`);
    return !Number.isNaN(date.getTime())
      && date.toISOString().slice(0, 10) === text;
  }

  const localToday = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
      + `-${pad(now.getDate())}`;
  };
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";

  panel.innerHTML = `
    <h2 data-st-title></h2>
    <p class="split-empty" data-st-intro></p>
    <form data-st-form>
      <div class="split-form-row">
        <label><span data-st-name-label></span><input name="name" data-st-name autocomplete="off"></label>
        <label><span data-st-amount-label></span><input name="amount" type="number" data-st-amount autocomplete="off"></label>
      </div>
      <div class="split-form-row">
        <label><span data-st-cycle-label></span><select name="cycle" data-st-cycle></select></label>
        <label><span data-st-renewal-label></span><input name="renewal" type="date" data-st-renewal></label>
      </div>
      <div class="split-form-row">
        <label><span data-st-category-label></span><select name="category" data-st-category></select></label>
        <label><span data-st-status-label></span><select name="status" data-st-status></select></label>
      </div>
      <button type="submit" class="split-primary-btn" data-st-add></button>
      <button type="button" class="split-text-btn" data-st-cancel hidden></button>
    </form>
    <p role="status" data-st-message></p>
    <p class="split-empty" data-st-monthly></p>
    <div data-st-search-row>
      <label><span data-st-search-label></span>
      <input type="search" data-st-search></label>
    </div>
    <div data-st-status-filter></div>
    <div data-st-category-filter></div>
    <div data-st-renewal-soon></div>
    <div data-st-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-st-title]").textContent = ST.title ?? "";
  q("[data-st-intro]").textContent = ST.intro ?? "";
  const form = q("[data-st-form]");
  const nameInput = q("[data-st-name]");
  q("[data-st-name-label]").textContent = ST.nameLabel ?? "";
  nameInput.placeholder = ST.namePlaceholder ?? "";
  nameInput.maxLength = ST.nameMaxLength ?? 80;
  const amountInput = q("[data-st-amount]");
  q("[data-st-amount-label]").textContent =
    ST.amountLabel ?? "";
  amountInput.placeholder = ST.amountPlaceholder ?? "";
  amountInput.min = String(1 / 100);
  amountInput.max = String(
    (Number(ST.amountMaxPaise) || 100000000) / 100);
  amountInput.step = String(1 / 100);
  const cycleSelect = q("[data-st-cycle]");
  q("[data-st-cycle-label]").textContent = ST.cycleLabel ?? "";
  for (const [id, label] of ST.cycles ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    cycleSelect.append(option);
  }
  const renewalInput = q("[data-st-renewal]");
  q("[data-st-renewal-label]").textContent =
    ST.renewalLabel ?? "";
  const categorySelect = q("[data-st-category]");
  q("[data-st-category-label]").textContent =
    ST.categoryLabel ?? "";
  for (const category of CATEGORIES) {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    categorySelect.append(option);
  }
  const statusSelect = q("[data-st-status]");
  q("[data-st-status-label]").textContent =
    ST.statusLabel ?? "";
  for (const [id, label] of ST.statuses ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    statusSelect.append(option);
  }
  const addButton = q("[data-st-add]");
  addButton.textContent = ST.addLabel ?? "";
  const cancelButton = q("[data-st-cancel]");
  cancelButton.textContent = ST.cancelEditLabel ?? "";
  const message = q("[data-st-message]");
  const monthlyLine = q("[data-st-monthly]");
  const searchInput = q("[data-st-search]");
  q("[data-st-search-label]").textContent =
    ST.searchLabel ?? "";
  searchInput.placeholder = ST.searchPlaceholder ?? "";
  searchInput.maxLength = ST.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", ST.searchLabel ?? "");
  const statusRow = q("[data-st-status-filter]");
  const categoryRow = q("[data-st-category-filter]");
  const renewalSoonRow = q("[data-st-renewal-soon]");
  const list = q("[data-st-list]");

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter = "all";
  let categoryFilter = "all";
  let renewalSoonOnly = false;
  let renewalSoonEnabled = true;
  let editingId = null;
  let signature = "";
  const busy = new Set();

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, onClick, disabled = false) {
    const button = text("button", "split-text-btn", label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  function filterRow(row, label, values, current, pick) {
    row.replaceChildren();
    if (!enabled || !items.length) return;
    row.append(text("p", "split-empty", label));
    for (const [value, chipLabel] of values) {
      const chip = actionButton(
        value === current ? `${chipLabel} ✓` : chipLabel,
        () => {
          if (value !== current) pick(value);
        });
      chip.setAttribute("aria-pressed",
        String(value === current));
      row.append(chip, document.createTextNode(" "));
    }
  }

  function render() {
    form.hidden = !enabled;
    q("[data-st-search-row]").hidden = !enabled;
    addButton.textContent = editingId
      ? (ST.saveLabel ?? "") : (ST.addLabel ?? "");
    cancelButton.hidden = !editingId;
    if (!enabled || !renewalSoonEnabled) {
      renewalSoonOnly = false;
    }
    if (!enabled) {
      statusFilter = "all";
      categoryFilter = "all";
      searchQuery = "";
      if (searchInput.value) searchInput.value = "";
    }
    if (statusFilter !== "all" && !(ST.statuses ?? [])
        .some(([id]) => id === statusFilter)) {
      statusFilter = "all";
    }
    if (categoryFilter !== "all"
        && !CATEGORIES.includes(categoryFilter)) {
      categoryFilter = "all";
    }
    const monthly = subscriptionMonthlyPaise(
      items, ST.cycles);
    monthlyLine.textContent = !loaded || failed
      ? "" : monthly > 0
        ? fill(ST.monthlyLine,
          { amount: subscriptionMoney(monthly) })
        : (ST.monthlyEmptyLine ?? "");
    filterRow(statusRow, ST.statusFilterLabel ?? "",
      [["all", ST.allLabel ?? "All"], ...(ST.statuses ?? [])],
      statusFilter, (value) => {
        statusFilter = value;
        render();
      });
    filterRow(categoryRow, ST.categoryFilterLabel ?? "",
      [["all", ST.allLabel ?? "All"],
        ...CATEGORIES.map((category) =>
          [category, category])],
      categoryFilter, (value) => {
        categoryFilter = value;
        render();
      });
    renewalSoonRow.replaceChildren();
    if (enabled && renewalSoonEnabled && items.length) {
      const label = ST.renewalSoon?.label ?? "";
      const toggle = actionButton(
        renewalSoonOnly ? `${label} \u2713` : label, () => {
          renewalSoonOnly = !renewalSoonOnly;
          if (renewalSoonOnly
              && RPCS.recordSplitSubscriptionRenewalSoon) {
            void Promise.resolve(supabase.rpc(
              RPCS.recordSplitSubscriptionRenewalSoon))
              .catch(() => {});
          }
          render();
        });
      toggle.setAttribute("aria-pressed",
        String(renewalSoonOnly));
      renewalSoonRow.append(toggle);
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "split-empty",
        ST.loading ?? ""));
      return;
    }
    if (failed && !items.length) {
      list.append(text("p", "split-empty",
        ST.unavailable ?? ""));
      list.append(actionButton(ST.retryLabel ?? "Try again",
        () => void load(false, true)));
      return;
    }
    if (!enabled) {
      list.append(text("p", "split-empty",
        ST.featureOff ?? ""));
    }
    const visible = items
      .filter((item) => subscriptionMatches(item,
        enabled ? searchQuery : "",
        enabled ? statusFilter : "all",
        enabled ? categoryFilter : "all",
        enabled && renewalSoonEnabled && renewalSoonOnly,
        localToday(), ST.renewalSoon?.windowDays))
      .sort((a, b) =>
        String(a.renewalDate ?? "")
          .localeCompare(String(b.renewalDate ?? ""))
        || String(a.name ?? "")
          .localeCompare(String(b.name ?? "")));
    if (!visible.length) {
      list.append(text("p", "split-empty",
        !items.length ? (ST.empty ?? "")
          : renewalSoonOnly
            ? (ST.renewalSoon?.empty ?? ST.emptySearch ?? "")
            : (ST.emptySearch ?? "")));
      return;
    }
    if (editingId) {
      list.append(text("p", "split-empty",
        ST.editingLine ?? ""));
    }
    for (const item of visible) {
      const box = document.createElement("div");
      box.className = "split-expense-row";
      const body = document.createElement("div");
      body.append(text("strong", "", fill(ST.itemLine, {
        name: item.name,
        amount: subscriptionMoney(item.amountPaise),
        cycle: labelOf(ST.cycles, item.cycle),
      })));
      body.append(text("small", "", fill(ST.detailLine, {
        category: item.category,
        status: labelOf(ST.statuses, item.status),
        date: item.renewalDate,
      })));
      const actions = document.createElement("small");
      if (enabled) {
        actions.append(actionButton(ST.editLabel, () => {
          editingId = item.id;
          nameInput.value = item.name ?? "";
          amountInput.value =
            String((Number(item.amountPaise) || 0) / 100);
          cycleSelect.value = item.cycle
            ?? cycleSelect.value;
          renewalInput.value = item.renewalDate ?? "";
          categorySelect.value = item.category
            ?? categorySelect.value;
          statusSelect.value = item.status
            ?? statusSelect.value;
          render();
          nameInput.focus();
        }), document.createTextNode(" "));
      }
      actions.append(actionButton(ST.deleteLabel, async () => {
        if (!window.confirm(ST.deleteLabel ?? "")) return;
        if (busy.has(item.id)) return;
        busy.add(item.id);
        render();
        const { data, error } = await supabase.rpc(
          RPCS.deleteSplitSubscription,
          { p_id: item.id });
        busy.delete(item.id);
        if (error || data?.ok === false) {
          message.textContent = ST.deleteFailed ?? "";
          render();
          return;
        }
        if (editingId === item.id) {
          editingId = null;
          form.reset();
        }
        message.textContent = ST.deleted ?? "";
        await load(false, true);
      }, busy.has(item.id)));
      body.append(actions);
      box.append(body);
      list.append(box);
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        card.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.mySplitSubscriptions,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.subscriptions)
        ? result.subscriptions : [];
      const nextEnabled = result?.enabled !== false;
      const nextRenewalSoonEnabled =
        result?.renewalSoonEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextRenewalSoonEnabled, next]);
      enabled = nextEnabled;
      renewalSoonEnabled = nextRenewalSoonEnabled;
      if (!enabled || !renewalSoonEnabled) {
        renewalSoonOnly = false;
      }
      items = next;
      loaded = true;
      failed = false;
      card.hidden = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn(
        "Subscriptions could not load.", error);
      loaded = true;
      failed = true;
      card.hidden = false;
      render();
    }
  }

  cancelButton.addEventListener("click", () => {
    editingId = null;
    form.reset();
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const paise = subscriptionPaise(amountInput.value, ST);
    if (!name || name.length > (ST.nameMaxLength ?? 80)
        || paise === null
        || !(ST.cycles ?? []).some(
          ([id]) => id === cycleSelect.value)
        || !subscriptionValidDate(renewalInput.value)
        || !CATEGORIES.includes(categorySelect.value)
        || !(ST.statuses ?? []).some(
          ([id]) => id === statusSelect.value)) {
      message.textContent = ST.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = ST.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.saveSplitSubscription, {
        p_id: editingId,
        p_name: name,
        p_amount_paise: paise,
        p_cycle: cycleSelect.value,
        p_renewal_date: renewalInput.value,
        p_category: categorySelect.value,
        p_status: statusSelect.value,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = ST.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (ST.saved ?? "") : (ST.added ?? "");
    await load(false, true);
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.splitSubscriptionsLive
        || "split-subscriptions-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.splitSubscriptions },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(ST.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
