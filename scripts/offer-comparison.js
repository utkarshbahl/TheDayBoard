// Placements offer comparison (v615 BIG): your own
// offers side by side -- company, role, CTC (lakh per
// year) or stipend (rupees per month), stored in paise
// with central units, location, joining date, bond in
// months, notes and considering/accepted/declined
// status. Highest CTC among offers not declined is
// labelled plainly. A plain Highest CTC / Joining
// soonest / Company A-Z sort (v616) composes with
// search and the status filter and resets when the
// sort (or offer comparison) is turned off.
// Own-only, no public counts, no
// ratings. Copy and limits central in
// PLACEMENTS.offerComparison. Signed-out hides the
// panel (no sign-in prompt); text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, PLACEMENTS } from "./config.js";
import { supabase } from "./supabase.js";

const OC = PLACEMENTS.offerComparison ?? {};
const panel = document.querySelector("#placementOffers");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): paise
  // conversion both ways, pay line, highest CTC set,
  // search/status matching.
  function offerAmountToPaise(amount, type) {
    const value = Number(amount);
    const per = Number(OC.paisePerUnit?.[type]);
    const max = Number(OC.amountMax?.[type]);
    if (!Number.isFinite(value) || value <= 0
        || !Number.isFinite(per) || per <= 0
        || (Number.isFinite(max) && value > max)) return null;
    const paise = Math.round(value * per);
    return paise > 0 ? paise : null;
  }
  function offerPaiseToAmount(paise, type) {
    const per = Number(OC.paisePerUnit?.[type]);
    if (!Number.isFinite(Number(paise)) || !per) return "";
    const value = Number(paise) / per;
    return String(Math.round(value * 100) / 100);
  }
  function offerPayLine(offer) {
    if (offer?.amountType === "stipend") {
      const rupees = Math.round(Number(offer.amountPaise) / 100);
      return fill(OC.stipendLine, {
        amount: rupees.toLocaleString("en-IN"),
      });
    }
    return fill(OC.ctcLine, {
      amount: offerPaiseToAmount(offer?.amountPaise, "ctc"),
    });
  }
  function highestCtcIds(offers) {
    const ctc = (offers ?? []).filter((offer) =>
      offer.amountType === "ctc"
      && offer.status !== "declined"
      && Number(offer.amountPaise) > 0);
    if (!ctc.length) return new Set();
    const best = Math.max(
      ...ctc.map((offer) => Number(offer.amountPaise)));
    return new Set(ctc
      .filter((offer) => Number(offer.amountPaise) === best)
      .map((offer) => offer.id));
  }
  function offerMatches(offer, query, status) {
    if (status && status !== "all"
        && offer?.status !== status) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [offer?.company, offer?.role, offer?.location]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function offerSortOffers(offers, mode) {
    const byCompany = (a, b) =>
      String(a?.company ?? "").localeCompare(
        String(b?.company ?? ""))
      || Number(b?.amountPaise ?? 0)
        - Number(a?.amountPaise ?? 0);
    const sorted = [...(offers ?? [])];
    if (mode === "highest-ctc") {
      sorted.sort((a, b) =>
        Number(b.amountType === "ctc")
          - Number(a.amountType === "ctc")
        || Number(b.amountPaise ?? 0)
          - Number(a.amountPaise ?? 0)
        || byCompany(a, b));
    } else if (mode === "joining-soonest") {
      sorted.sort((a, b) =>
        String(a.joiningDate ?? "9999-12-31").slice(0, 10)
          .localeCompare(
            String(b.joiningDate ?? "9999-12-31").slice(0, 10))
        || byCompany(a, b));
    } else if (mode === "company-az") {
      sorted.sort(byCompany);
    }
    return sorted;
  }
  const statusLabel = (status) => (OC.statuses ?? [])
    .find(([value]) => value === status)?.[1] ?? status ?? "";

  panel.innerHTML = `
    <p class="placement-tracker-title" data-oc-title></p>
    <p class="placement-tracker-intro" data-oc-intro></p>
    <form class="placement-tracker-form" data-oc-form>
      <label><span data-oc-company-label></span><input name="company" required data-oc-company></label>
      <label><span data-oc-role-label></span><input name="role" data-oc-role></label>
      <label><span data-oc-type-label></span><select name="amountType" data-oc-type></select></label>
      <label><span data-oc-amount-label></span><input name="amount" type="number" min="0" step="any" required data-oc-amount></label>
      <label><span data-oc-location-label></span><input name="location" data-oc-location></label>
      <label><span data-oc-joining-label></span><input name="joining" type="date" data-oc-joining></label>
      <label><span data-oc-bond-label></span><input name="bond" type="number" min="0" step="1" data-oc-bond></label>
      <label><span data-oc-status-label></span><select name="status" data-oc-status></select></label>
      <label><span data-oc-notes-label></span><textarea name="notes" rows="2" data-oc-notes></textarea></label>
      <button type="submit" data-oc-add></button>
      <button type="button" data-oc-cancel hidden></button>
    </form>
    <p class="placement-tracker-status" data-oc-message role="status"></p>
    <p class="placement-tracker-intro" data-oc-search-row>
      <label><span data-oc-search-label></span>
      <input type="search" data-oc-search></label>
    </p>
    <div class="placement-mock-tabs" data-oc-status-filter></div>
    <div class="placement-mock-tabs" data-oc-sort></div>
    <div data-oc-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-oc-title]").textContent = OC.title ?? "";
  q("[data-oc-intro]").textContent = OC.intro ?? "";
  const form = q("[data-oc-form]");
  const typeSelect = q("[data-oc-type]");
  for (const [id, label] of OC.amountTypes ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    typeSelect.append(option);
  }
  const statusSelect = q("[data-oc-status]");
  for (const [id, label] of OC.statuses ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    statusSelect.append(option);
  }
  const fields = [
    ["company", OC.companyLabel, OC.companyPlaceholder, OC.companyMax],
    ["role", OC.roleLabel, OC.rolePlaceholder, OC.roleMax],
    ["location", OC.locationLabel, OC.locationPlaceholder,
      OC.locationMax],
    ["notes", OC.notesLabel, OC.notesPlaceholder, OC.notesMax],
  ];
  for (const [name, label, placeholder, max] of fields) {
    q(`[data-oc-${name}-label]`).textContent = label ?? "";
    const input = q(`[data-oc-${name}]`);
    input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
  }
  q("[data-oc-type-label]").textContent = OC.amountTypeLabel ?? "";
  q("[data-oc-amount-label]").textContent = OC.amountLabel ?? "";
  q("[data-oc-joining-label]").textContent = OC.joiningLabel ?? "";
  q("[data-oc-bond-label]").textContent = OC.bondLabel ?? "";
  q("[data-oc-status-label]").textContent = OC.statusLabel ?? "";
  const amountInput = q("[data-oc-amount]");
  const bondInput = q("[data-oc-bond]");
  bondInput.max = OC.bondMaxMonths ?? 120;
  bondInput.placeholder = OC.bondPlaceholder ?? "";
  const syncAmount = () => {
    amountInput.placeholder =
      OC.amountPlaceholders?.[typeSelect.value] ?? "";
    amountInput.max = OC.amountMax?.[typeSelect.value] ?? "";
  };
  typeSelect.addEventListener("change", syncAmount);
  syncAmount();
  const addButton = q("[data-oc-add]");
  addButton.textContent = OC.addLabel ?? "";
  const cancelButton = q("[data-oc-cancel]");
  cancelButton.textContent = OC.cancelEditLabel ?? "";
  const message = q("[data-oc-message]");
  const searchInput = q("[data-oc-search]");
  q("[data-oc-search-label]").textContent = OC.searchLabel ?? "";
  searchInput.placeholder = OC.searchPlaceholder ?? "";
  searchInput.maxLength = OC.searchMax ?? 80;
  searchInput.setAttribute("aria-label", OC.searchLabel ?? "");
  const filterRow = q("[data-oc-status-filter]");
  const sortRow = q("[data-oc-sort]");
  const list = q("[data-oc-list]");

  let offers = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter = "all";
  let sortMode = "default";
  let sortEnabled = true;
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
  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? OC.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }

  function cellValue(offer, row, bestIds) {
    const labels = OC.rowLabels ?? {};
    switch (row) {
      case "company": return offer.company ?? "";
      case "role": return offer.role || (OC.notSetLine ?? "");
      case "pay": return bestIds.has(offer.id)
        ? `${offerPayLine(offer)} \u00b7 ${OC.highestCtcLabel ?? ""}`
        : offerPayLine(offer);
      case "location": return offer.location || (OC.notSetLine ?? "");
      case "joining": return offer.joiningDate
        ? String(offer.joiningDate).slice(0, 10)
        : (OC.notSetLine ?? "");
      case "bond": return offer.bondMonths === null
          || offer.bondMonths === undefined
        ? (OC.noBondLine ?? "")
        : fill(OC.bondLine, { months: offer.bondMonths });
      case "status": return statusLabel(offer.status);
      case "notes": return offer.notes || (OC.notSetLine ?? "");
      default: return labels[row] ?? "";
    }
  }

  function render() {
    form.hidden = !enabled;
    addButton.textContent = editingId
      ? (OC.saveLabel ?? "") : (OC.addLabel ?? "");
    cancelButton.hidden = !editingId;
    filterRow.replaceChildren();
    if (offers.length) {
      filterRow.append(text("span", "", OC.statusFilterLabel ?? ""));
      const options = [["all", OC.allLabel ?? "All"],
        ...(OC.statuses ?? [])];
      for (const [value, label] of options) {
        const chip = actionButton(
          value === statusFilter ? `${label} \u2713` : label,
          () => {
            if (value !== statusFilter) {
              statusFilter = value;
              render();
            }
          });
        chip.setAttribute("aria-pressed",
          String(value === statusFilter));
        if (value === statusFilter) chip.className = "is-active";
        filterRow.append(chip);
      }
    }
    if (!enabled || !sortEnabled) sortMode = "default";
    sortRow.replaceChildren();
    if (enabled && sortEnabled && offers.length) {
      sortRow.append(text("span", "", OC.sort?.label ?? ""));
      for (const [value, label] of OC.sort?.options ?? []) {
        const chip = actionButton(
          value === sortMode ? `${label} \u2713` : label,
          () => {
            if (value !== sortMode) {
              sortMode = value;
              render();
              // Count only; never which sort was picked.
              void Promise.resolve(supabase.rpc(
                RPCS.recordPlacementOfferSort)).catch(() => {});
            }
          });
        chip.setAttribute("aria-pressed",
          String(value === sortMode));
        if (value === sortMode) chip.className = "is-active";
        sortRow.append(chip);
      }
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "placement-tracker-empty",
        OC.loading ?? ""));
      return;
    }
    if (failed && !offers.length) {
      list.append(text("p", "placement-tracker-empty",
        OC.unavailable ?? ""));
      return;
    }
    if (!enabled) {
      list.append(text("p", "placement-tracker-empty",
        OC.featureOff ?? ""));
    }
    const visible = offerSortOffers(
      offers.filter((offer) =>
        offerMatches(offer, searchQuery, statusFilter)),
      enabled && sortEnabled ? sortMode : "default");
    if (!visible.length) {
      list.append(text("p", "placement-tracker-empty",
        offers.length ? (OC.emptySearch ?? "") : (OC.empty ?? "")));
      return;
    }
    if (editingId) {
      list.append(text("p", "placement-tracker-intro",
        OC.editingLine ?? ""));
    }
    const bestIds = highestCtcIds(offers);
    list.append(text("p", "placement-tracker-title",
      OC.compareTitle ?? ""));
    const wrap = document.createElement("div");
    wrap.className = "placement-offer-compare";
    const table = document.createElement("table");
    const rows = Object.keys(OC.rowLabels ?? {});
    for (const row of rows) {
      const tr = document.createElement("tr");
      tr.append(text("th", "", OC.rowLabels[row]));
      for (const offer of visible) {
        const td = text("td", "", cellValue(offer, row, bestIds));
        if (row === "pay" && bestIds.has(offer.id)) {
          td.className = "is-highest-ctc";
        }
        tr.append(td);
      }
      table.append(tr);
    }
    wrap.append(table);
    list.append(wrap);
    for (const offer of visible) {
      const box = document.createElement("div");
      box.className = "placement-diary-company";
      box.append(text("p", "placement-diary-company-name",
        [offer.company, offerPayLine(offer),
          statusLabel(offer.status)].filter(Boolean).join(" \u00b7 ")));
      const actions = document.createElement("div");
      actions.className = "placement-mock-actions";
      if (enabled) {
        if (offer.status !== "accepted") {
          actions.append(actionButton(OC.acceptLabel, () =>
            void runAction(`status:${offer.id}`,
              RPCS.setPlacementOfferStatus,
              { p_offer_id: offer.id, p_status: "accepted" },
              OC.statusChanged, OC.actionFailed),
            busy.has(`status:${offer.id}`)));
        }
        if (offer.status !== "declined") {
          actions.append(actionButton(OC.declineLabel, () =>
            void runAction(`status:${offer.id}`,
              RPCS.setPlacementOfferStatus,
              { p_offer_id: offer.id, p_status: "declined" },
              OC.statusChanged, OC.actionFailed),
            busy.has(`status:${offer.id}`)));
        }
        if (offer.status !== "considering") {
          actions.append(actionButton(OC.consideringLabel, () =>
            void runAction(`status:${offer.id}`,
              RPCS.setPlacementOfferStatus,
              { p_offer_id: offer.id, p_status: "considering" },
              OC.statusChanged, OC.actionFailed),
            busy.has(`status:${offer.id}`)));
        }
        actions.append(actionButton(OC.editLabel, () => {
          editingId = offer.id;
          form.company.value = offer.company ?? "";
          form.role.value = offer.role ?? "";
          typeSelect.value = offer.amountType ?? typeSelect.value;
          syncAmount();
          amountInput.value = offerPaiseToAmount(
            offer.amountPaise, offer.amountType);
          form.location.value = offer.location ?? "";
          form.joining.value = offer.joiningDate
            ? String(offer.joiningDate).slice(0, 10) : "";
          bondInput.value = offer.bondMonths ?? "";
          statusSelect.value = offer.status ?? statusSelect.value;
          form.notes.value = offer.notes ?? "";
          render();
          form.company.focus();
        }));
      }
      actions.append(actionButton(OC.deleteLabel, () =>
        void runAction(`delete:${offer.id}`,
          RPCS.deletePlacementOffer,
          { p_offer_id: offer.id },
          OC.deleted, OC.deleteFailed),
        busy.has(`delete:${offer.id}`)));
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
        RPCS.myPlacementOffers, { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.offers)
        ? result.offers : [];
      const nextEnabled = result?.enabled !== false;
      const nextSortEnabled = result?.sortEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextSortEnabled, next]);
      enabled = nextEnabled;
      sortEnabled = nextSortEnabled;
      offers = next;
      loaded = true;
      failed = false;
      panel.hidden = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Offer comparison could not load.", error);
      loaded = true;
      failed = true;
      panel.hidden = false;
      render();
    }
  }

  cancelButton.addEventListener("click", () => {
    editingId = null;
    form.reset();
    syncAmount();
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const company = form.company.value.trim();
    const role = form.role.value.trim();
    const amountType = typeSelect.value;
    const amountPaise = offerAmountToPaise(
      amountInput.value, amountType);
    const location = form.location.value.trim();
    const joining = form.joining.value || null;
    const bond = bondInput.value.trim()
      ? Number(bondInput.value) : null;
    const notes = form.notes.value.trim();
    if (!company || company.length > (OC.companyMax ?? 80)
        || role.length > (OC.roleMax ?? 80)
        || amountPaise === null
        || location.length > (OC.locationMax ?? 80)
        || notes.length > (OC.notesMax ?? 500)
        || (bond !== null && (!Number.isInteger(bond)
          || bond < 0 || bond > (OC.bondMaxMonths ?? 120)))
        || !(OC.statuses ?? []).some(
          ([id]) => id === statusSelect.value)) {
      message.textContent = OC.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = OC.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.savePlacementOffer, {
        p_offer_id: editingId,
        p_company: company,
        p_role: role,
        p_amount_type: amountType,
        p_amount_paise: amountPaise,
        p_location: location,
        p_joining_date: joining,
        p_bond_months: bond,
        p_notes: notes,
        p_status: statusSelect.value,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = OC.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    syncAmount();
    message.textContent = wasEditing
      ? (OC.saved ?? "") : (OC.added ?? "");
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
      const base = CHANNELS?.placementOffersLive
        || "placement-offers-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.placementOffers },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(OC.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
