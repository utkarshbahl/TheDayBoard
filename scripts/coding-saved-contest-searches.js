// Coding saved contest searches (v652 BIG,
// platform filter v653 SMALL):
// your own saved searches only -- a keyword
// plus a central contest platform (or all
// platforms). On open, each saved search shows
// a plain line naming the upcoming contests
// that match it, from the public tracker lists
// plus contests you added yourself; nothing
// about a match is stored and no alerts are
// sent. Edit or delete your own, and search
// your own saved searches. Nobody else sees
// them; no counts are shown. Copy and limits
// central in CODING.contests.savedSearches,
// platforms in CODING.contests.platforms.
// Signed-out hides the panel; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, CODING,
  EXTERNAL_URLS } from "./config.js";
import { supabase } from "./supabase.js";

const CT = CODING.contests ?? {};
const SS = CT.savedSearches ?? {};
const PLATFORMS = CT.platforms ?? [];
const panel = document.querySelector(
  "#codingSavedContestSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // contest matching against a saved search
  // (platform, keyword), match names, own-search
  // matching and sort.
  function contestSavedMatchesContest(saved, contest) {
    if (saved?.platform && saved.platform !== "all"
        && contest?.platform !== saved.platform) {
      return false;
    }
    const key = String(saved?.keyword ?? "").trim()
      .toLowerCase();
    if (!key) return false;
    return [contest?.title, contest?.platform]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function contestSavedMatchNames(saved, contests,
      matchName, ownMark) {
    const seen = new Set();
    const names = [];
    const sorted = [...(contests ?? [])].sort((a, b) =>
      (a.startsAtMs ?? 0) - (b.startsAtMs ?? 0));
    for (const contest of sorted) {
      if (!contestSavedMatchesContest(saved, contest)) {
        continue;
      }
      const name = fill(matchName, {
        platform: contest.platform ?? "",
        title: contest.title ?? "",
      }) + (contest.own && ownMark
        ? ` \u00b7 ${ownMark}` : "");
      const dedupe = name.toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      names.push(name);
    }
    return names;
  }
  function contestSavedOwnMatches(saved, query, allLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const platformLabel = saved?.platform === "all"
      ? (allLabel ?? "") : (saved?.platform ?? "");
    return [saved?.keyword, platformLabel]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function contestSavedPlatformMatches(saved, filter) {
    return !filter || filter === "all"
      || (filter === "all-platforms"
        ? saved?.platform === "all"
        : saved?.platform === filter);
  }
  function contestSavedPlatformOptions(items, platforms,
      allLabel, allPlatformsLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.platform));
    return [["all", allLabel ?? ""],
      ...(present.has("all")
        ? [["all-platforms", allPlatformsLabel ?? ""]]
        : []),
      ...(platforms ?? []).filter((platform) =>
        present.has(platform))
        .map((platform) => [platform, platform])];
  }
  function contestSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }

  let items = [];
  let ownContests = [];
  let publicContests = [];
  let publicLoaded = false;
  let publicFailed = false;
  let enabled = true;
  let contestsEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let platformFilter = "all";
  let platformFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "coding-problem-intro";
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
    row.className = "coding-problem-form";
    return row;
  };
  const platformLabel = (platform) => platform === "all"
    ? (SS.allPlatformsLabel ?? "") : (platform ?? "");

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
    return { keyword: "", platform: "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.platform !== "all"
          && !PLATFORMS.includes(draft.platform))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingContestSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_platform: draft.platform,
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
    const platform = document.createElement("select");
    platform.setAttribute("aria-label",
      SS.platformLabel ?? "");
    for (const value of ["all", ...PLATFORMS]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = platformLabel(value);
      option.selected = draft.platform === value;
      platform.append(option);
    }
    platform.addEventListener("change", () => {
      draft.platform = platform.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.platformLabel, platform),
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
    wrap.className = "coding-review-card";
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      platform: platformLabel(item.platform) })));
    if (enabled && contestsEnabled) {
      const names = contestSavedMatchNames(item,
        [...publicContests, ...ownContests],
        SS.matchName, SS.ownMark);
      wrap.append(note(names.length
        ? fill(SS.matchLine, {
            names: names.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          platform: item.platform ?? "all",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteCodingContestSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("p");
    title.className = "coding-problem-title";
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
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      platformFilter = "all";
    } else {
      if (!contestsEnabled) {
        panel.append(note(SS.contestsOff));
      } else if (publicFailed) {
        panel.append(note(SS.matchesUnavailable));
      }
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
      const PF = SS.platformFilter ?? {};
      if (platformFilterEnabled) {
        const options = contestSavedPlatformOptions(
          items, PLATFORMS, PF.allLabel,
          SS.allPlatformsLabel);
        if (!options.some(([value]) =>
            value === platformFilter)) {
          platformFilter = "all";
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = PF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value === platformFilter
            ? `${label} \u2713` : label, () => {
            if (platformFilter === value) return;
            platformFilter = value;
            render();
            if (RPCS
                .recordCodingContestSavedSearchPlatformFilter) {
              void supabase.rpc(RPCS
                .recordCodingContestSavedSearchPlatformFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === platformFilter));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        platformFilter = "all";
      }
    }
    const visible = contestSavedSortItems(items.filter(
      (item) => contestSavedPlatformMatches(item,
          enabled && platformFilterEnabled
            ? platformFilter : "all")
        && contestSavedOwnMatches(item,
          enabled ? searchQuery : "",
          SS.allPlatformsLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && platformFilterEnabled
            && platformFilter !== "all"
            ? (SS.platformFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) panel.append(renderItem(item));
  }

  async function loadPublicContests() {
    const fetchJSON = async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(url);
      return response.json();
    };
    const jobs = [
      fetchJSON(
        `${EXTERNAL_URLS.codeforcesApi}contest.list?gym=false`)
        .then((json) => (json?.result ?? [])
          .filter((c) => c.phase === "BEFORE"
            && c.startTimeSeconds)
          .map((c) => ({ platform: "Codeforces",
            title: c.name, own: false,
            startsAtMs: c.startTimeSeconds * 1000 }))),
      fetchJSON(`${EXTERNAL_URLS.leetcodeStatsApi}?contests=1`)
        .then((json) => (json?.contests ?? []).map((c) => ({
          platform: "LeetCode", title: c.title, own: false,
          startsAtMs: c.startTime * 1000 }))),
    ];
    const settled = await Promise.allSettled(jobs);
    publicContests = settled.flatMap((r) =>
      r.status === "fulfilled" ? r.value : []);
    publicFailed = settled.some(
      (r) => r.status === "rejected");
    publicLoaded = true;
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
        await supabase.rpc(
          RPCS.myCodingContestSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextOwn = (Array.isArray(result?.ownContests)
        ? result.ownContests : []).map((c) => ({
          platform: c.platform, title: c.title, own: true,
          startsAtMs: new Date(c.startsAt).getTime(),
        }));
      const nextEnabled = result?.enabled !== false;
      const nextContestsEnabled =
        result?.contestsEnabled !== false;
      const nextPlatformFilterEnabled =
        result?.platformFilterEnabled !== false;
      enabled = nextEnabled;
      contestsEnabled = nextContestsEnabled;
      if (!enabled) searchQuery = "";
      if (enabled && contestsEnabled && !publicLoaded) {
        await loadPublicContests();
      }
      if (!contestsEnabled) publicLoaded = false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextContestsEnabled,
          nextPlatformFilterEnabled, next, nextOwn,
          publicContests, publicFailed]);
      platformFilterEnabled = nextPlatformFilterEnabled;
      if (!nextEnabled || !nextPlatformFilterEnabled) {
        platformFilter = "all";
      }
      items = next;
      ownContests = nextOwn;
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
      const base = CHANNELS?.codingContestSavedSearchesLive
        || "coding-contest-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.codingContestSavedSearches,
          TABLES.codingContests]) {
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
