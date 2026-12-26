// Placements document checklist (v624 BIG): your
// own documents only -- central type (resume,
// transcript, id proof, photo, offer letter or
// other), a custom name (needed for other), central
// ready/pending/expired status, optional validated
// http(s) link and optional expiry date. Search
// plus status and type filters and a plain own-only
// readiness line. Own-only, no public counts. Copy
// and limits central in
// PLACEMENTS.documentChecklist. Signed-out hides
// the panel (no sign-in prompt); text renders with
// textContent only and links open in a new tab.
import { RPCS, TABLES, CHANNELS, PLACEMENTS }
  from "./config.js";
import { supabase } from "./supabase.js";

const DC = PLACEMENTS.documentChecklist ?? {};
const panel = document.querySelector("#placementDocuments");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): types
  // and statuses present in central order, link
  // validation, search/filter matching and the
  // own-only readiness counts.
  function documentTypesPresent(items, types) {
    const present = new Set((items ?? [])
      .map((item) => item?.docType).filter(Boolean));
    return (types ?? []).filter(([id]) => present.has(id));
  }
  function documentStatusesPresent(items, statuses) {
    const present = new Set((items ?? [])
      .map((item) => item?.status).filter(Boolean));
    return (statuses ?? [])
      .filter(([id]) => present.has(id));
  }
  function documentValidLink(link, max) {
    const value = String(link ?? "").trim();
    if (!value) return true;
    if (value.length > (Number(max) || 500)
        || /\s/.test(value)) return false;
    try {
      const url = new URL(value);
      return (url.protocol === "http:"
        || url.protocol === "https:")
        && Boolean(url.hostname);
    } catch { return false; }
  }
  function documentMatches(item, query, status, type,
      typeLabel, statusLabel) {
    if (status && status !== "all"
        && item?.status !== status) return false;
    if (type && type !== "all"
        && item?.docType !== type) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.customName, typeLabel, statusLabel,
      item?.expiryDate]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  // Expiry-soon filter (v625 SMALL) pure helper
  // (unit-tested by extraction): expiry date falls
  // from today within the central window.
  function documentExpirySoon(item, today, windowDays) {
    const expiry = String(item?.expiryDate ?? "")
      .slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return false;
    const days = (Date.parse(`${expiry}T00:00:00Z`)
      - Date.parse(`${today}T00:00:00Z`)) / 86400000;
    return days >= 0
      && days <= (Number(windowDays) || 30);
  }
  function documentReadiness(items) {
    const list = items ?? [];
    return {
      total: list.length,
      ready: list.filter((i) => i?.status === "ready")
        .length,
      pending: list.filter((i) => i?.status === "pending")
        .length,
      expired: list.filter((i) => i?.status === "expired")
        .length,
    };
  }

  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const nameOf = (item) => String(item?.customName ?? "")
    .trim() || labelOf(DC.types, item?.docType);
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });

  panel.innerHTML = `
    <p class="placement-tracker-title" data-dc-title></p>
    <p class="placement-tracker-intro" data-dc-intro></p>
    <p class="placement-tracker-intro" data-dc-readiness></p>
    <form class="placement-tracker-form" data-dc-form>
      <label><span data-dc-type-label></span><select name="docType" data-dc-type></select></label>
      <label><span data-dc-name-label></span><input name="customName" data-dc-name></label>
      <label><span data-dc-status-label></span><select name="status" data-dc-status></select></label>
      <label><span data-dc-link-label></span><input name="link" type="url" data-dc-link></label>
      <label><span data-dc-expiry-label></span><input name="expiry" type="date" data-dc-expiry></label>
      <button type="submit" data-dc-add></button>
      <button type="button" data-dc-cancel hidden></button>
    </form>
    <p class="placement-tracker-status" data-dc-message role="status"></p>
    <p class="placement-tracker-intro" data-dc-search-row>
      <label><span data-dc-search-label></span>
      <input type="search" data-dc-search></label>
    </p>
    <div class="placement-mock-tabs" data-dc-status-filter></div>
    <div class="placement-mock-tabs" data-dc-type-filter></div>
    <div class="placement-mock-tabs" data-dc-expiry-soon></div>
    <div data-dc-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-dc-title]").textContent = DC.title ?? "";
  q("[data-dc-intro]").textContent = DC.intro ?? "";
  const readinessEl = q("[data-dc-readiness]");
  const form = q("[data-dc-form]");
  const typeSelect = q("[data-dc-type]");
  for (const [id, label] of DC.types ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    typeSelect.append(option);
  }
  const statusSelect = q("[data-dc-status]");
  for (const [id, label] of DC.statuses ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    statusSelect.append(option);
  }
  q("[data-dc-type-label]").textContent = DC.typeLabel ?? "";
  q("[data-dc-name-label]").textContent = DC.nameLabel ?? "";
  q("[data-dc-status-label]").textContent =
    DC.statusLabel ?? "";
  q("[data-dc-link-label]").textContent = DC.linkLabel ?? "";
  q("[data-dc-expiry-label]").textContent =
    DC.expiryLabel ?? "";
  const nameInput = q("[data-dc-name]");
  nameInput.placeholder = DC.namePlaceholder ?? "";
  nameInput.maxLength = DC.nameMaxLength ?? 80;
  const linkInput = q("[data-dc-link]");
  linkInput.placeholder = DC.linkPlaceholder ?? "";
  linkInput.maxLength = DC.linkMaxLength ?? 500;
  const expiryInput = q("[data-dc-expiry]");
  const addButton = q("[data-dc-add]");
  addButton.textContent = DC.addLabel ?? "";
  const cancelButton = q("[data-dc-cancel]");
  cancelButton.textContent = DC.cancelEditLabel ?? "";
  const message = q("[data-dc-message]");
  const searchInput = q("[data-dc-search]");
  q("[data-dc-search-label]").textContent =
    DC.searchLabel ?? "";
  searchInput.placeholder = DC.searchPlaceholder ?? "";
  searchInput.maxLength = DC.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", DC.searchLabel ?? "");
  const statusRow = q("[data-dc-status-filter]");
  const typeRow = q("[data-dc-type-filter]");
  const expirySoonRow = q("[data-dc-expiry-soon]");
  const list = q("[data-dc-list]");

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter = "all";
  let typeFilter = "all";
  let expirySoonOn = false;
  let expirySoonEnabled = true;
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
    const button = text("button", "", label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? DC.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }

  function chipRow(row, label, values, active, onPick) {
    row.replaceChildren();
    if (!values.length) return;
    row.append(text("span", "", label ?? ""));
    for (const [value, chipLabel] of values) {
      const chip = actionButton(
        value === active ? `${chipLabel} ✓` : chipLabel,
        () => { if (value !== active) onPick(value); });
      chip.setAttribute("aria-pressed",
        String(value === active));
      if (value === active) chip.className = "is-active";
      row.append(chip);
    }
  }

  function render() {
    form.hidden = !enabled;
    q("[data-dc-search-row]").hidden = !enabled;
    addButton.textContent = editingId
      ? (DC.saveLabel ?? "") : (DC.addLabel ?? "");
    cancelButton.hidden = !editingId;
    const readiness = documentReadiness(items);
    readinessEl.textContent = loaded && items.length
      ? fill(DC.readinessLine, readiness) : "";
    readinessEl.hidden = !readinessEl.textContent;
    if (!enabled || !expirySoonEnabled) {
      expirySoonOn = false;
    }
    if (!enabled) {
      statusFilter = "all";
      typeFilter = "all";
      searchQuery = "";
      if (searchInput.value) searchInput.value = "";
    }
    const statuses = documentStatusesPresent(
      items, DC.statuses);
    if (statusFilter !== "all" && !statuses.some(
        ([id]) => id === statusFilter)) {
      statusFilter = "all";
    }
    chipRow(statusRow,
      enabled ? DC.statusFilterLabel : "",
      enabled && statuses.length
        ? [["all", DC.allLabel ?? "All"], ...statuses] : [],
      statusFilter,
      (value) => { statusFilter = value; render(); });
    const types = documentTypesPresent(items, DC.types);
    if (typeFilter !== "all" && !types.some(
        ([id]) => id === typeFilter)) {
      typeFilter = "all";
    }
    chipRow(typeRow, enabled ? DC.typeFilterLabel : "",
      enabled && types.length
        ? [["all", DC.allLabel ?? "All"], ...types] : [],
      typeFilter,
      (value) => { typeFilter = value; render(); });
    expirySoonRow.replaceChildren();
    if (enabled && expirySoonEnabled && items.length) {
      const label = DC.expirySoon?.label ?? "";
      const toggle = actionButton(
        expirySoonOn ? `${label} \u2713` : label, () => {
          expirySoonOn = !expirySoonOn;
          render();
          if (expirySoonOn
              && RPCS.recordPlacementDocumentExpirySoon) {
            void supabase.rpc(
              RPCS.recordPlacementDocumentExpirySoon)
              .catch(() => {});
          }
        });
      toggle.setAttribute("aria-pressed",
        String(expirySoonOn));
      if (expirySoonOn) toggle.className = "is-active";
      expirySoonRow.append(toggle);
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "placement-tracker-empty",
        DC.loading ?? ""));
      return;
    }
    if (failed && !items.length) {
      list.append(text("p", "placement-tracker-empty",
        DC.unavailable ?? ""));
      const row = document.createElement("div");
      row.className = "placement-mock-actions";
      row.append(actionButton(DC.retryLabel ?? "Try again",
        () => void load(false, true)));
      list.append(row);
      return;
    }
    if (!enabled) {
      list.append(text("p", "placement-tracker-empty",
        DC.featureOff ?? ""));
    }
    const visible = items
      .filter((item) => documentMatches(item,
        enabled ? searchQuery : "",
        enabled ? statusFilter : "all",
        enabled ? typeFilter : "all",
        labelOf(DC.types, item.docType),
        labelOf(DC.statuses, item.status)))
      .filter((item) => !enabled || !expirySoonOn
        || documentExpirySoon(item, todayKey(),
          DC.expirySoon?.windowDays))
      .sort((a, b) =>
        String(nameOf(a)).localeCompare(String(nameOf(b))));
    if (!visible.length) {
      list.append(text("p", "placement-tracker-empty",
        !items.length ? (DC.empty ?? "")
          : expirySoonOn
            ? (DC.expirySoon?.empty ?? DC.emptySearch ?? "")
            : (DC.emptySearch ?? "")));
      return;
    }
    if (editingId) {
      list.append(text("p", "placement-tracker-intro",
        DC.editingLine ?? ""));
    }
    for (const item of visible) {
      const box = document.createElement("div");
      box.className = "placement-diary-company";
      box.append(text("p", "placement-diary-company-name",
        fill(DC.itemLine, {
          name: nameOf(item),
          status: labelOf(DC.statuses, item.status),
        })));
      box.append(text("p", "placement-tracker-intro",
        fill(DC.typeLine, {
          type: labelOf(DC.types, item.docType) })));
      box.append(text("p", "placement-tracker-intro",
        item.expiryDate
          ? fill(DC.expiryLine, {
            date: String(item.expiryDate).slice(0, 10) })
          : DC.noExpiryLine ?? ""));
      if (item.link
          && documentValidLink(item.link,
            DC.linkMaxLength)) {
        const row = document.createElement("p");
        row.className = "placement-tracker-intro";
        const anchor = document.createElement("a");
        anchor.href = item.link;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.textContent = DC.openLabel ?? "";
        row.append(anchor);
        box.append(row);
      }
      const actions = document.createElement("div");
      actions.className = "placement-mock-actions";
      if (enabled) {
        actions.append(actionButton(DC.editLabel, () => {
          editingId = item.id;
          typeSelect.value = item.docType
            ?? typeSelect.value;
          nameInput.value = item.customName ?? "";
          statusSelect.value = item.status
            ?? statusSelect.value;
          linkInput.value = item.link ?? "";
          expiryInput.value = item.expiryDate
            ? String(item.expiryDate).slice(0, 10) : "";
          render();
          nameInput.focus();
        }));
      }
      actions.append(actionButton(DC.deleteLabel, () => {
        if (!window.confirm(DC.deleteLabel ?? "")) return;
        void runAction(`delete:${item.id}`,
          RPCS.deletePlacementDocument,
          { p_id: item.id }, DC.deleted, DC.deleteFailed);
      }, busy.has(`delete:${item.id}`)));
      box.append(actions);
      list.append(box);
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myPlacementDocuments,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.documents)
        ? result.documents : [];
      const nextEnabled = result?.enabled !== false;
      const nextExpirySoonEnabled =
        result?.expirySoonEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextExpirySoonEnabled, next]);
      enabled = nextEnabled;
      expirySoonEnabled = nextExpirySoonEnabled;
      if (!enabled || !expirySoonEnabled) {
        expirySoonOn = false;
      }
      items = next;
      loaded = true;
      failed = false;
      panel.hidden = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Document checklist could not load.",
        error);
      loaded = true;
      failed = true;
      panel.hidden = false;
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
    const docType = typeSelect.value;
    const customName = nameInput.value.trim();
    const link = linkInput.value.trim();
    const expiry = expiryInput.value || null;
    const validExpiry = !expiry
      || (/^\d{4}-\d{2}-\d{2}$/.test(expiry)
        && Math.abs(Date.parse(`${expiry}T00:00:00Z`)
          - Date.parse(`${todayKey()}T00:00:00Z`))
          <= (Number(DC.maxDateYears) || 50)
            * 366 * 86400000);
    if (!(DC.types ?? []).some(([id]) => id === docType)
        || customName.length > (DC.nameMaxLength ?? 80)
        || (docType === DC.otherType && !customName)
        || !(DC.statuses ?? []).some(
          ([id]) => id === statusSelect.value)
        || !documentValidLink(link, DC.linkMaxLength)
        || !validExpiry) {
      message.textContent = DC.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = DC.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.savePlacementDocument, {
        p_id: editingId,
        p_doc_type: docType,
        p_custom_name: customName,
        p_status: statusSelect.value,
        p_link: link,
        p_expiry_date: expiry,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = DC.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (DC.saved ?? "") : (DC.added ?? "");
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
      const base = CHANNELS?.placementDocumentsLive
        || "placement-documents-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.placementDocuments },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(DC.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
