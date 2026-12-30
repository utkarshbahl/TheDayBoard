// Coding saved problem searches (v636 BIG,
// topic filter v637 SMALL): your
// own saved searches only -- a keyword plus an
// optional central DSA topic and an optional
// central platform. On open, each saved search
// shows a plain line naming your own logged
// problems that match it, worked out from your
// problem log; nothing about a match is stored
// and no alerts are sent. Edit or delete your
// own, and search your own saved searches.
// Nobody else sees them; no counts are shown.
// Copy and limits central in
// CODING.problemLog.savedSearches, topics in
// CODING.topics.list, platforms in
// CODING.problemLog.platforms. Signed-out hides
// the panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, CODING }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = CODING.problemLog?.savedSearches ?? {};
const TOPICS = CODING.topics?.list ?? [];
const PLATFORMS = CODING.problemLog?.platforms ?? [];
const panel = document.querySelector(
  "#codingSavedProblemSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own logged
  // problems a saved search matches.
  function codingSavedMatches(saved, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.topic,
      saved?.platform]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function codingSavedTopicMatches(saved, topic) {
    const key = String(topic ?? "").trim().toLowerCase();
    return !key || key === "all"
      || String(saved?.topic ?? "").trim()
        .toLowerCase() === key;
  }
  function codingSavedTopicOptions(items, allLabel) {
    const seen = new Map();
    for (const item of items ?? []) {
      const topic = String(item?.topic ?? "").trim();
      if (topic && TOPICS.includes(topic)
          && !seen.has(topic.toLowerCase())) {
        seen.set(topic.toLowerCase(), topic);
      }
    }
    return [["all", allLabel ?? ""],
      ...TOPICS.filter((topic) =>
        seen.has(topic.toLowerCase()))
        .map((topic) => [topic, topic])];
  }
  function codingSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function codingSavedProblemMatches(saved, entries,
      titleLine) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const topic = String(saved?.topic ?? "")
      .trim().toLowerCase();
    const platform = String(saved?.platform ?? "").trim();
    if (!key) return [];
    return (entries ?? []).filter((entry) => {
      const title = String(entry?.title ?? "")
        .toLowerCase();
      return title.includes(key)
        && (!topic || title.includes(topic))
        && (!platform || entry?.platform === platform);
    }).map((entry) => fill(titleLine, {
      title: entry.title ?? "",
      platform: entry.platform ?? "" }));
  }

  let items = [];
  let entries = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let topicFilter = "all";
  let topicFilterEnabled = true;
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
    return { keyword: "", topic: "", platform: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.topic && !TOPICS.includes(draft.topic))
        || (draft.platform
          && !PLATFORMS.includes(draft.platform))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingSavedProblemSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_topic: draft.topic,
        p_platform: draft.platform,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function pickField(labelText, anyLabel, options,
      value, onChange) {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    for (const optionValue of ["", ...options]) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionValue || anyLabel || "";
      select.append(option);
    }
    select.value = options.includes(value) ? value : "";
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
      pickField(SS.topicLabel, SS.anyTopic, TOPICS,
        draft.topic, (value) => { draft.topic = value; }),
      pickField(SS.platformLabel, SS.anyPlatform,
        PLATFORMS, draft.platform,
        (value) => { draft.platform = value; }),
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
      topic: item.topic || SS.anyTopic,
      platform: item.platform || SS.anyPlatform })));
    if (enabled) {
      const matches = codingSavedProblemMatches(
        item, entries, SS.matchTitle);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            titles: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          topic: item.topic ?? "",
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
        RPCS.deleteCodingSavedProblemSearch,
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
      topicFilter = "all";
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
      const TF = SS.topicFilter ?? {};
      if (topicFilterEnabled) {
        const options = codingSavedTopicOptions(
          items, TF.allLabel);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === topicFilter.toLowerCase())) {
          topicFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = TF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === topicFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (topicFilter.toLowerCase()
                === value.toLowerCase()) return;
            topicFilter = value;
            render();
            if (RPCS
                .recordCodingSavedProblemSearchTopicFilter) {
              void supabase.rpc(RPCS
                .recordCodingSavedProblemSearchTopicFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === topicFilter.toLowerCase()));
          row.append(chip);
        }
        panel.append(row);
      } else {
        topicFilter = "all";
      }
    }
    const visible = codingSavedSortItems(items.filter((item) =>
      codingSavedTopicMatches(item,
        enabled && topicFilterEnabled
          ? topicFilter : "all")
      && codingSavedMatches(item, enabled ? searchQuery : "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && topicFilterEnabled
            && topicFilter !== "all"
            ? (SS.topicFilter?.empty ?? SS.emptySearch)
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
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const [{ data: result, error },
        { data: logResult, error: logError }] =
        await Promise.all([
          supabase.rpc(
            RPCS.myCodingSavedProblemSearches,
            { p_count_view: countView }),
          supabase.rpc(RPCS.myCodingProblemLog),
        ]);
      if (error) throw error;
      entries = !logError
        && Array.isArray(logResult?.entries)
        ? logResult.entries : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextTopicFilterEnabled =
        result?.topicFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextTopicFilterEnabled,
          next, entries]);
      enabled = nextEnabled;
      topicFilterEnabled = nextTopicFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !topicFilterEnabled) {
        topicFilter = "all";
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
        ?.codingSavedProblemSearchesLive
        || "coding-saved-problem-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingSavedProblemSearches },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
