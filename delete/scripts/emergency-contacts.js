// People emergency contacts vault (v625 BIG):
// your own emergency contacts only, never public
// -- name, central relation, phone as plain text
// checked against the central pattern and digit
// bounds, optional note and one primary contact.
// Search plus a relation filter; a tel: Call link
// shows only on your own contacts. Own-only, no
// public counts. Copy and limits central in
// PEOPLE.emergencyContacts. Signed-out hides the
// panel (no sign-in prompt); text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const EC = PEOPLE.emergencyContacts ?? {};
const panel = document.querySelector(
  "#peopleEmergencyContacts");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // relations present in central order, phone
  // validation, tel: href and search/filter match.
  function emergencyRelationsPresent(items, relations) {
    const present = new Set((items ?? [])
      .map((item) => item?.relation).filter(Boolean));
    return (relations ?? [])
      .filter(([id]) => present.has(id));
  }
  function emergencyValidPhone(phone, cfg) {
    const value = String(phone ?? "").trim();
    if (!value
        || value.length > (Number(cfg?.phoneMaxLength)
          || 20)) return false;
    let pattern;
    try {
      pattern = new RegExp(cfg?.phonePattern ?? "");
    } catch { return false; }
    if (!pattern.test(value)) return false;
    const digits = value.replace(/\D/g, "").length;
    return digits >= (Number(cfg?.phoneMinDigits) || 7)
      && digits <= (Number(cfg?.phoneMaxDigits) || 15);
  }
  function emergencyTelHref(phone) {
    const value = String(phone ?? "").trim();
    const plus = value.startsWith("+") ? "+" : "";
    return `tel:${plus}${value.replace(/\D/g, "")}`;
  }
  function emergencyMatches(item, query, relation,
      relationLabel, primaryOnly = false) {
    if (primaryOnly && item?.isPrimary !== true) return false;
    if (relation && relation !== "all"
        && item?.relation !== relation) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.name, relationLabel, item?.phone,
      item?.note]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }

  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";

  panel.innerHTML = `
    <p class="people-profile-title" data-ec-title></p>
    <p class="people-profile-line" data-ec-intro></p>
    <form data-ec-form>
      <label><span data-ec-name-label></span><input name="name" data-ec-name autocomplete="off"></label>
      <label><span data-ec-relation-label></span><select name="relation" data-ec-relation></select></label>
      <label><span data-ec-phone-label></span><input name="phone" type="tel" data-ec-phone autocomplete="off"></label>
      <label><span data-ec-note-label></span><input name="note" data-ec-note autocomplete="off"></label>
      <label><input type="checkbox" data-ec-primary> <span data-ec-primary-label></span></label>
      <button type="submit" class="people-profile-close" data-ec-add></button>
      <button type="button" class="people-profile-close" data-ec-cancel hidden></button>
    </form>
    <p class="people-profile-line" data-ec-message role="status"></p>
    <p data-ec-search-row>
      <label><span data-ec-search-label></span>
      <input type="search" data-ec-search></label>
    </p>
    <div data-ec-relation-filter></div>
    <div data-ec-primary-filter></div>
    <div data-ec-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-ec-title]").textContent = EC.title ?? "";
  q("[data-ec-intro]").textContent = EC.intro ?? "";
  const form = q("[data-ec-form]");
  const nameInput = q("[data-ec-name]");
  q("[data-ec-name-label]").textContent = EC.nameLabel ?? "";
  nameInput.placeholder = EC.namePlaceholder ?? "";
  nameInput.maxLength = EC.nameMaxLength ?? 80;
  const relationSelect = q("[data-ec-relation]");
  q("[data-ec-relation-label]").textContent =
    EC.relationLabel ?? "";
  for (const [id, label] of EC.relations ?? []) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    relationSelect.append(option);
  }
  const phoneInput = q("[data-ec-phone]");
  q("[data-ec-phone-label]").textContent =
    EC.phoneLabel ?? "";
  phoneInput.placeholder = EC.phonePlaceholder ?? "";
  phoneInput.maxLength = EC.phoneMaxLength ?? 20;
  const noteInput = q("[data-ec-note]");
  q("[data-ec-note-label]").textContent = EC.noteLabel ?? "";
  noteInput.placeholder = EC.notePlaceholder ?? "";
  noteInput.maxLength = EC.noteMaxLength ?? 200;
  const primaryInput = q("[data-ec-primary]");
  q("[data-ec-primary-label]").textContent =
    EC.primaryLabel ?? "";
  const addButton = q("[data-ec-add]");
  addButton.textContent = EC.addLabel ?? "";
  const cancelButton = q("[data-ec-cancel]");
  cancelButton.textContent = EC.cancelEditLabel ?? "";
  const message = q("[data-ec-message]");
  const searchInput = q("[data-ec-search]");
  q("[data-ec-search-label]").textContent =
    EC.searchLabel ?? "";
  searchInput.placeholder = EC.searchPlaceholder ?? "";
  searchInput.maxLength = EC.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", EC.searchLabel ?? "");
  const relationRow = q("[data-ec-relation-filter]");
  const primaryRow = q("[data-ec-primary-filter]");
  const list = q("[data-ec-list]");

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let relationFilter = "all";
  let primaryOnly = false;
  let primaryFilterEnabled = true;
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
    const button = text("button", "people-profile-close",
      label);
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
      message.textContent = failText ?? EC.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }
  function saveContact(item, isPrimary, doneText) {
    return runAction(`save:${item.id}`,
      RPCS.savePeopleEmergencyContact, {
        p_id: item.id,
        p_name: item.name,
        p_relation: item.relation,
        p_phone: item.phone,
        p_note: item.note ?? "",
        p_is_primary: isPrimary,
      }, doneText, EC.addFailed);
  }

  function render() {
    form.hidden = !enabled;
    q("[data-ec-search-row]").hidden = !enabled;
    addButton.textContent = editingId
      ? (EC.saveLabel ?? "") : (EC.addLabel ?? "");
    cancelButton.hidden = !editingId;
    if (!enabled || !primaryFilterEnabled) {
      primaryOnly = false;
    }
    if (!enabled) {
      relationFilter = "all";
      searchQuery = "";
      if (searchInput.value) searchInput.value = "";
    }
    const relations = emergencyRelationsPresent(
      items, EC.relations);
    if (relationFilter !== "all" && !relations.some(
        ([id]) => id === relationFilter)) {
      relationFilter = "all";
    }
    relationRow.replaceChildren();
    if (enabled && relations.length) {
      relationRow.append(text("p", "people-profile-line",
        EC.relationFilterLabel ?? ""));
      for (const [value, chipLabel] of
          [["all", EC.allLabel ?? "All"], ...relations]) {
        const chip = actionButton(
          value === relationFilter
            ? `${chipLabel} ✓` : chipLabel,
          () => {
            if (value !== relationFilter) {
              relationFilter = value;
              render();
            }
          });
        chip.setAttribute("aria-pressed",
          String(value === relationFilter));
        relationRow.append(chip);
      }
    }
    primaryRow.replaceChildren();
    if (enabled && primaryFilterEnabled && items.length) {
      const label = EC.primaryFilter?.label ?? "";
      const toggle = actionButton(
        primaryOnly ? `${label} \u2713` : label, () => {
          primaryOnly = !primaryOnly;
          if (primaryOnly
              && RPCS.recordPeopleEmergencyPrimaryFilter) {
            void Promise.resolve(supabase.rpc(
              RPCS.recordPeopleEmergencyPrimaryFilter))
              .catch(() => {});
          }
          render();
        });
      toggle.setAttribute("aria-pressed", String(primaryOnly));
      primaryRow.append(toggle);
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "people-profile-line",
        EC.loading ?? ""));
      return;
    }
    if (failed && !items.length) {
      list.append(text("p", "people-profile-line",
        EC.unavailable ?? ""));
      list.append(actionButton(EC.retryLabel ?? "Try again",
        () => void load(false, true)));
      return;
    }
    if (!enabled) {
      list.append(text("p", "people-profile-line",
        EC.featureOff ?? ""));
    }
    const visible = items
      .filter((item) => emergencyMatches(item,
        enabled ? searchQuery : "",
        enabled ? relationFilter : "all",
        labelOf(EC.relations, item.relation),
        enabled && primaryFilterEnabled && primaryOnly))
      .sort((a, b) =>
        Number(b.isPrimary === true)
          - Number(a.isPrimary === true)
        || String(a.name ?? "")
          .localeCompare(String(b.name ?? "")));
    if (!visible.length) {
      list.append(text("p", "people-profile-line",
        !items.length ? (EC.empty ?? "")
          : primaryOnly
            ? (EC.primaryFilter?.empty ?? EC.emptySearch ?? "")
            : (EC.emptySearch ?? "")));
      return;
    }
    if (editingId) {
      list.append(text("p", "people-profile-line",
        EC.editingLine ?? ""));
    }
    for (const item of visible) {
      const box = document.createElement("div");
      box.append(text("p", "people-profile-line",
        fill(EC.itemLine, {
          name: item.name,
          relation: labelOf(EC.relations, item.relation),
        }) + (item.isPrimary
          ? ` · ${EC.primaryLine ?? ""}` : "")));
      box.append(text("p", "people-profile-line",
        fill(EC.phoneLine, { phone: item.phone })));
      if (item.note) {
        box.append(text("p", "people-profile-line",
          item.note));
      }
      const actions = document.createElement("p");
      actions.className = "people-profile-line";
      if (emergencyValidPhone(item.phone, EC)) {
        const anchor = document.createElement("a");
        anchor.href = emergencyTelHref(item.phone);
        anchor.textContent = fill(EC.callLabel,
          { name: item.name });
        actions.append(anchor);
      }
      if (enabled && !item.isPrimary) {
        actions.append(actionButton(EC.makePrimaryLabel,
          () => void saveContact(item, true, EC.saved),
          busy.has(`save:${item.id}`)));
      }
      if (enabled) {
        actions.append(actionButton(EC.editLabel, () => {
          editingId = item.id;
          nameInput.value = item.name ?? "";
          relationSelect.value = item.relation
            ?? relationSelect.value;
          phoneInput.value = item.phone ?? "";
          noteInput.value = item.note ?? "";
          primaryInput.checked = item.isPrimary === true;
          render();
          nameInput.focus();
        }));
      }
      actions.append(actionButton(EC.deleteLabel, () => {
        if (!window.confirm(EC.deleteLabel ?? "")) return;
        void runAction(`delete:${item.id}`,
          RPCS.deletePeopleEmergencyContact,
          { p_id: item.id }, EC.deleted, EC.deleteFailed);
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
        RPCS.myPeopleEmergencyContacts,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.contacts)
        ? result.contacts : [];
      const nextEnabled = result?.enabled !== false;
      const nextPrimaryFilterEnabled =
        result?.primaryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextPrimaryFilterEnabled, next]);
      enabled = nextEnabled;
      primaryFilterEnabled = nextPrimaryFilterEnabled;
      if (!enabled || !primaryFilterEnabled) {
        primaryOnly = false;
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
      console.warn(
        "Emergency contacts could not load.", error);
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
    const name = nameInput.value.trim();
    const phone = phoneInput.value.trim();
    const note = noteInput.value.trim();
    if (!name || name.length > (EC.nameMaxLength ?? 80)
        || !(EC.relations ?? []).some(
          ([id]) => id === relationSelect.value)
        || !emergencyValidPhone(phone, EC)
        || note.length > (EC.noteMaxLength ?? 200)) {
      message.textContent = EC.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = EC.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.savePeopleEmergencyContact, {
        p_id: editingId,
        p_name: name,
        p_relation: relationSelect.value,
        p_phone: phone,
        p_note: note,
        p_is_primary: primaryInput.checked,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = EC.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (EC.saved ?? "") : (EC.added ?? "");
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
      const base = CHANNELS?.peopleEmergencyContactsLive
        || "people-emergency-contacts-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleEmergencyContacts },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(EC.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
