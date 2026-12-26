// Academics saved lab-partner
// searches (v710 BIG): your own saved
// searches only -- a keyword plus an
// optional lab subject and an optional
// status, both from the central
// lab-partners config. On open, each
// saved search shows a plain line
// naming lab-partner listings visible
// to you (@username, lab subjects,
// section or batch and status only;
// keyword matches @username, lab
// subject, section or batch or
// status), worked out on the server
// for you only. Your own listing
// shows in either status, other
// members' only while active.
// Availability, traits and notes are
// never matched on and never in the
// payload; nothing about a match is
// A plain All plus each lab subject in
// your own saved searches filters them
// by subject, composing with the
// own-search text; any-subject
// searches only under All (v711
// SMALL).
// stored and no alerts are sent. Edit
// or delete your own, and search your
// own saved searches. Nobody else
// sees them; no counts are shown.
// Copy and limits central in
// ACADEMICS.labPartners.savedSearches,
// subjects and statuses in
// ACADEMICS.labPartners. The panel
// sits beside the lab partners panel;
// signed-out hides it; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const LP = ACADEMICS.labPartners ?? {};
const SS = LP.savedSearches ?? {};
const SCOPES = (LP.subjects ?? [])
  .map((subject) => [subject, subject]);
const STATUSES =
  Object.entries(LP.statusLabels ?? {});
const panel = document.querySelector(
  "#labPartnerSavedSearchesView");
const boardPanel = document.querySelector(
  "#labPartnersView");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const scopeName = (id) => SCOPES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const statusName = (id) => STATUSES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // reusing the central status wording.
  function labPartnerSavedMatches(saved, query,
      scopes, statuses, anyScope, anyStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const scope = saved?.scope
      ? (scopes ?? []).find(([id]) =>
          id === saved.scope)?.[1] ?? ""
      : (anyScope ?? "");
    const status = saved?.status
      ? (statuses ?? []).find(([id]) =>
          id === saved.status)?.[1] ?? ""
      : (anyStatus ?? "");
    return [saved?.keyword, saved?.scope, scope,
      saved?.status, status]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function labPartnerSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function labPartnerSavedMatchLines(matches,
      scopes, statuses, lines) {
    return (matches ?? []).map((item) =>
      fill(lines.matchName, {
        username: item?.username ?? "",
        subjects: (item?.subjects ?? [])
          .join(lines.subjectsJoin ?? ", "),
        section: item?.section ?? "",
        status: (statuses ?? []).find(([id]) =>
          id === item?.status)?.[1]
          ?? item?.status ?? "",
        own: item?.isOwn === true
          ? (lines.ownSuffix ?? "") : "",
      }));
  }

  function labPartnerSavedSubjectOptions(items,
      scopes, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.scope).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(scopes ?? [])
        .filter(([id]) => present.has(id))];
  }
  function labPartnerSavedSubjectMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.scope ?? "").trim() === key;
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter =
    SS.subjectFilter?.allValue ?? "all";
  let subjectFilterEnabled = true;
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

  const note = (text, cls = "timetable-class") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "timetable-delete";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "timetable-class";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "timetable-class";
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
    return { keyword: "", scope: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.scope && !SCOPES
          .some(([id]) => id === draft.scope))
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedLabPartnerSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_scope: draft.scope,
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
    keyword.className = "timetable-class";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const select = document.createElement("select");
    select.className = "timetable-class";
    select.setAttribute("aria-label", SS.statusLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyStatus ?? "";
    select.append(any);
    for (const [value, label] of STATUSES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = STATUSES
      .some(([value]) => value === draft.status)
      ? draft.status : "";
    select.addEventListener("change", () => {
      draft.status = select.value;
    });
    const scopeSelect = document.createElement("select");
    scopeSelect.className = "timetable-class";
    scopeSelect.setAttribute("aria-label", SS.scopeLabel ?? "");
    const anyScope = document.createElement("option");
    anyScope.value = "";
    anyScope.textContent = SS.anyScope ?? "";
    scopeSelect.append(anyScope);
    for (const [value, label] of SCOPES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      scopeSelect.append(option);
    }
    scopeSelect.value = SCOPES
      .some(([value]) => value === draft.scope)
      ? draft.scope : "";
    scopeSelect.addEventListener("change", () => {
      draft.scope = scopeSelect.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.scopeLabel, scopeSelect),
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
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" }),
      "timetable-class"));
    wrap.append(note(fill(SS.metaLine, {
      scope: item.scope
        ? scopeName(item.scope) : SS.anyScope,
      status: item.status
        ? statusName(item.status) : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const matches = labPartnerSavedMatchLines(
        item.matches, SCOPES, STATUSES, SS);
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
          scope: item.scope ?? "",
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
        RPCS.deleteAcademicsSavedLabPartnerSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    syncVisibility();
    panel.replaceChildren();
    panel.append(note(SS.title,
      "timetable-class"), note(SS.hint));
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
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.parentOff));
      searchQuery = "";
      subjectFilter =
        SS.subjectFilter?.allValue ?? "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "timetable-class";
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
      const GF = SS.subjectFilter ?? {};
      if (subjectFilterEnabled) {
        const options =
          labPartnerSavedSubjectOptions(items,
            SCOPES, GF.allLabel, GF.allValue);
        if (!options.some(([value]) =>
            value === subjectFilter)) {
          subjectFilter = GF.allValue ?? "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = GF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === subjectFilter
            ? `${label} \u2713` : label, () => {
            if (subjectFilter === value) return;
            subjectFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedLabPartnerSearchSubjectFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedLabPartnerSearchSubjectFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === subjectFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        subjectFilter = GF.allValue ?? "all";
      }
    }
    const visible = labPartnerSavedSortItems(
      items.filter((item) =>
        labPartnerSavedSubjectMatches(item,
          enabled && parentEnabled
            && subjectFilterEnabled
            ? subjectFilter
            : (SS.subjectFilter?.allValue ?? "all"),
          SS.subjectFilter?.allValue ?? "all")
        && labPartnerSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SCOPES, STATUSES, SS.anyScope,
          SS.anyStatus)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && subjectFilterEnabled
            && subjectFilter
              !== (SS.subjectFilter?.allValue ?? "all")
            ? (SS.subjectFilter?.empty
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
      signedIn =
        Boolean(sessionData?.session?.user?.id);
      if (!signedIn) {
        syncVisibility();
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsSavedLabPartnerSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextSubjectFilterEnabled =
        result?.subjectFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextSubjectFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      subjectFilterEnabled =
        nextSubjectFilterEnabled;
      if (!enabled || !parentEnabled
          || !subjectFilterEnabled) {
        subjectFilter =
          SS.subjectFilter?.allValue ?? "all";
      }
      if (!enabled || !parentEnabled) searchQuery = "";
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
        ?.academicsSavedLabPartnerSearchesLive
        || "academics-saved-lab-partner-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedLabPartnerSearches,
          TABLES.academicsLabPartnerListings]) {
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
