// Coding saved snippet searches (v664 BIG,
// language filter v665 SMALL):
// your own saved searches only -- a keyword plus
// an optional language from the central code
// review language list and an optional topic
// from the central DSA topic list, the same
// lists the snippet vault uses. On open, each
// saved search shows a plain line naming your
// own snippets that match it (keyword in the
// title or topic, never code), worked out from
// your snippets; nothing about a match is
// stored and no alerts are sent. Edit or delete
// your own, and search your own saved searches.
// Nobody else sees them; no counts are shown.
// Copy and limits central in
// CODING.snippetVault.savedSearches, languages
// in CODING.codeReview.languages, topics in
// CODING.topics.list. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, CODING }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = CODING.snippetVault?.savedSearches ?? {};
const LANGUAGES = CODING.codeReview?.languages ?? [];
const TOPICS = CODING.topics?.list ?? [];
const panel = document.querySelector(
  "#codingSavedSnippetSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const languageLabel = (id) => LANGUAGES
    .find(([value]) => value === id)?.[1] ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own
  // snippets a saved search matches.
  function codingSnippetSavedMatches(saved, query,
      languages) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const label = (languages ?? [])
      .find(([id]) => id === saved?.language)?.[1] ?? "";
    return [saved?.keyword, saved?.language, label,
      saved?.topic]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function codingSnippetSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function codingSnippetSavedLanguageMatches(saved,
      language) {
    if (!language || language === "all") return true;
    return Boolean(saved?.language)
      && saved.language === language;
  }
  function codingSnippetSavedLanguageOptions(items,
      languages, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.language).filter(Boolean));
    return [["all", allLabel ?? ""],
      ...(languages ?? [])
        .filter(([id]) => present.has(id))];
  }
  function codingSnippetSavedSnippetMatches(saved,
      snippets, languages, nameLine) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    return (snippets ?? []).filter((row) =>
      (!saved?.language
        || row?.language === saved.language)
      && (!saved?.topic || row?.topic === saved.topic)
      && [row?.title, row?.topic]
        .some((value) => String(value ?? "")
          .toLowerCase().includes(key)))
      .map((row) => fill(nameLine, {
        title: row.title ?? "",
        language: (languages ?? [])
          .find(([id]) => id === row?.language)?.[1]
          ?? row.language ?? "",
        topic: row.topic ?? "" }));
  }

  let items = [];
  let snippets = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let languageFilter = "all";
  let languageFilterEnabled = true;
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
    return { keyword: "", language: "", topic: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.language && !LANGUAGES
          .some(([id]) => id === draft.language))
        || (draft.topic && !TOPICS.includes(draft.topic))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingSavedSnippetSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_language: draft.language,
        p_topic: draft.topic,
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
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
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
      pickField(SS.languageLabel, SS.anyLanguage,
        LANGUAGES, draft.language,
        (value) => { draft.language = value; }),
      pickField(SS.topicLabel, SS.anyTopic,
        TOPICS.map((topic) => [topic, topic]),
        draft.topic, (value) => { draft.topic = value; }),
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
      language: item.language
        ? languageLabel(item.language) : SS.anyLanguage,
      topic: item.topic || SS.anyTopic })));
    if (enabled && parentEnabled) {
      const matches = codingSnippetSavedSnippetMatches(
        item, snippets, LANGUAGES, SS.matchName);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          language: item.language ?? "",
          topic: item.topic ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteCodingSavedSnippetSearch,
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
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.vaultOff));
      searchQuery = "";
      languageFilter = "all";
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
      const LF = SS.languageFilter ?? {};
      if (languageFilterEnabled) {
        const options = codingSnippetSavedLanguageOptions(
          items, LANGUAGES, LF.allLabel);
        if (!options.some(([value]) =>
            value === languageFilter)) {
          languageFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = LF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value === languageFilter
            ? `${label} \u2713` : label, () => {
            if (languageFilter === value) return;
            languageFilter = value;
            render();
            if (RPCS
                .recordCodingSavedSnippetSearchLanguageFilter) {
              void supabase.rpc(RPCS
                .recordCodingSavedSnippetSearchLanguageFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === languageFilter));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        languageFilter = "all";
      }
    }
    const visible = codingSnippetSavedSortItems(
      items.filter((item) =>
        codingSnippetSavedLanguageMatches(item,
          enabled && parentEnabled
            && languageFilterEnabled
            ? languageFilter : "all")
        && codingSnippetSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          LANGUAGES)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && languageFilterEnabled
            && languageFilter !== "all"
            ? (SS.languageFilter?.empty ?? SS.emptySearch)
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
        RPCS.myCodingSavedSnippetSearches,
        { p_count_view: countView });
      if (error) throw error;
      snippets = Array.isArray(result?.snippets)
        ? result.snippets : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextLanguageFilter =
        result?.languageFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextLanguageFilter,
          next, snippets]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      languageFilterEnabled = nextLanguageFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !languageFilterEnabled) {
        languageFilter = "all";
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
        ?.codingSavedSnippetSearchesLive
        || "coding-saved-snippet-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.codingSavedSnippetSearches,
          TABLES.codingSnippets]) {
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
