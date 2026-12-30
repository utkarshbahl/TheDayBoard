// People saved tour searches (v693 BIG):
// your own saved searches only -- a keyword
// plus an optional area from the central tour
// areas and/or a language from the central
// language list (the same lists, no
// duplicates). On open, each saved search
// shows a plain line naming visible tour
// guides only (@username, areas, languages
// and availability as the tour panel shows
// them), worked out on the server reusing
// tour visibility exactly: active opt-in
// guides, blocked both ways and self
// excluded; guide notes and private notes
// are never in the payload and nothing about
// a match is stored, no alerts. Keyword
// matches @username, area or language. Edit
// or delete your own, and search your own
// saved searches, with a plain All plus each
// central area in your saved searches as
// an area filter (v694 SMALL). Nobody
// else sees them; no
// counts are shown. Copy and limits central
// in PEOPLE.tourBuddies.savedSearches, areas
// in PEOPLE.tourBuddies and languages in
// PEOPLE.languageExchange. The panel sits
// beside Tour buddies; signed-out hides it;
// text renders with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const TB = PEOPLE.tourBuddies ?? {};
const SS = TB.savedSearches ?? {};
const AREAS = TB.areas ?? [];
const LANGUAGES =
  PEOPLE.languageExchange?.languages ?? [];
const panel = document.querySelector(
  "#peopleSavedTourSearches");
const tourPanel = document.querySelector(
  "#peopleTourBuddies");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload.
  function tourSavedOwnMatches(saved, query,
      anyArea, anyLanguage) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.area || anyArea,
      saved?.language || anyLanguage]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function tourSavedAreaMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.area ?? "") === key;
  }
  function tourSavedAreaOptions(items,
      allValue, allLabel, areas) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.area ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(areas ?? [])
        .filter((area) =>
          area !== (allValue ?? "all")
          && present.has(area))
        .map((area) => [area, area])];
  }
  function tourSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function tourSavedMatchLine(matches, entryLine,
      areasJoin, matchJoin) {
    return (matches ?? []).map((match) =>
      fill(entryLine, {
        username: match?.username ?? "",
        areas: (match?.areas ?? [])
          .join(areasJoin ?? ", "),
        languages: match?.languages ?? "",
        availability: match?.availability ?? "",
      })).join(matchJoin ?? "; ");
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let areaFilter =
    SS.areaFilter?.allValue ?? "all";
  let areaFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  let signedIn = false;
  const busy = new Set();

  const syncVisibility = () => {
    panel.hidden = !signedIn
      || Boolean(tourPanel?.hidden);
  };
  if (tourPanel && typeof MutationObserver
      !== "undefined") {
    new MutationObserver(syncVisibility).observe(
      tourPanel,
      { attributes: true, attributeFilter: ["hidden"] });
  }

  const note = (text, cls = "people-profile-line") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "people-profile-close";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "people-profile-line";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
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
    return { keyword: "", area: "", language: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.area && !AREAS.includes(draft.area))
        || (draft.language
          && !LANGUAGES.includes(draft.language))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePeopleSavedTourSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_area: draft.area,
        p_language: draft.language,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function selectField(labelText, anyLabel, values,
      current, onChange) {
    const select = document.createElement("select");
    select.className = "people-recent-search";
    select.setAttribute("aria-label", labelText ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      option.selected = current === value;
      select.append(option);
    }
    select.addEventListener("change", () => {
      onChange(select.value);
    });
    return field(labelText, select);
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const wrap = document.createElement("div");
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.className = "people-recent-search";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label",
      SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    wrap.append(
      field(SS.keywordLabel, keyword),
      selectField(SS.areaLabel, SS.anyAreaLabel, AREAS,
        draft.area, (value) => { draft.area = value; }),
      selectField(SS.languageLabel, SS.anyLanguageLabel,
        LANGUAGES, draft.language,
        (value) => { draft.language = value; }),
      btn(editingId ? SS.saveLabel : SS.addLabel,
        () => void saveSearch(), busy.has("save")));
    if (editingId) {
      wrap.append(btn(SS.cancelEditLabel, () => {
        editingId = null;
        draft = null;
        messageText = "";
        render();
      }));
    }
    return wrap;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" }),
      "people-profile-title"));
    wrap.append(note(fill(SS.metaLine, {
      area: item.area || SS.anyAreaLabel,
      language: item.language || SS.anyLanguageLabel })));
    if (enabled && parentEnabled) {
      const names = tourSavedMatchLine(item.matches,
        SS.matchEntry, SS.areasJoin, SS.matchJoin);
      wrap.append(note(names
        ? fill(SS.matchLine, { names })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          area: item.area ?? "",
          language: item.language ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePeopleSavedTourSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    syncVisibility();
    panel.replaceChildren();
    panel.append(note(SS.title, "people-profile-title"),
      note(SS.hint));
    if (!loaded) {
      panel.append(note(SS.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(SS.unavailable),
        btn(SS.retryLabel, () => void load(false, true)));
      return;
    }
    if (messageText) {
      const status = note(messageText);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled
        || !areaFilterEnabled) {
      areaFilter =
        SS.areaFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.tourOff));
      searchQuery = "";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "people-recent-search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = SS.searchMaxLength ?? 80;
      search.placeholder = SS.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        SS.searchLabel ?? "");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      panel.append(field(SS.searchLabel, search));
      const AF = SS.areaFilter ?? {};
      if (areaFilterEnabled) {
        const options =
          tourSavedAreaOptions(items,
            AF.allValue, AF.allLabel, AREAS);
        if (!options.some(([value]) =>
            value === areaFilter)) {
          areaFilter = AF.allValue ?? "all";
        }
        const row = note("");
        for (const [value, label] of options) {
          const chip = btn(label, () => {
            if (areaFilter === value) return;
            areaFilter = value;
            void supabase.rpc(RPCS
              .recordPeopleSavedTourSearchAreaFilter)
              .catch(() => {});
            render();
          });
          if (areaFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip,
            document.createTextNode(" "));
        }
        panel.append(field(AF.label, row));
      }
    }
    const visible = tourSavedSortItems(items.filter(
      (item) => tourSavedOwnMatches(item,
        enabled && parentEnabled ? searchQuery : "",
        SS.anyAreaLabel, SS.anyLanguageLabel)
        && tourSavedAreaMatches(item,
          enabled && parentEnabled
            && areaFilterEnabled
            ? areaFilter
            : (SS.areaFilter?.allValue ?? "all"),
          SS.areaFilter?.allValue ?? "all")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (areaFilterEnabled
            && areaFilter
              !== (SS.areaFilter?.allValue ?? "all")
            ? (SS.areaFilter?.empty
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
          RPCS.myPeopleSavedTourSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextFilter =
        result?.areaFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      areaFilterEnabled = nextFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !areaFilterEnabled) {
        areaFilter =
          SS.areaFilter?.allValue ?? "all";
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
        ?.peopleSavedTourSearchesLive
        || "people-saved-tour-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.peopleSavedTourSearches,
          TABLES.peopleTourGuides]) {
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
