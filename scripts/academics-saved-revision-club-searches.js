// Academics saved revision-club searches
// (v720 BIG): your own saved searches
// only -- a keyword plus an optional
// status scope from the central
// ACADEMICS.revisionClub.statusLabels
// (Open/Closed, no duplicate list)
// and/or an optional subject in your
// own words (as clubs use).
// On open, each saved search shows a
// plain line naming only revision
// clubs you created or are a member
// of (name, subject and status only;
// keyword matches name, subject or
// status), worked out
// on the server for you only. Club
// code, other members, weekly goal,
// sessions and board are never matched on
// and never in the payload; no
// aggregate counts, nothing about a
// match is stored and no alerts are
// sent. Edit or delete your own, and
// search your own saved searches, with
// a plain All plus each status in your
// own saved searches as a status filter
// (v721 SMALL; any-status searches
// only under All, composing with
// own-search).
// Nobody else sees them; no counts
// are shown. Copy and limits central
// in ACADEMICS.revisionClub.savedSearches.
// The panel sits after the revision
// club and follows its tab;
// signed-out hides it; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = ACADEMICS.revisionClub?.savedSearches ?? {};
const STATUSES =
  Object.entries(ACADEMICS.revisionClub?.statusLabels ?? {});
const panel = document.querySelector(
  "#revisionClubSavedSearchesView");
const boardPanel = document.querySelector(
  "#revisionClubView");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusName = (id) => STATUSES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // reusing the central status wording.
  function revisionClubSavedMatches(saved, query,
      statuses, anyStatus, anySubject) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const status = saved?.status
      ? (statuses ?? []).find(([id]) =>
          id === saved.status)?.[1] ?? ""
      : (anyStatus ?? "");
    return [saved?.keyword, saved?.status, status,
      saved?.subject || (anySubject ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function revisionClubSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function revisionClubSavedMatchLines(matches,
      statuses, lines) {
    return (matches ?? []).map((item) =>
      fill(lines.matchName, {
        name: item?.name ?? "",
        subject: item?.subject ?? "",
        status: (statuses ?? []).find(([id]) =>
          id === item?.status)?.[1]
          ?? item?.status ?? "",
        own: item?.isOwn === true
          ? (lines.ownSuffix ?? "") : "",
      }));
  }

  function revisionClubSavedStatusOptions(items,
      scopes, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.status).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(scopes ?? [])
        .filter(([id]) => present.has(id))];
  }
  function revisionClubSavedStatusMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.status ?? "").trim() === key;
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
  let signedIn = false;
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
  const busy = new Set();

  const note = (text, cls = "timetable-class") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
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
    return { keyword: "", status: "", subject: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || draft.subject.trim().length
          > (SS.subjectMaxLength ?? 80)
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedRevisionClubSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_status: draft.status,
        p_subject: draft.subject.trim(),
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
    const select = document.createElement("select");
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
    const subject = document.createElement("input");
    subject.type = "text";
    subject.autocomplete = "off";
    subject.value = draft.subject;
    subject.placeholder = SS.subjectPlaceholder ?? "";
    subject.maxLength = SS.subjectMaxLength ?? 80;
    subject.setAttribute("aria-label",
      SS.subjectLabel ?? "");
    subject.addEventListener("input", () => {
      draft.subject = subject.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.statusLabel, select),
      field(SS.subjectLabel, subject),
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
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      status: item.status
        ? statusName(item.status) : SS.anyStatus,
      subject: item.subject || SS.anySubject })));
    if (enabled && parentEnabled) {
      const matches = revisionClubSavedMatchLines(
        item.matches, STATUSES, SS);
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
          subject: item.subject ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedRevisionClubSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.textContent = SS.title ?? "";
    panel.append(title, note(SS.hint));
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
      statusFilter =
        SS.statusFilter?.allValue ?? "all";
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
      const GF = SS.statusFilter ?? {};
      if (statusFilterEnabled) {
        const options =
          revisionClubSavedStatusOptions(items,
            STATUSES, GF.allLabel, GF.allValue);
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
                .recordAcademicsSavedRevisionClubSearchStatusFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedRevisionClubSearchStatusFilter)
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
    const visible = revisionClubSavedSortItems(
      items.filter((item) =>
        revisionClubSavedStatusMatches(item,
          enabled && parentEnabled
            && statusFilterEnabled
            ? statusFilter
            : (SS.statusFilter?.allValue ?? "all"),
          SS.statusFilter?.allValue ?? "all")
        && revisionClubSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          STATUSES, SS.anyStatus, SS.anySubject)));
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
      signedIn = Boolean(userId);
      syncVisibility();
      if (!userId) return;
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsSavedRevisionClubSearches,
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
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !statusFilterEnabled) {
        statusFilter =
          SS.statusFilter?.allValue ?? "all";
      }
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
        ?.academicsSavedRevisionClubSearchesLive
        || "academics-saved-revision-club-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedRevisionClubSearches,
          TABLES.revisionClubs,
          TABLES.revisionClubMembers]) {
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
