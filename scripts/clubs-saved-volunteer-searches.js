// Clubs saved volunteer searches (v704
// BIG): your own saved searches only --
// a keyword plus an optional central
// club (CLUBS.items) and/or your own
// signup status from the central
// volunteerShifts.statusLabels, the
// same lists, no duplicates. On open,
// each saved search shows a plain line
// naming volunteer calls/shifts exactly
// as the board lets you see them
// (title, role, club, date, shift and
// status as the board shows them),
// worked out on the server reusing
// board visibility: open calls still
// to come, your own calls and calls
// you signed up for, blocked pairs
// excluded. Signup names and notes are
// never in the payload; nothing about
// a match is stored, no alerts.
// Keyword matches title, role, club or
// status. Edit or delete your own, and
// search your own saved searches, with
// a plain All plus each central club in
// your saved searches as a club filter
// (v705 SMALL; any-club searches only
// under All). Nobody else sees them; no
// counts are shown. Copy and limits central in
// CLUBS.savedVolunteerSearches. The
// panel sits near volunteer shifts;
// signed-out hides it; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, CLUBS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = CLUBS.savedVolunteerSearches ?? {};
const VOL = CLUBS.volunteerShifts ?? {};
const STATUSES = Object.entries(VOL.statusLabels ?? {});
const clubSlug = (name) => String(name ?? "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "");
const CLUB_OPTIONS = (CLUBS.items ?? [])
  .map((club) => [clubSlug(club?.[1]), club?.[1] ?? ""]);
const anchor = document.querySelector("#clubVolunteer");
if (anchor) {
  const panel = document.createElement("section");
  panel.className = "club-planner";
  panel.id = "clubsSavedVolunteerSearches";
  panel.hidden = true;
  anchor.after(panel);

  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusName = (id) => STATUSES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const clubName = (slug) => CLUB_OPTIONS
    .find(([value]) => value === slug)?.[1] ?? slug ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // reusing the board's own status wording.
  function clubsVolunteerSavedMatches(saved, query,
      clubs, statuses, anyClub, anyStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const club = saved?.clubSlug
      ? (clubs ?? []).find(([slug]) =>
          slug === saved.clubSlug)?.[1] ?? ""
      : (anyClub ?? "");
    const status = saved?.status
      ? (statuses ?? []).find(([id]) =>
          id === saved.status)?.[1] ?? ""
      : (anyStatus ?? "");
    return [saved?.keyword, saved?.clubSlug, club,
      saved?.status, status]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function clubsVolunteerSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function clubsVolunteerSavedMatchLines(matches,
      clubs, statuses, lines, volunteer) {
    return (matches ?? []).map((item) => {
      const own = item?.status
        ? (statuses ?? []).find(([id]) =>
            id === item.status)?.[1] ?? item.status
        : "";
      const statusText = own
        || (item?.callStatus === "closed"
          ? (volunteer?.closedTag ?? "") : "");
      return fill(lines.matchName, {
        title: item?.title ?? "",
        role: item?.role ?? "",
        club: (clubs ?? []).find(([slug]) =>
          slug === item?.clubSlug)?.[1]
          ?? item?.clubSlug ?? "",
        date: item?.date ?? "",
        start: String(item?.start ?? "").slice(0, 5),
        end: String(item?.end ?? "").slice(0, 5),
        status: statusText
          ? fill(lines.statusPart, { status: statusText })
          : "",
      });
    });
  }

  function clubsVolunteerSavedClubOptions(items,
      clubs, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.clubSlug).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(clubs ?? [])
        .filter(([slug]) => present.has(slug))];
  }
  function clubsVolunteerSavedClubMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.clubSlug ?? "").trim() === key;
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let clubFilter =
    SS.clubFilter?.allValue ?? "all";
  let clubFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "club-planner-hint";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "club-share-btn";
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
    row.className = "club-event-form";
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
    return { keyword: "", clubSlug: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.clubSlug && !CLUB_OPTIONS
          .some(([slug]) => slug === draft.clubSlug))
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveClubsSavedVolunteerSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_club_slug: draft.clubSlug,
        p_status: draft.status,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function selectField(labelText, anyLabel, options,
      value, onChange) {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const [optionValue, label] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = label;
      select.append(option);
    }
    select.value = options
      .some(([optionValue]) => optionValue === value)
      ? value : "";
    select.addEventListener("change", () => {
      onChange(select.value);
    });
    return field(labelText, select);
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
    form.append(
      field(SS.keywordLabel, keyword),
      selectField(SS.clubLabel, SS.anyClub, CLUB_OPTIONS,
        draft.clubSlug,
        (value) => { draft.clubSlug = value; }),
      selectField(SS.statusLabel, SS.anyStatus, STATUSES,
        draft.status,
        (value) => { draft.status = value; }),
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
    wrap.className = "club-planner-item";
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      club: item.clubSlug
        ? clubName(item.clubSlug) : SS.anyClub,
      status: item.status
        ? statusName(item.status) : SS.anyStatus })));
    if (enabled && parentEnabled) {
      const matches = clubsVolunteerSavedMatchLines(
        item.matches, CLUB_OPTIONS, STATUSES, SS, VOL);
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
          clubSlug: item.clubSlug ?? "",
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
        RPCS.deleteClubsSavedVolunteerSearch,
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
      status.className = "club-announcement-meta";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.volunteerOff));
      searchQuery = "";
      clubFilter = SS.clubFilter?.allValue ?? "all";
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
      const CF = SS.clubFilter ?? {};
      if (clubFilterEnabled) {
        const options =
          clubsVolunteerSavedClubOptions(items,
            CLUB_OPTIONS, CF.allLabel, CF.allValue);
        if (!options.some(([value]) =>
            value === clubFilter)) {
          clubFilter = CF.allValue ?? "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = CF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === clubFilter
            ? `${label} \u2713` : label, () => {
            if (clubFilter === value) return;
            clubFilter = value;
            render();
            if (RPCS
                .recordClubsSavedVolunteerSearchClubFilter) {
              void supabase.rpc(RPCS
                .recordClubsSavedVolunteerSearchClubFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === clubFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        clubFilter = CF.allValue ?? "all";
      }
    }
    const visible = clubsVolunteerSavedSortItems(
      items.filter((item) =>
        clubsVolunteerSavedClubMatches(item,
          enabled && parentEnabled
            && clubFilterEnabled
            ? clubFilter
            : (SS.clubFilter?.allValue ?? "all"),
          SS.clubFilter?.allValue ?? "all")
        && clubsVolunteerSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          CLUB_OPTIONS, STATUSES,
          SS.anyClub, SS.anyStatus)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && clubFilterEnabled
            && clubFilter
              !== (SS.clubFilter?.allValue ?? "all")
            ? (SS.clubFilter?.empty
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
        RPCS.myClubsSavedVolunteerSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextClubFilterEnabled =
        result?.clubFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextClubFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      clubFilterEnabled = nextClubFilterEnabled;
      if (!enabled || !parentEnabled
          || !clubFilterEnabled) {
        searchQuery = "";
        clubFilter = SS.clubFilter?.allValue ?? "all";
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
        ?.clubsSavedVolunteerSearchesLive
        || "clubs-saved-volunteer-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.clubsSavedVolunteerSearches,
          TABLES.clubVolunteerCalls,
          TABLES.clubVolunteerShifts,
          TABLES.clubVolunteerSignups]) {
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
