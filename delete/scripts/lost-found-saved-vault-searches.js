// Lost & Found saved vault searches
// (v729 BIG): your own saved searches
// only -- a keyword plus an optional
// central status (LOST_FOUND.vault
// .statusLabels, the same list, no
// duplicate). On open, each saved
// search shows a plain line naming
// only your own vault items that
// match (name, category and status
// only; keyword matches name,
// category, usual place or status,
// and your note and photo are never
// matched or in the payload), worked
// out on the server for you only.
// Nothing about a match is stored
// and no alerts are sent. Edit or
// delete your own, and search your
// own saved searches, with a plain
// All plus each status in your own saved
// searches filtering them by status,
// composing with the own-search text;
// any-status searches only under All
// (v730 SMALL). Nobody else
// sees them; no counts are shown.
// Copy and limits central in
// LOST_FOUND.vault.savedSearches.
// Signed-out hides it; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, LOST_FOUND }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = LOST_FOUND.vault?.savedSearches ?? {};
const STATUS_OPTIONS = Object.entries(
  LOST_FOUND.vault?.statusLabels ?? {});
const panel = document.querySelector(
  "#lostFoundSavedVaultSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusName = (slug) => STATUS_OPTIONS
    .find(([value]) => value === slug)?.[1] ?? slug ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function lostVaultSavedMatches(saved, query,
      anyStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.status || (anyStatus ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function lostVaultSavedStatusOptions(items,
      statuses, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.status).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(statuses ?? [])
        .filter(([status]) => present.has(status))];
  }
  function lostVaultSavedStatusMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.status ?? "").trim() === key;
  }
  function lostVaultSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function lostVaultSavedMatchLines(matches,
      lines) {
    return (matches ?? []).map((item) =>
      fill(lines.matchName, {
        name: item?.name ?? "",
        category: item?.category ?? "",
        status: statusName(item?.status),
      }));
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter =
    SS.statusFilter?.allValue ?? "all";
  let statusFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "lf-claim-hint";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "lf-claim";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "lf-claim-thread";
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
    return { keyword: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.status && !STATUS_OPTIONS
          .some(([slug]) => slug === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveLostFoundSavedVaultSearch, {
        p_id: editingId,
        p_keyword: keyword,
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
    keyword.className = "lf-claim-input";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const select = document.createElement("select");
    select.className = "lf-claim-input";
    select.setAttribute("aria-label", SS.statusLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyStatus ?? "";
    select.append(any);
    for (const [value, label] of STATUS_OPTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = STATUS_OPTIONS
      .some(([value]) => value === draft.status)
      ? draft.status : "";
    select.addEventListener("change", () => {
      draft.status = select.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.statusLabel, select),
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
    wrap.className = "";
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      status: item.status
        ? statusName(item.status) : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const matches = lostVaultSavedMatchLines(
        item.matches, SS);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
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
        RPCS.deleteLostFoundSavedVaultSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("p");
    title.className = "lf-claim-hint";
    title.textContent = SS.title ?? "";
    const intro = note(SS.hint);
    intro.className = "lf-claim-hint";
    panel.append(title, intro);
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
      status.className = "lf-claim-hint";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.vaultOff));
      searchQuery = "";
      statusFilter =
        SS.statusFilter?.allValue ?? "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "lf-claim-input";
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
      const GF = SS.statusFilter ?? {};
      if (statusFilterEnabled) {
        const options =
          lostVaultSavedStatusOptions(items,
            STATUS_OPTIONS, GF.allLabel, GF.allValue);
        if (!options.some(([value]) =>
            value === statusFilter)) {
          statusFilter = GF.allValue ?? "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = GF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === statusFilter
            ? `${label} \u2713` : label, () => {
            if (statusFilter === value) return;
            statusFilter = value;
            render();
            if (RPCS
                .recordLostFoundSavedVaultSearchStatusFilter) {
              void supabase.rpc(RPCS
                .recordLostFoundSavedVaultSearchStatusFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === statusFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        statusFilter = GF.allValue ?? "all";
      }
    }
    const visible = lostVaultSavedSortItems(
      items.filter((item) =>
        lostVaultSavedStatusMatches(item,
          enabled && parentEnabled
            && statusFilterEnabled
            ? statusFilter
            : (SS.statusFilter?.allValue ?? "all"),
          SS.statusFilter?.allValue ?? "all")
        && lostVaultSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyStatus)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && statusFilterEnabled
            && statusFilter
              !== (SS.statusFilter?.allValue ?? "all")
            ? (SS.statusFilter?.empty
              ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) {
      panel.append(renderItem(item));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } = await supabase.rpc(
        RPCS.myLostFoundSavedVaultSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextStatusFilterEnabled =
        result?.statusFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextStatusFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      statusFilterEnabled =
        nextStatusFilterEnabled;
      if (!enabled || !parentEnabled
          || !statusFilterEnabled) {
        statusFilter =
          SS.statusFilter?.allValue ?? "all";
      }
      if (!enabled || !parentEnabled) searchQuery = "";
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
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
        ?.lostFoundSavedVaultSearchesLive
        || "lost-found-saved-vault-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.lostFoundSavedVaultSearches]) {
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
