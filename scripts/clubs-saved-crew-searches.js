// Clubs saved crew searches
// (v714 BIG): your own saved searches
// only -- a keyword plus an optional
// club scope from the central club list
// and an optional role scope from the
// central event crew roles. On open,
// each saved search shows a plain line
// naming only crews you created or are
// a member of (event, club, date, time,
// place, status and your own role only;
// keyword matches event, club, date,
// time, place, status or your role),
// worked out on the server for you
// only. Join code, other members,
// tasks and notes are never matched on
// and never in the payload; nothing
// about a match is stored and no
// alerts are sent. Edit or delete your
// own, and search your own saved
// searches. Nobody else sees them; no
// counts are shown. A plain All plus
// each club in your own saved
// searches filters them by club,
// composing with the own-search text;
// any-club searches only under All
// (v715 SMALL). Copy and limits
// central in CLUBS.eventCrew
// .savedSearches, clubs in CLUBS.items,
// roles in CLUBS.eventCrew.roles,
// status wording in .savedSearches
// .statusLabels. Signed-out hides the
// panel; text renders with textContent
// only.
import { RPCS, TABLES, CHANNELS, CLUBS }
  from "./config.js";
import { supabase } from "./supabase.js";

const CREW = CLUBS.eventCrew ?? {};
const SS = CREW.savedSearches ?? {};
const clubSlug = (name) => String(name ?? "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "");
const CLUB_SCOPES = (CLUBS.items ?? [])
  .filter((club) => club?.[1])
  .map((club) => [clubSlug(club[1]), club[1]]);
const ROLE_SCOPES = (CREW.roles ?? [])
  .filter(Boolean).map((value) => [value, value]);
const STATUSES =
  Object.entries(SS.statusLabels ?? {});
const panel = document.querySelector(
  "#clubsSavedCrewSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const scopeName = (scopes, id) => scopes
    .find(([value]) => value === id)?.[1] ?? id ?? "";
    // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // reusing the central status wording.
  function clubsCrewSavedMatches(saved, query,
      clubs, roles, anyClub, anyRole) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const club = saved?.club
      ? (clubs ?? []).find(([id]) =>
          id === saved.club)?.[1] ?? ""
      : (anyClub ?? "");
    const role = saved?.role
      ? (roles ?? []).find(([id]) =>
          id === saved.role)?.[1] ?? ""
      : (anyRole ?? "");
    return [saved?.keyword, saved?.club, club,
      saved?.role, role]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function clubsCrewSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function clubsCrewSavedClubOptions(items,
      scopes, allLabel, allValue) {
    const present = new Set((items ?? [])
      .map((item) => item?.club).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? "All"],
      ...(scopes ?? [])
        .filter(([id]) => present.has(id))];
  }
  function clubsCrewSavedClubMatches(item,
      filter, allValue) {
    const key = String(filter ?? allValue ?? "all")
      .trim();
    if (!key || key === (allValue ?? "all")) {
      return true;
    }
    return String(item?.club ?? "").trim() === key;
  }
  function clubsCrewSavedMatchLines(matches,
      statuses, lines, clubs) {
    return (matches ?? []).map((item) =>
      fill(lines.matchName, {
        title: item?.title ?? "",
        club: (clubs ?? []).find(([id]) =>
          id === item?.club)?.[1]
          ?? item?.club ?? "",
        date: item?.date ?? "",
        time: item?.time
          ? fill(lines.timePart, { time: item.time })
          : "",
        place: item?.place
          ? fill(lines.placePart,
            { place: item.place }) : "",
        role: item?.role ?? (lines.anyRole ?? ""),
        status: (statuses ?? []).find(([id]) =>
          id === item?.status)?.[1]
          ?? item?.status ?? "",
        own: item?.isOwn === true
          ? (lines.ownSuffix ?? "") : "",
      }));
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
  let signedIn = false;
  const busy = new Set();

  const syncVisibility = () => {
    panel.hidden = !signedIn;
  };
  const note = (text, cls = "mess-favourites-note") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "mess-favourites-remove";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "mess-favourites-note";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "mess-favourites-form";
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
    return { keyword: "", club: "", role: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.club && !CLUB_SCOPES
          .some(([id]) => id === draft.club))
        || (draft.role && !ROLE_SCOPES
          .some(([id]) => id === draft.role))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveClubsSavedCrewSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_club: draft.club,
        p_role: draft.role,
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
    keyword.className = "mess-favourites-note";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const makeSelect = (label, scopes, anyLabel,
        value, onChange) => {
      const select = document.createElement("select");
      select.className = "mess-favourites-note";
      select.setAttribute("aria-label", label ?? "");
      const any = document.createElement("option");
      any.value = "";
      any.textContent = anyLabel ?? "";
      select.append(any);
      for (const [optionValue, optionLabel]
          of scopes) {
        const option = document.createElement("option");
        option.value = optionValue;
        option.textContent = optionLabel;
        select.append(option);
      }
      select.value = scopes
        .some(([optionValue]) => optionValue === value)
        ? value : "";
      select.addEventListener("change", () => {
        onChange(select.value);
      });
      return select;
    };
    const clubSelect = makeSelect(SS.clubLabel,
      CLUB_SCOPES, SS.anyClub, draft.club,
      (value) => { draft.club = value; });
    const roleSelect = makeSelect(SS.roleLabel,
      ROLE_SCOPES, SS.anyRole, draft.role,
      (value) => { draft.role = value; });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.clubLabel, clubSelect),
      field(SS.roleLabel, roleSelect),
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
      "mess-favourites-note"));
    wrap.append(note(fill(SS.metaLine, {
      club: item.club
        ? scopeName(CLUB_SCOPES, item.club)
        : SS.anyClub,
      role: item.role
        ? scopeName(ROLE_SCOPES, item.role)
        : SS.anyRole })));
    if (enabled && parentEnabled) {
      const matches = clubsCrewSavedMatchLines(
        item.matches, STATUSES, SS, CLUB_SCOPES);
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
          club: item.club ?? "",
          role: item.role ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteClubsSavedCrewSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    syncVisibility();
    panel.replaceChildren();
    panel.append(note(SS.title,
      "mess-favourites-note"), note(SS.hint,
      "mess-favourites-note"));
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
      clubFilter =
        SS.clubFilter?.allValue ?? "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "mess-favourites-note";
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
      const GF = SS.clubFilter ?? {};
      if (clubFilterEnabled) {
        const options =
          clubsCrewSavedClubOptions(items,
            CLUB_SCOPES, GF.allLabel, GF.allValue);
        if (!options.some(([value]) =>
            value === clubFilter)) {
          clubFilter = GF.allValue ?? "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = GF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === clubFilter
            ? `${label} \u2713` : label, () => {
            if (clubFilter === value) return;
            clubFilter = value;
            render();
            if (RPCS
                .recordClubsSavedCrewSearchClubFilter) {
              void supabase.rpc(RPCS
                .recordClubsSavedCrewSearchClubFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === clubFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        clubFilter = GF.allValue ?? "all";
      }
    }
    const visible = clubsCrewSavedSortItems(
      items.filter((item) =>
        clubsCrewSavedClubMatches(item,
          enabled && parentEnabled
            && clubFilterEnabled
            ? clubFilter
            : (SS.clubFilter?.allValue ?? "all"),
          SS.clubFilter?.allValue ?? "all")
        && clubsCrewSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          CLUB_SCOPES, ROLE_SCOPES,
          SS.anyClub, SS.anyRole)));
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
      signedIn =
        Boolean(sessionData?.session?.user?.id);
      if (!signedIn) {
        syncVisibility();
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myClubsSavedCrewSearches,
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
      clubFilterEnabled =
        nextClubFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !clubFilterEnabled) {
        clubFilter =
          SS.clubFilter?.allValue ?? "all";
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
        ?.clubsSavedCrewSearchesLive
        || "clubs-saved-crew-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.clubsSavedCrewSearches,
          TABLES.clubEventCrews,
          TABLES.clubEventCrewMembers]) {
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
