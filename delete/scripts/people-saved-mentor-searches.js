// People saved mentor searches (v651 BIG, area
// filter v652 SMALL): your
// own saved searches only -- a keyword plus a
// central mentor area (or all areas). On open,
// each saved search shows a plain line naming
// the matching mentors by @username who are
// active, not blocked either way and still have
// capacity; paused, blocked and full mentors
// never show, nothing about a match is stored
// and no alerts are sent. Edit or delete your
// own, and search your own saved searches.
// Nobody else sees them; no counts are shown.
// Copy and limits central in
// PEOPLE.mentors.savedSearches, areas central in
// PEOPLE.mentors.areas. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const MT = PEOPLE.mentors ?? {};
const SS = MT.savedSearches ?? {};
const AREAS = MT.areas ?? [];
const panel = document.querySelector(
  "#peopleSavedMentorSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // mentor matching against a saved search (area,
  // keyword, still accepting), own-search
  // matching, match names and sort.
  function mentorSavedMatchesMentor(saved, mentor) {
    if (mentor?.accepting === false) return false;
    if (saved?.area && saved.area !== "all"
        && !(mentor?.areas ?? []).includes(saved.area)) {
      return false;
    }
    const key = String(saved?.keyword ?? "").trim()
      .toLowerCase().replace(/^@/, "");
    if (!key) return false;
    return [mentor?.username, ...(mentor?.areas ?? []),
      mentor?.yearBranch, mentor?.availability,
      mentor?.note]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function mentorSavedMatchNames(saved, mentors) {
    return (mentors ?? [])
      .filter((mentor) =>
        mentorSavedMatchesMentor(saved, mentor))
      .map((mentor) => String(mentor?.username ?? ""))
      .filter(Boolean);
  }
  function mentorSavedOwnMatches(saved, query, allLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const areaLabel = saved?.area === "all"
      ? (allLabel ?? "") : (saved?.area ?? "");
    return [saved?.keyword, areaLabel]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function mentorSavedAreaMatches(saved, filter) {
    return !filter || filter === "all"
      || saved?.area === filter;
  }
  function mentorSavedAreaOptions(items, areas,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.area));
    return [["all", allLabel ?? ""],
      ...(areas ?? []).filter((area) =>
        present.has(area)).map((area) => [area, area])];
  }
  function mentorSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }

  let items = [];
  let mentors = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let areaFilter = "all";
  let areaFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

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
  const areaLabel = (area) => area === "all"
    ? (SS.allAreasLabel ?? "") : (area ?? "");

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
    return { keyword: "", area: "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.area !== "all"
          && !AREAS.includes(draft.area))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePeopleMentorSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_area: draft.area,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = document.createElement("div");
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.className = "people-recent-search";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const area = document.createElement("select");
    area.className = "people-recent-search";
    area.setAttribute("aria-label", SS.areaLabel ?? "");
    for (const value of ["all", ...AREAS]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = areaLabel(value);
      option.selected = draft.area === value;
      area.append(option);
    }
    area.addEventListener("change", () => {
      draft.area = area.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.areaLabel, area));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel : SS.addLabel,
      () => void saveSearch(), busy.has("save")));
    if (editingId) {
      actions.append(document.createTextNode(" "),
        btn(SS.cancelEditLabel, () => {
          editingId = null;
          draft = null;
          messageText = "";
          render();
        }));
    }
    form.append(actions);
    return form;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      area: areaLabel(item.area) })));
    if (enabled) {
      const names = mentorSavedMatchNames(item, mentors)
        .map((username) => fill(SS.matchName, { username }));
      wrap.append(note(names.length
        ? fill(SS.matchLine, {
            names: names.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          area: item.area ?? "all",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePeopleMentorSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "people-profile-title"),
      note(SS.hint));
    if (!loaded) {
      panel.append(note(SS.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(SS.unavailable));
      const row = note("");
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      areaFilter = "all";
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
      panel.append(field(SS.searchLabel, search));
      const AF = SS.areaFilter ?? {};
      if (areaFilterEnabled) {
        const options = mentorSavedAreaOptions(
          items, AREAS, AF.allLabel);
        if (!options.some(([value]) =>
            value === areaFilter)) {
          areaFilter = "all";
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = AF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value === areaFilter
            ? `${label} \u2713` : label, () => {
            if (areaFilter === value) return;
            areaFilter = value;
            render();
            if (RPCS
                .recordPeopleMentorSavedSearchAreaFilter) {
              void supabase.rpc(RPCS
                .recordPeopleMentorSavedSearchAreaFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === areaFilter));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        areaFilter = "all";
      }
    }
    const visible = mentorSavedSortItems(items.filter(
      (item) => mentorSavedAreaMatches(item,
          enabled && areaFilterEnabled
            ? areaFilter : "all")
        && mentorSavedOwnMatches(item,
          enabled ? searchQuery : "", SS.allAreasLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && areaFilterEnabled
            && areaFilter !== "all"
            ? (SS.areaFilter?.empty ?? SS.emptySearch)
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
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } =
        await supabase.rpc(RPCS.myPeopleMentorSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextMentors = Array.isArray(result?.mentors)
        ? result.mentors : [];
      const nextEnabled = result?.enabled !== false;
      const nextAreaFilterEnabled =
        result?.areaFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextAreaFilterEnabled, next,
          nextMentors]);
      enabled = nextEnabled;
      areaFilterEnabled = nextAreaFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !areaFilterEnabled) {
        areaFilter = "all";
      }
      items = next;
      mentors = nextMentors;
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
      const base = CHANNELS?.peopleMentorSavedSearchesLive
        || "people-mentor-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.peopleMentorSavedSearches,
          TABLES.peopleMentorListings,
          TABLES.peopleMentorRequests]) {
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
