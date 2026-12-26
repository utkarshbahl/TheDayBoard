// People saved language searches (v689 BIG):
// your own saved searches only -- a keyword
// plus an optional central language and/or
// level and a scope (speaks, wants to
// practise, or either), all from the central
// language exchange lists, no duplicates. On
// open, each saved search shows a plain line
// naming visible exchange profiles only
// (@username with speaks and wants and their
// levels, as the exchange shows them),
// worked out on the server reusing exchange
// visibility exactly: active opt-in listings,
// blocked both ways and self excluded; notes
// and contact are never in the payload and
// nothing about a match is stored, no alerts.
// Keyword matches @username or language. Edit
// or delete your own, and search your own
// saved searches, with a plain All plus each
// central language in your saved searches
// as a language filter (v690 SMALL).
// Nobody else sees them; no
// counts are shown. Copy, scopes and limits
// central in PEOPLE.languageExchange
// .savedSearches. Signed-out hides the panel;
// text renders with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const LX = PEOPLE.languageExchange ?? {};
const SS = LX.savedSearches ?? {};
const LANGUAGES = LX.languages ?? [];
const LEVELS = LX.levels ?? [];
const SCOPES = SS.scopeOptions ?? [];
const panel = document.querySelector(
  "#peopleSavedLanguageSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const scopeLabel = (id) => SCOPES.find(
    (option) => option.id === id)?.label ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload,
  // reusing the exchange's own speaks/wants
  // and entry lines.
  function languageSavedOwnMatches(saved, query,
      anyLanguage, anyLevel, labelForScope) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.language || anyLanguage,
      saved?.level || anyLevel,
      saved?.scope,
      labelForScope ? labelForScope(saved?.scope) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function languageSavedLanguageMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.language ?? "") === key;
  }
  function languageSavedLanguageOptions(items,
      allValue, allLabel, languages) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.language ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(languages ?? [])
        .filter((language) =>
          language !== (allValue ?? "all")
          && present.has(language))
        .map((language) => [language, language])];
  }
  function languageSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function languageSavedMatchLine(matches, nameLine,
      speaksLine, wantsLine, entryLine, entriesJoiner,
      partJoin, matchJoin) {
    const entries = (list) => (list ?? [])
      .map((entry) => fill(entryLine, {
        language: entry?.language ?? "",
        level: entry?.level ?? "",
      })).join(entriesJoiner ?? ", ");
    return (matches ?? []).map((match) => {
      const parts = [fill(nameLine, {
        username: match?.username ?? "" })];
      if ((match?.speak ?? []).length) {
        parts.push(fill(speaksLine, {
          languages: entries(match.speak) }));
      }
      if ((match?.want ?? []).length) {
        parts.push(fill(wantsLine, {
          languages: entries(match.want) }));
      }
      return parts.join(partJoin ?? " · ");
    }).join(matchJoin ?? "; ");
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let languageFilter =
    SS.languageFilter?.allValue ?? "all";
  let languageFilterEnabled = true;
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
  // Sit right after language exchange when it
  // is on the page; the static spot is the
  // fallback while it loads or while it is off.
  function placeNearExchange() {
    const exchange = document.getElementById(
      "peopleLanguageExchange");
    if (exchange
        && panel.previousElementSibling !== exchange) {
      exchange.after(panel);
    }
  }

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
    return { keyword: "", language: "", level: "",
      scope: SCOPES[0]?.id ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.language
          && !LANGUAGES.includes(draft.language))
        || (draft.level && !LEVELS.includes(draft.level))
        || !SCOPES.some((option) =>
          option.id === draft.scope)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePeopleLanguageSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_language: draft.language,
        p_level: draft.level,
        p_scope: draft.scope,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function choice(values, anyLabel, current, label,
      onChange) {
    const select = document.createElement("select");
    select.className = "people-recent-search";
    select.setAttribute("aria-label", label ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.append(option);
    }
    select.value = values.includes(current) ? current : "";
    select.addEventListener("change", () => {
      onChange(select.value);
    });
    return select;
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
    const scope = document.createElement("select");
    scope.className = "people-recent-search";
    scope.setAttribute("aria-label", SS.scopeLabel ?? "");
    for (const option of SCOPES) {
      const el = document.createElement("option");
      el.value = option.id;
      el.textContent = option.label ?? option.id;
      el.selected = draft.scope === option.id;
      scope.append(el);
    }
    scope.addEventListener("change", () => {
      draft.scope = scope.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.languageLabel, choice(LANGUAGES,
        SS.anyLanguageLabel, draft.language,
        SS.languageLabel,
        (value) => { draft.language = value; })),
      field(SS.levelLabel, choice(LEVELS,
        SS.anyLevelLabel, draft.level, SS.levelLabel,
        (value) => { draft.level = value; })),
      field(SS.scopeLabel, scope));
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
      language: item.language || SS.anyLanguageLabel,
      level: item.level || SS.anyLevelLabel,
      scope: scopeLabel(item.scope) })));
    if (enabled && parentEnabled) {
      const names = languageSavedMatchLine(item.matches,
        SS.matchName, LX.speaksLine, LX.wantsLine,
        LX.entryLine, LX.entriesJoiner, SS.matchPartJoin,
        SS.matchJoin);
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
          language: item.language ?? "",
          level: item.level ?? "",
          scope: item.scope ?? SCOPES[0]?.id ?? "all",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePeopleLanguageSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    placeNearExchange();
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
    if (!enabled || !parentEnabled
        || !languageFilterEnabled) {
      languageFilter =
        SS.languageFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.exchangeOff));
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
      const LF = SS.languageFilter ?? {};
      if (languageFilterEnabled) {
        const options =
          languageSavedLanguageOptions(items,
            LF.allValue, LF.allLabel, LANGUAGES);
        if (!options.some(([value]) =>
            value === languageFilter)) {
          languageFilter = LF.allValue ?? "all";
        }
        const row = note("");
        for (const [value, label] of options) {
          const chip = btn(label, () => {
            if (languageFilter === value) return;
            languageFilter = value;
            void supabase.rpc(RPCS
              .recordPeopleLanguageSavedSearchLanguageFilter)
              .catch(() => {});
            render();
          });
          if (languageFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(field(LF.label, row));
      }
    }
    const visible = languageSavedSortItems(items.filter(
      (item) => languageSavedOwnMatches(item,
        enabled && parentEnabled ? searchQuery : "",
        SS.anyLanguageLabel, SS.anyLevelLabel,
        scopeLabel)
        && languageSavedLanguageMatches(item,
          enabled && parentEnabled
            && languageFilterEnabled
            ? languageFilter
            : (SS.languageFilter?.allValue ?? "all"),
          SS.languageFilter?.allValue ?? "all")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (languageFilterEnabled
            && languageFilter
              !== (SS.languageFilter?.allValue ?? "all")
            ? (SS.languageFilter?.empty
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
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } =
        await supabase.rpc(RPCS.myPeopleLanguageSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextFilter =
        result?.languageFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      languageFilterEnabled = nextFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !languageFilterEnabled) {
        languageFilter =
          SS.languageFilter?.allValue ?? "all";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      } else {
        placeNearExchange();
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
      const base = CHANNELS?.peopleLanguageSavedSearchesLive
        || "people-language-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.peopleLanguageSavedSearches,
          TABLES.peopleLanguageExchangeListings]) {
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
