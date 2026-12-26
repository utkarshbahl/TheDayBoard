// Coding saved contest-team searches
// (v699 BIG): your own saved searches only
// -- a keyword plus an optional platform
// from the central contest-team platforms
// list (the same list, no duplicates). On
// open, each saved search shows a plain
// line naming contest teams you belong to
// only (contest, platform and start date
// and time exactly as the contest teams
// panel shows them), worked out on the
// server for accepted members only; team
// board notes, links and the member list
// are never in the payload and nothing
// about a match is stored, no alerts.
// Keyword matches contest or platform.
// Edit or delete your own, and search
// your own saved searches, with a plain
// All plus each central platform in your
// saved searches as a platform filter
// (v700 SMALL). Nobody else
// sees them; no counts are shown. Copy
// and limits central in CODING
// .contestTeams.savedSearches, platforms
// in CODING.contestTeams. The panel sits
// near contest team formation; signed-out
// hides it; text renders with textContent
// only.
import { RPCS, TABLES, CHANNELS, CODING }
  from "./config.js";
import { supabase } from "./supabase.js";

const CT = CODING.contestTeams ?? {};
const SS = CT.savedSearches ?? {};
const PLATFORMS = CT.platforms ?? [];
const panel = document.querySelector(
  "#codingSavedContestTeamSearches");
const boardPanel = document.querySelector(
  "#codingContestTeams");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const platformLabel = (id) =>
    PLATFORMS.find(([value]) => value === id)?.[1]
    ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload,
  // reusing the panel's own platform and
  // date/time wording.
  function contestTeamSavedOwnMatches(saved, query,
      anyPlatform, labelForPlatform) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.platform || anyPlatform,
      labelForPlatform
        ? labelForPlatform(saved?.platform) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function contestTeamSavedPlatformMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.platform ?? "") === key;
  }
  function contestTeamSavedPlatformOptions(items,
      allValue, allLabel, platforms) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.platform ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(platforms ?? [])
        .filter(([id]) =>
          id !== (allValue ?? "all")
          && present.has(id))];
  }
  function contestTeamSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function contestTeamSavedMatchLine(matches,
      entryLine, labelForPlatform, formatDate,
      matchJoin) {
    return (matches ?? []).map((match) =>
      fill(entryLine, {
        contest: match?.contest ?? "",
        platform: labelForPlatform
          ? labelForPlatform(match?.platform)
          : match?.platform ?? "",
        date: formatDate ? formatDate(match?.startsAt) : "",
      })).join(matchJoin ?? "; ");
  }
  const when = (value) => {
    const date = new Date(value ?? "");
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined,
        { dateStyle: "medium", timeStyle: "short" }) : "";
  };

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let platformFilter =
    SS.platformFilter?.allValue ?? "all";
  let platformFilterEnabled = true;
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

  const note = (text, cls = "coding-problem-intro") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "";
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
    return { keyword: "", platform: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.platform
          && !PLATFORMS.some(([id]) => id === draft.platform))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingContestTeamSavedSearch, {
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
    platform.setAttribute("aria-label", SS.platformLabel ?? "");
    const anyPlatform = document.createElement("option");
    anyPlatform.value = "";
    anyPlatform.textContent = SS.anyPlatformLabel ?? "";
    platform.append(anyPlatform);
    for (const [id, label] of PLATFORMS) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      option.selected = draft.platform === id;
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
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" }),
      "coding-problem-title"));
    wrap.append(note(fill(SS.metaLine, {
      platform: item.platform
        ? platformLabel(item.platform)
        : SS.anyPlatformLabel })));
    if (enabled && parentEnabled) {
      const names = contestTeamSavedMatchLine(
        item.matches, SS.matchEntry, platformLabel,
        when, SS.matchJoin);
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
          platform: item.platform ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteCodingContestTeamSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    syncVisibility();
    panel.replaceChildren();
    panel.append(note(SS.title, "coding-problem-title"),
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
        || !platformFilterEnabled) {
      platformFilter =
        SS.platformFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.teamsOff));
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
      const PF = SS.platformFilter ?? {};
      if (platformFilterEnabled) {
        const options =
          contestTeamSavedPlatformOptions(items,
            PF.allValue, PF.allLabel, PLATFORMS);
        if (!options.some(([value]) =>
            value === platformFilter)) {
          platformFilter = PF.allValue ?? "all";
        }
        const row = formRow();
        for (const [value, label] of options) {
          const chip = btn(label, () => {
            if (platformFilter === value) return;
            platformFilter = value;
            void supabase.rpc(RPCS
              .recordCodingContestTeamSavedSearchPlatformFilter)
              .then(() => {}, () => {});
            render();
          });
          if (platformFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip,
            document.createTextNode(" "));
        }
        panel.append(field(PF.label, row));
      }
    }
    const visible =
      contestTeamSavedSortItems(items.filter(
        (item) => contestTeamSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyPlatformLabel, platformLabel)
        && contestTeamSavedPlatformMatches(item,
          enabled && parentEnabled
            && platformFilterEnabled
            ? platformFilter
            : (SS.platformFilter?.allValue ?? "all"),
          SS.platformFilter?.allValue ?? "all")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (platformFilterEnabled
            && platformFilter
              !== (SS.platformFilter?.allValue ?? "all")
            ? (SS.platformFilter?.empty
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
          RPCS.myCodingContestTeamSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextFilter =
        result?.platformFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      platformFilterEnabled = nextFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !platformFilterEnabled) {
        platformFilter =
          SS.platformFilter?.allValue ?? "all";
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
        ?.codingContestTeamSavedSearchesLive
        || "coding-contest-team-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.codingContestTeamSavedSearches,
          TABLES.codingContestTeams,
          TABLES.codingContestTeamMembers]) {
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
