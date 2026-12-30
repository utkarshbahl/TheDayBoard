// Mess group order pooling (v587 BIG): create an order
// pool (place, title, order-by, note), invite by
// @username or join by code, members add/edit/delete
// their own items (name, quantity, price each in
// integer paise), organiser locks, marks ordered then
// delivered, and converts a delivered pool into ONE
// shared Split expense with uneven shares exactly in
// paise (each member owes their own item total, payer
// selectable). Member-only details (RLS + RPCs),
// blocked excluded, @username labels, plain text via
// textContent, no payment, ratings or public counts.
// Copy/limits central in MESS_MENU.orderPool.
// Signed-out hides the panel (no sign-in prompt).
import { RPCS, TABLES, CHANNELS, MESS_MENU }
  from "./config.js";
import { supabase } from "./supabase.js";

const OP = MESS_MENU.orderPool ?? {};
const panel = document.querySelector("#messOrderPool");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value ?? "")),
    text ?? "");
  // Pure helpers (unit-tested by extraction): list
  // membership, search, paise totals/shares, money text.
  function orderPoolInList(pool, list) {
    if (!pool) return false;
    const active = ["open", "locked", "ordered"]
      .includes(pool.status);
    if (list === "open") {
      return active
        && ["invited", "joined"].includes(pool.myStatus);
    }
    if (list === "mine") {
      return Boolean(pool.mine)
        && !["delivered", "converted"].includes(pool.status);
    }
    if (list === "joined") {
      return !pool.mine && pool.myStatus === "joined"
        && !["delivered", "converted"].includes(pool.status);
    }
    if (list === "delivered") {
      return ["delivered", "converted"].includes(pool.status)
        && pool.myStatus === "joined";
    }
    return false;
  }
  // Status filter (v588 SMALL): plain central options;
  // delivered covers converted, closed is cancelled.
  function orderPoolMatchesStatus(pool, status) {
    if (!status) return true;
    if (status === "delivered") {
      return ["delivered", "converted"].includes(pool?.status);
    }
    if (status === "closed") return pool?.status === "cancelled";
    return pool?.status === status;
  }
  function orderPoolMatchesSearch(pool, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    const members = (pool?.members ?? [])
      .map((member) => member.username);
    return [pool?.place, pool?.title,
      pool?.organiserUsername, ...members]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  function orderPoolMemberTotals(pool) {
    const totals = {};
    for (const item of pool?.items ?? []) {
      const key = String(item.username ?? "").toLowerCase();
      totals[key] = (totals[key] ?? 0)
        + (Number(item.qty) || 0)
        * (Number(item.pricePaise) || 0);
    }
    return totals;
  }
  function orderPoolTotalPaise(pool) {
    return Object.values(orderPoolMemberTotals(pool))
      .reduce((sum, value) => sum + value, 0);
  }
  // Uneven Split shares in paise: joined members with
  // items owe their own total; the payer is always a
  // participant, even with no items of their own.
  function orderPoolSharesPaise(pool, payerUsername) {
    const totals = orderPoolMemberTotals(pool);
    const payer = String(payerUsername ?? "").toLowerCase();
    const shares = {};
    for (const member of pool?.members ?? []) {
      if (member.status !== "joined") continue;
      const key = String(member.username ?? "").toLowerCase();
      if (key === payer || (totals[key] ?? 0) > 0) {
        shares[key] = totals[key] ?? 0;
      }
    }
    return shares;
  }
  function rupeesTextToPaise(value) {
    const text = String(value ?? "").trim()
      .replace(/^[₹\s]+/, "");
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const [rupees, paise = ""] = text.split(".");
    return Number(rupees) * 100
      + Number(paise.padEnd(2, "0"));
  }
  function paiseToMoneyText(paise, prefix) {
    const value = Math.round(Number(paise) || 0);
    const rupees = Math.floor(value / 100);
    const rest = String(value % 100).padStart(2, "0");
    return `${prefix ?? ""}${rupees}.${rest}`;
  }
  function orderPoolTimeValid(value, nowMs, maxDaysAhead) {
    const time = new Date(value ?? "").getTime();
    if (!Number.isFinite(time)) return false;
    const max = nowMs + (Number(maxDaysAhead) || 30) * 86400000;
    return time > nowMs && time <= max;
  }
  const money = (paise) =>
    paiseToMoneyText(paise, OP.moneyPrefix ?? "");
  const when = (value) => {
    const date = new Date(value ?? "");
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined,
        { dateStyle: "medium", timeStyle: "short" }) : "";
  };

  panel.innerHTML = `
    <h2 data-op-title></h2>
    <p class="mess-favourites-note" data-op-hint></p>
    <p class="mess-favourites-today" data-op-create-title></p>
    <form class="mess-favourites-form" data-op-create>
      <label><span data-op-place-label></span>
        <input data-op-place required autocomplete="off"></label>
      <label><span data-op-pool-title-label></span>
        <input data-op-pool-title required autocomplete="off"></label>
      <label><span data-op-order-by-label></span>
        <input data-op-order-by type="datetime-local" required></label>
      <label><span data-op-note-label></span>
        <input data-op-note autocomplete="off"></label>
      <button class="mess-favourites-add" type="submit"
        data-op-create-btn></button>
    </form>
    <p class="mess-favourites-today" data-op-join-title></p>
    <form class="mess-favourites-form" data-op-join>
      <label><span data-op-join-code-label></span>
        <input data-op-join-code required autocomplete="off"></label>
      <button class="mess-favourites-add" type="submit"
        data-op-join-btn></button>
    </form>
    <p class="mess-favourites-note" data-op-message
      role="status"></p>
    <div class="mess-favourites-form" data-op-tabs
      role="tablist"></div>
    <form class="mess-favourites-form"
      data-op-status-filter-row>
      <label><span data-op-status-filter-label></span>
        <select data-op-status-filter></select></label>
    </form>
    <form class="mess-favourites-form" data-op-search-form>
      <label><span data-op-search-label></span>
        <input data-op-search autocomplete="off"></label>
    </form>
    <div data-op-list></div>`;
  const el = (name) => panel.querySelector(`[data-op-${name}]`);
  el("title").textContent = OP.title ?? "";
  el("hint").textContent = OP.hint ?? "";
  el("create-title").textContent = OP.createTitle ?? "";
  el("place-label").textContent = OP.placeLabel ?? "";
  el("place").placeholder = OP.placePlaceholder ?? "";
  el("place").maxLength = OP.placeMax ?? 80;
  el("pool-title-label").textContent = OP.poolTitleLabel ?? "";
  el("pool-title").placeholder = OP.poolTitlePlaceholder ?? "";
  el("pool-title").maxLength = OP.titleMax ?? 80;
  el("order-by-label").textContent = OP.orderByLabel ?? "";
  el("note-label").textContent = OP.noteLabel ?? "";
  el("note").placeholder = OP.notePlaceholder ?? "";
  el("note").maxLength = OP.noteMax ?? 300;
  el("create-btn").textContent = OP.createLabel ?? "";
  el("join-title").textContent = OP.joinTitle ?? "";
  el("join-code-label").textContent = OP.joinCodeLabel ?? "";
  el("join-code").placeholder = OP.joinCodePlaceholder ?? "";
  el("join-code").maxLength = OP.codeMax ?? 12;
  el("join-btn").textContent = OP.joinLabel ?? "";
  el("search-label").textContent = OP.searchLabel ?? "";
  const statusFilterRow = el("status-filter-row");
  const statusFilterSelect = el("status-filter");
  el("status-filter-label").textContent =
    OP.statusFilter?.label ?? "";
  statusFilterSelect.setAttribute("aria-label",
    OP.statusFilter?.label ?? "");
  for (const [value, label] of OP.statusFilter?.options ?? []) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    statusFilterSelect.append(option);
  }
  el("search").placeholder = OP.searchPlaceholder ?? "";
  el("search").maxLength = OP.searchMax ?? 120;
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  message.textContent = OP.loading ?? "";

  let pools = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let counted = false;
  let activeList = "open";
  let statusFilter = "";
  let statusFilterEnabled = true;
  let statusFilterCounted = false;
  let signature = "";
  const busy = new Set();
  const editing = new Set();

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, onClick, disabled = false) {
    const button = text("button", "mess-favourites-remove",
      label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function act(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return null;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? OP.actionFailed ?? "";
      render();
      return null;
    }
    if (doneText) message.textContent = doneText;
    signature = "";
    await load();
    return data;
  }
  function field(labelText, input) {
    const wrap = document.createElement("label");
    wrap.append(text("span", "", labelText), input);
    return wrap;
  }
  function itemForm(pool, item, drafts) {
    const form = document.createElement("form");
    form.className = "mess-favourites-form";
    const name = document.createElement("input");
    name.required = true;
    name.autocomplete = "off";
    name.placeholder = OP.itemNamePlaceholder ?? "";
    name.maxLength = OP.itemNameMax ?? 80;
    name.value = drafts[`item-name:${pool.id}:${item?.id ?? "new"}`]
      ?? item?.name ?? "";
    name.dataset.opDraft =
      `item-name:${pool.id}:${item?.id ?? "new"}`;
    const qty = document.createElement("input");
    qty.type = "number";
    qty.required = true;
    qty.min = String(OP.qtyMin ?? 1);
    qty.max = String(OP.qtyMax ?? 99);
    qty.step = "1";
    qty.value = drafts[`item-qty:${pool.id}:${item?.id ?? "new"}`]
      ?? item?.qty ?? 1;
    qty.dataset.opDraft =
      `item-qty:${pool.id}:${item?.id ?? "new"}`;
    const price = document.createElement("input");
    price.required = true;
    price.inputMode = "decimal";
    price.autocomplete = "off";
    price.placeholder = OP.itemPricePlaceholder ?? "";
    price.value =
      drafts[`item-price:${pool.id}:${item?.id ?? "new"}`]
      ?? (item ? paiseToMoneyText(item.pricePaise, "") : "");
    price.dataset.opDraft =
      `item-price:${pool.id}:${item?.id ?? "new"}`;
    const submit = text("button", "mess-favourites-add",
      item ? OP.itemSaveLabel : OP.itemAddLabel);
    submit.type = "submit";
    form.append(field(OP.itemNameLabel ?? "", name),
      field(OP.itemQtyLabel ?? "", qty),
      field(OP.itemPriceLabel ?? "", price), submit);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const paise = rupeesTextToPaise(price.value);
      const quantity = Number(qty.value);
      if (!name.value.trim() || paise === null
          || paise < (OP.pricePaiseMin ?? 1)
          || paise > (OP.pricePaiseMax ?? 10000000)
          || !Number.isInteger(quantity)
          || quantity < (OP.qtyMin ?? 1)
          || quantity > (OP.qtyMax ?? 99)) {
        message.textContent = OP.itemFailed ?? "";
        return;
      }
      submit.disabled = true;
      const result = await act(
        `item:${pool.id}:${item?.id ?? "new"}`,
        RPCS.saveMessOrderPoolItem, {
          p_pool_id: pool.id, p_item_id: item?.id ?? null,
          p_name: name.value.trim(), p_qty: quantity,
          p_price_paise: paise,
        }, item ? OP.itemSaved : OP.itemAdded, OP.itemFailed);
      submit.disabled = false;
      if (result && item) editing.delete(item.id);
      if (result && !item) {
        name.value = "";
        price.value = "";
        qty.value = "1";
      }
    });
    return form;
  }

  function renderPool(pool, drafts) {
    const box = document.createElement("div");
    box.append(text("p", "mess-favourites-today",
      fill(OP.poolLine, {
        title: pool.title ?? "", place: pool.place ?? "",
      })));
    box.append(text("p", "mess-favourites-note",
      fill(OP.whenLine, {
        when: when(pool.orderBy),
        status: OP.statusLabels?.[pool.status] ?? pool.status,
      })));
    box.append(text("p", "mess-favourites-note",
      fill(OP.organiserLine, {
        username: pool.organiserUsername ?? "",
      })));
    if (pool.note) {
      box.append(text("p", "mess-favourites-note",
        fill(OP.noteLine, { note: pool.note })));
    }
    if (pool.code) {
      box.append(text("p", "mess-favourites-note",
        fill(OP.codeLine, { code: pool.code })));
    }
    box.append(text("p", "mess-favourites-today",
      OP.membersTitle ?? ""));
    const totals = orderPoolMemberTotals(pool);
    for (const member of pool.members ?? []) {
      const row = text("p", "mess-favourites-line", "");
      row.append(text("span", "", fill(OP.memberLine, {
        username: member.username ?? "",
        status: OP.memberStatusLabels?.[member.status]
          ?? member.status,
        total: money(totals[
          String(member.username ?? "").toLowerCase()] ?? 0),
      })));
      if (pool.mine && pool.status === "open"
          && !member.isOrganiser
          && ["invited", "joined"].includes(member.status)) {
        row.append(actionButton(OP.removeLabel,
          () => void act(`remove:${pool.id}:${member.username}`,
            RPCS.manageMessOrderPool, {
              p_pool_id: pool.id, p_action: "remove",
              p_username: member.username,
            }, OP.removed, OP.actionFailed),
          busy.has(`remove:${pool.id}:${member.username}`)));
      }
      box.append(row);
    }

    const actions = text("p", "mess-favourites-line", "");
    if (enabled && pool.myStatus === "invited"
        && pool.status === "open") {
      actions.append(actionButton(OP.acceptLabel,
        () => void act(`accept:${pool.id}`,
          RPCS.respondMessOrderPool,
          { p_pool_id: pool.id, p_action: "accept" },
          OP.accepted, OP.actionFailed),
        busy.has(`accept:${pool.id}`)));
    }
    if (pool.myStatus === "invited" && pool.status === "open") {
      actions.append(actionButton(OP.declineLabel,
        () => void act(`decline:${pool.id}`,
          RPCS.respondMessOrderPool,
          { p_pool_id: pool.id, p_action: "decline" },
          OP.declined, OP.actionFailed),
        busy.has(`decline:${pool.id}`)));
    }
    if (!pool.mine && pool.myStatus === "joined"
        && pool.status === "open") {
      actions.append(actionButton(OP.leaveLabel,
        () => void act(`leave:${pool.id}`,
          RPCS.respondMessOrderPool,
          { p_pool_id: pool.id, p_action: "leave" },
          OP.left, OP.actionFailed),
        busy.has(`leave:${pool.id}`)));
    }
    if (pool.mine && enabled && pool.status === "open") {
      actions.append(actionButton(OP.lockLabel,
        () => void act(`lock:${pool.id}`,
          RPCS.manageMessOrderPool,
          { p_pool_id: pool.id, p_action: "lock" },
          OP.lockedDone, OP.actionFailed),
        busy.has(`lock:${pool.id}`)));
    }
    if (pool.mine && enabled && pool.status === "locked") {
      actions.append(actionButton(OP.orderedLabel,
        () => void act(`ordered:${pool.id}`,
          RPCS.manageMessOrderPool,
          { p_pool_id: pool.id, p_action: "ordered" },
          OP.orderedDone, OP.actionFailed),
        busy.has(`ordered:${pool.id}`)));
    }
    if (pool.mine && enabled && pool.status === "ordered") {
      actions.append(actionButton(OP.deliveredLabel,
        () => void act(`delivered:${pool.id}`,
          RPCS.manageMessOrderPool,
          { p_pool_id: pool.id, p_action: "delivered" },
          OP.deliveredDone, OP.actionFailed),
        busy.has(`delivered:${pool.id}`)));
    }
    if (pool.mine
        && ["open", "locked"].includes(pool.status)) {
      actions.append(actionButton(OP.cancelLabel,
        () => void act(`cancel:${pool.id}`,
          RPCS.manageMessOrderPool,
          { p_pool_id: pool.id, p_action: "cancel" },
          OP.cancelledDone, OP.actionFailed),
        busy.has(`cancel:${pool.id}`)));
    }
    if (actions.childNodes.length) box.append(actions);

    if (pool.myStatus !== "joined") return box;

    box.append(text("p", "mess-favourites-today",
      OP.itemsTitle ?? ""));
    const items = pool.items ?? [];
    if (!items.length) {
      box.append(text("p", "mess-favourites-note",
        OP.itemsEmpty ?? ""));
    }
    for (const item of items) {
      const row = text("p", "mess-favourites-line", "");
      row.append(text("span", "", fill(OP.itemLine, {
        name: item.name ?? "", qty: item.qty ?? 0,
        price: money(item.pricePaise),
        total: money((Number(item.qty) || 0)
          * (Number(item.pricePaise) || 0)),
        username: item.username ?? "",
      })));
      if (item.mine && pool.status === "open") {
        if (enabled) {
          row.append(actionButton(OP.itemEditLabel, () => {
            if (editing.has(item.id)) editing.delete(item.id);
            else editing.add(item.id);
            render();
          }));
        }
        row.append(actionButton(OP.itemDeleteLabel,
          () => void act(`delete:${item.id}`,
            RPCS.deleteMessOrderPoolItem,
            { p_pool_id: pool.id, p_item_id: item.id },
            OP.itemDeleted, OP.actionFailed),
          busy.has(`delete:${item.id}`)));
      }
      box.append(row);
      if (item.mine && enabled && pool.status === "open"
          && editing.has(item.id)) {
        box.append(itemForm(pool, item, drafts));
      }
    }
    box.append(text("p", "mess-favourites-note",
      fill(OP.poolTotalLine, {
        total: money(orderPoolTotalPaise(pool)),
      })));
    box.append(text("p", "mess-favourites-note",
      fill(OP.myTotalLine, {
        total: money(pool.myTotalPaise ?? 0),
      })));

    if (enabled && pool.status === "open") {
      box.append(itemForm(pool, null, drafts));
    }

    if (enabled && pool.mine && pool.status === "open") {
      box.append(text("p", "mess-favourites-today",
        OP.inviteTitle ?? ""));
      const form = document.createElement("form");
      form.className = "mess-favourites-form";
      const userInput = document.createElement("input");
      userInput.required = true;
      userInput.autocomplete = "off";
      userInput.placeholder = OP.inviteUsernamePlaceholder ?? "";
      userInput.maxLength = (OP.usernameMax ?? 40) + 1;
      userInput.dataset.opDraft = `invite:${pool.id}`;
      if (drafts[`invite:${pool.id}`]) {
        userInput.value = drafts[`invite:${pool.id}`];
      }
      const submit = text("button", "mess-favourites-add",
        OP.inviteLabel);
      submit.type = "submit";
      form.append(field(OP.inviteUsernameLabel ?? "", userInput),
        submit);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const username = userInput.value.trim()
          .replace(/^@+/, "");
        if (!username) {
          message.textContent = OP.inviteFailed ?? "";
          return;
        }
        submit.disabled = true;
        const result = await act(`invite:${pool.id}`,
          RPCS.inviteMessOrderPoolMember, {
            p_pool_id: pool.id, p_username: username,
          }, OP.invited, OP.inviteFailed);
        submit.disabled = false;
        if (result) userInput.value = "";
      });
      box.append(form);
    }

    if (pool.status === "converted" || pool.converted) {
      const row = text("p", "mess-favourites-note", "");
      row.append(text("span", "", OP.convertedLine ?? ""));
      if (OP.splitHref && OP.splitLinkLabel) {
        const anchor = document.createElement("a");
        anchor.href = OP.splitHref;
        anchor.textContent = OP.splitLinkLabel;
        row.append(document.createTextNode("  "), anchor);
      }
      box.append(row);
    } else if (enabled && pool.mine
        && pool.status === "delivered") {
      box.append(text("p", "mess-favourites-today",
        OP.convertTitle ?? ""));
      box.append(text("p", "mess-favourites-note",
        OP.convertHint ?? ""));
      const form = document.createElement("form");
      form.className = "mess-favourites-form";
      const payer = document.createElement("select");
      payer.setAttribute("aria-label", OP.payerLabel ?? "");
      for (const member of pool.members ?? []) {
        if (member.status !== "joined") continue;
        const option = document.createElement("option");
        option.value = member.username ?? "";
        option.textContent = `@${member.username ?? ""}`;
        payer.append(option);
      }
      payer.value = pool.organiserUsername ?? "";
      const submit = text("button", "mess-favourites-add",
        OP.convertLabel);
      submit.type = "submit";
      form.append(field(OP.payerLabel ?? "", payer), submit);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!payer.value) {
          message.textContent = OP.convertFailed ?? "";
          return;
        }
        submit.disabled = true;
        await act(`convert:${pool.id}`,
          RPCS.convertMessOrderPool, {
            p_pool_id: pool.id,
            p_payer_username: payer.value,
          }, OP.converted, OP.convertFailed);
        submit.disabled = false;
      });
      box.append(form);
    }
    return box;
  }

  function render() {
    const drafts = {};
    list.querySelectorAll("[data-op-draft]").forEach((input) => {
      if (input.value) drafts[input.dataset.opDraft] = input.value;
    });
    el("create").hidden = !enabled;
    el("create-title").hidden = !enabled;
    el("join").hidden = !enabled;
    el("join-title").hidden = !enabled;
    tabs.replaceChildren();
    for (const [id, label] of OP.lists ?? []) {
      const tab = text("button",
        id === activeList
          ? "mess-favourites-add" : "mess-favourites-remove",
        label);
      tab.type = "button";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected",
        id === activeList ? "true" : "false");
      tab.addEventListener("click", () => {
        activeList = id;
        render();
      });
      tabs.append(tab);
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "mess-favourites-note",
        OP.loading ?? ""));
      return;
    }
    if (failed && !pools.length) {
      list.append(text("p", "mess-favourites-note",
        OP.failed ?? ""));
      return;
    }
    if (!enabled) {
      list.append(text("p", "mess-favourites-note",
        OP.featureOff ?? ""));
    }
    statusFilterRow.hidden = !enabled || !statusFilterEnabled;
    const activeStatus = enabled && statusFilterEnabled
      ? statusFilter : "";
    const query = el("search").value;
    const rows = pools.filter((pool) =>
      orderPoolInList(pool, activeList)
      && orderPoolMatchesSearch(pool, query)
      && orderPoolMatchesStatus(pool, activeStatus));
    if (!rows.length) {
      list.append(text("p", "mess-favourites-note",
        query.trim() ? (OP.emptySearch ?? "")
          : activeStatus ? (OP.statusFilter?.empty ?? "")
          : (OP.empty?.[activeList] ?? "")));
      return;
    }
    for (const pool of rows) list.append(renderPool(pool, drafts));
  }

  statusFilterSelect.addEventListener("change", () => {
    statusFilter = statusFilterSelect.value;
    render();
    if (statusFilter && !statusFilterCounted) {
      statusFilterCounted = true;
      void supabase.rpc(
        RPCS.recordMessOrderPoolStatusFilter)
        .catch(() => {});
    }
  });
  el("search").addEventListener("input", () => render());
  el("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
  });
  el("create").addEventListener("submit", async (event) => {
    event.preventDefault();
    const place = el("place").value.trim();
    const title = el("pool-title").value.trim();
    const orderBy = el("order-by").value;
    if (!place || !title
        || !orderPoolTimeValid(orderBy, Date.now(),
          OP.maxDaysAhead)) {
      message.textContent = OP.createFailed ?? "";
      return;
    }
    const button = el("create-btn");
    button.disabled = true;
    button.textContent = OP.creatingLabel ?? "";
    const result = await act("create",
      RPCS.createMessOrderPool, {
        p_place: place, p_title: title,
        p_order_by: new Date(orderBy).toISOString(),
        p_note: el("note").value.trim(),
      }, OP.created, OP.createFailed);
    button.disabled = false;
    button.textContent = OP.createLabel ?? "";
    if (result) {
      el("place").value = "";
      el("pool-title").value = "";
      el("order-by").value = "";
      el("note").value = "";
      activeList = "mine";
      render();
    }
  });
  el("join").addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = el("join-code").value.trim();
    if (!code) {
      message.textContent = OP.joinFailed ?? "";
      return;
    }
    const button = el("join-btn");
    button.disabled = true;
    const result = await act("join", RPCS.joinMessOrderPool,
      { p_code: code }, OP.joined, OP.joinFailed);
    button.disabled = false;
    if (result) {
      el("join-code").value = "";
      activeList = "joined";
      render();
    }
  });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myMessOrderPools, { p_count_view: !counted });
      if (error) throw error;
      counted = true;
      enabled = result?.enabled !== false;
      statusFilterEnabled =
        result?.statusFilterEnabled !== false;
      if (!statusFilterEnabled) {
        statusFilter = "";
        statusFilterSelect.value = "";
      }
      panel.hidden = false;
      loaded = true;
      failed = false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      signature = nextSignature;
      pools = Array.isArray(result?.pools) ? result.pools : [];
      if (message.textContent === (OP.loading ?? "")) {
        message.textContent = "";
      }
      render();
    } catch (error) {
      console.warn("Order pools could not load.", error);
      loaded = true;
      failed = true;
      panel.hidden = false;
      render();
    }
  }
  render();
  void (async () => {
    await load();
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.messOrderPoolLive
        || "mess-order-pool-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.messOrderPools },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.messOrderPoolMembers },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.messOrderPoolItems },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(OP.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
