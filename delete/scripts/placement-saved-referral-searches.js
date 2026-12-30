// Placements saved referral searches
// (v692 BIG): your own saved searches
// only -- a keyword plus an optional
// type and/or status from the central
// referral lists (the same lists, no
// duplicates). On open, each saved
// search shows a plain line naming
// your own referral requests only
// (company, role, type, status and
// deadline exactly as the board shows
// them to you), worked out on the
// server for requests you posted only;
// offers, private notes and links are
// never in the payload and nothing
// about a match is stored, no alerts.
// Keyword matches company, role or
// status. Edit or delete your own,
// and search your own saved searches,
// with a plain All plus each central
// type in your saved searches as a
// type filter (v693 SMALL).
// Nobody else sees them; no counts are
// shown. Copy and limits central in
// PLACEMENTS.referralRequests
// .savedSearches, types and statuses
// in PLACEMENTS.referralRequests. The
// panel sits beside the referral
// board; signed-out hides it; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, PLACEMENTS }
  from "./config.js";
import { supabase } from "./supabase.js";

const RR = PLACEMENTS.referralRequests ?? {};
const SS = RR.savedSearches ?? {};
const TYPES = RR.types ?? [];
const STATUSES = Object.entries(RR.statusLabels ?? {});
const panel = document.querySelector(
  "#placementSavedReferralSearches");
const boardPanel = document.querySelector(
  "#placementReferral");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusLabel = (id) =>
    RR.statusLabels?.[id] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload,
  // reusing the board's own status and
  // deadline wording.
  function referralSavedOwnMatches(saved, query,
      anyType, anyStatus, labelForStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.type || anyType,
      saved?.status || anyStatus,
      labelForStatus ? labelForStatus(saved?.status) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function referralSavedTypeMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.type ?? "") === key;
  }
  function referralSavedTypeOptions(items,
      allValue, allLabel, types) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.type ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(types ?? [])
        .filter((type) =>
          type !== (allValue ?? "all")
          && present.has(type))
        .map((type) => [type, type])];
  }
  function referralSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function referralSavedMatchLine(matches, entryLine,
      labelForStatus, deadlineFor, matchJoin) {
    return (matches ?? []).map((match) =>
      fill(entryLine, {
        company: match?.company ?? "",
        role: match?.role ?? "",
        type: match?.type ?? "",
        status: labelForStatus
          ? labelForStatus(match?.status)
          : match?.status ?? "",
        deadline: deadlineFor
          ? deadlineFor(match) : "",
      })).join(matchJoin ?? "; ");
  }
  const dateLabel = (value) => {
    const date = new Date(`${value ?? ""}T00:00:00`);
    return Number.isFinite(date.getTime())
      ? date.toLocaleDateString(undefined,
        { dateStyle: "medium" }) : "";
  };
  const deadlineText = (match) => match?.expired
    ? (RR.expiredLine ?? "")
    : fill(RR.deadlineLine,
      { date: dateLabel(match?.deadline) });

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let typeFilter =
    SS.typeFilter?.allValue ?? "all";
  let typeFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  let signedIn = false;
  const busy = new Set();

  const syncVisibility = () => {
    panel.hidden = !signedIn
      || Boolean(boardPanel?.hidden);
  };
  if (boardPanel && typeof MutationObserver
      !== "undefined") {
    new MutationObserver(syncVisibility).observe(
      boardPanel,
      { attributes: true, attributeFilter: ["hidden"] });
  }

  const note = (text, cls = "placement-tracker-intro") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "calendar-link";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.append(document.createTextNode(labelText ?? ""),
      control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "placement-tracker-form";
    return row;
  };

  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      messageText = failText ?? SS.actionFailed ?? "";
      render();
      return false;
    }
    messageText = doneText ?? "";
    signature = "";
    await load(false, true);
    messageText = doneText ?? "";
    render();
    return true;
  }

  function freshDraft() {
    return { keyword: "", type: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.type && !TYPES.includes(draft.type))
        || (draft.status
          && !STATUSES.some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePlacementSavedReferralSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_type: draft.type,
        p_status: draft.status,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = formRow();
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const type = document.createElement("select");
    type.setAttribute("aria-label", SS.typeLabel ?? "");
    const anyType = document.createElement("option");
    anyType.value = "";
    anyType.textContent = SS.anyTypeLabel ?? "";
    type.append(anyType);
    for (const value of TYPES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      option.selected = draft.type === value;
      type.append(option);
    }
    type.addEventListener("change", () => {
      draft.type = type.value;
    });
    const status = document.createElement("select");
    status.setAttribute("aria-label", SS.statusLabel ?? "");
    const anyStatus = document.createElement("option");
    anyStatus.value = "";
    anyStatus.textContent = SS.anyStatusLabel ?? "";
    status.append(anyStatus);
    for (const [id, label] of STATUSES) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      option.selected = draft.status === id;
      status.append(option);
    }
    status.addEventListener("change", () => {
      draft.status = status.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.typeLabel, type),
      field(SS.statusLabel, status),
      btn(editingId ? SS.saveLabel : SS.addLabel,
        () => void saveSearch(), busy.has("save")));
    if (editingId) {
      form.append(btn(SS.cancelEditLabel, () => {
        editingId = null;
        draft = null;
        messageText = "";
        render();
      }));
    }
    return form;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" }),
      "placement-tracker-title"));
    wrap.append(note(fill(SS.metaLine, {
      type: item.type || SS.anyTypeLabel,
      status: item.status
        ? statusLabel(item.status)
        : SS.anyStatusLabel })));
    if (enabled && parentEnabled) {
      const names = referralSavedMatchLine(item.matches,
        SS.matchEntry, statusLabel, deadlineText,
        SS.matchJoin);
      wrap.append(note(names
        ? fill(SS.matchLine, { names })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          type: item.type ?? "",
          status: item.status ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePlacementSavedReferralSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    syncVisibility();
    panel.replaceChildren();
    panel.append(note(SS.title, "placement-tracker-title"),
      note(SS.hint));
    if (!loaded) {
      panel.append(note(SS.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(SS.unavailable));
      const row = formRow();
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) {
      const status = note(messageText);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled
        || !typeFilterEnabled) {
      typeFilter =
        SS.typeFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.boardOff));
      searchQuery = "";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = SS.searchMaxLength ?? 80;
      search.placeholder = SS.searchPlaceholder ?? "";
      search.setAttribute("aria-label", SS.searchLabel ?? "");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector("[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      const searchRow = formRow();
      searchRow.append(field(SS.searchLabel, search));
      panel.append(searchRow);
      const TF = SS.typeFilter ?? {};
      if (typeFilterEnabled) {
        const options =
          referralSavedTypeOptions(items,
            TF.allValue, TF.allLabel, TYPES);
        if (!options.some(([value]) =>
            value === typeFilter)) {
          typeFilter = TF.allValue ?? "all";
        }
        const row = formRow();
        for (const [value, label] of options) {
          const chip = btn(label, () => {
            if (typeFilter === value) return;
            typeFilter = value;
            void supabase.rpc(RPCS
              .recordPlacementSavedReferralSearchTypeFilter)
              .catch(() => {});
            render();
          });
          if (typeFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip,
            document.createTextNode(" "));
        }
        panel.append(field(TF.label, row));
      }
    }
    const visible = referralSavedSortItems(items.filter(
      (item) => referralSavedOwnMatches(item,
        enabled && parentEnabled ? searchQuery : "",
        SS.anyTypeLabel, SS.anyStatusLabel,
        statusLabel)
        && referralSavedTypeMatches(item,
          enabled && parentEnabled
            && typeFilterEnabled
            ? typeFilter
            : (SS.typeFilter?.allValue ?? "all"),
          SS.typeFilter?.allValue ?? "all")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (typeFilterEnabled
            && typeFilter
              !== (SS.typeFilter?.allValue ?? "all")
            ? (SS.typeFilter?.empty
              ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) panel.append(renderItem(item));
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      signedIn = Boolean(sessionData?.session?.user?.id);
      if (!signedIn) {
        syncVisibility();
        return;
      }
      const { data: result, error } =
        await supabase.rpc(
          RPCS.myPlacementSavedReferralSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextFilter =
        result?.typeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      typeFilterEnabled = nextFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !typeFilterEnabled) {
        typeFilter =
          SS.typeFilter?.allValue ?? "all";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      } else {
        syncVisibility();
      }
    } catch (error) {
      console.warn("Saved searches could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS
        ?.placementSavedReferralSearchesLive
        || "placement-saved-referral-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.placementSavedReferralSearches,
          TABLES.placementReferralRequests]) {
        if (!table) continue;
        channel.on("postgres_changes",
          { event: "*", schema: "public", table },
          () => void load());
      }
      channel.subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
