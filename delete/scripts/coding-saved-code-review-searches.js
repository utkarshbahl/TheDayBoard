// Coding saved code-review searches
// (v695 BIG): your own saved searches only
// -- a keyword plus an optional language
// and/or status from the central code
// review lists (the same lists, no
// duplicates). On open, each saved search
// shows a plain line naming code reviews
// you take part in only (title, language,
// the other person as @username and
// status exactly as the review panel
// shows them), worked out on the server
// for participant reviews only; code,
// links, notes and comments are never in
// the payload and nothing about a match
// is stored, no alerts. Keyword matches
// title, language, @username or status.
// Edit or delete your own, and search
// your own saved searches, with a plain
// All plus each central language in your
// saved searches as a language filter
// (v696 SMALL). Nobody else
// sees them; no counts are shown. Copy
// and limits central in CODING.codeReview
// .savedSearches, languages and statuses
// in CODING.codeReview. The panel sits
// near peer code review; signed-out hides
// it; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, CODING }
  from "./config.js";
import { supabase } from "./supabase.js";

const CR = CODING.codeReview ?? {};
const SS = CR.savedSearches ?? {};
const LANGUAGES = CR.languages ?? [];
const STATUSES = CR.statuses ?? [];
const panel = document.querySelector(
  "#codingSavedCodeReviewSearches");
const boardPanel = document.querySelector(
  "#codingCodeReview");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusLabel = (id) =>
    STATUSES.find(([value]) => value === id)?.[1]
    ?? id ?? "";
  const languageLabel = (id) =>
    LANGUAGES.find(([value]) => value === id)?.[1]
    ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload,
  // reusing the board's own status and
  // status wording.
  function codeReviewSavedOwnMatches(saved, query,
      anyLanguage, anyStatus, labelForStatus,
      labelForLanguage) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.language || anyLanguage,
      labelForLanguage
        ? labelForLanguage(saved?.language) : "",
      saved?.status || anyStatus,
      labelForStatus ? labelForStatus(saved?.status) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function codeReviewSavedLanguageMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.language ?? "") === key;
  }
  function codeReviewSavedLanguageOptions(items,
      allValue, allLabel, languages) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.language ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(languages ?? [])
        .filter(([id]) =>
          id !== (allValue ?? "all")
          && present.has(id))];
  }
  function codeReviewSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function codeReviewSavedMatchLine(matches,
      entryLine, labelForStatus, labelForLanguage,
      matchJoin) {
    return (matches ?? []).map((match) =>
      fill(entryLine, {
        title: match?.title ?? "",
        language: labelForLanguage
          ? labelForLanguage(match?.language)
          : match?.language ?? "",
        username: match?.partnerUsername ?? "",
        status: labelForStatus
          ? labelForStatus(match?.status)
          : match?.status ?? "",
      })).join(matchJoin ?? "; ");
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
    return { keyword: "", language: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.language
          && !LANGUAGES.some(([id]) => id === draft.language))
        || (draft.status
          && !STATUSES.some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingSavedCodeReviewSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_language: draft.language,
        p_status: draft.status,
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
    const language = document.createElement("select");
    language.setAttribute("aria-label", SS.languageLabel ?? "");
    const anyLanguage = document.createElement("option");
    anyLanguage.value = "";
    anyLanguage.textContent = SS.anyLanguageLabel ?? "";
    language.append(anyLanguage);
    for (const [id, label] of LANGUAGES) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      option.selected = draft.language === id;
      language.append(option);
    }
    language.addEventListener("change", () => {
      draft.language = language.value;
    });
    const status = document.createElement("select");
    status.setAttribute("aria-label", SS.statusLabel ?? "");
    const anyStatus = document.createElement("option");
    anyStatus.value = "";
    anyStatus.textContent = SS.anyStatusLabel ?? "";
    status.append(anyStatus);
    for (const [id, label] of STATUSES) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      option.selected = draft.status === id;
      status.append(option);
    }
    status.addEventListener("change", () => {
      draft.status = status.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.languageLabel, language),
      field(SS.statusLabel, status),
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
      language: item.language
        ? languageLabel(item.language)
        : SS.anyLanguageLabel,
      status: item.status
        ? statusLabel(item.status)
        : SS.anyStatusLabel })));
    if (enabled && parentEnabled) {
      const names = codeReviewSavedMatchLine(
        item.matches, SS.matchEntry, statusLabel,
        languageLabel, SS.matchJoin);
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
          language: item.language ?? "",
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
        RPCS.deleteCodingSavedCodeReviewSearch,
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
        || !languageFilterEnabled) {
      languageFilter =
        SS.languageFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.reviewOff));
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
      const LF = SS.languageFilter ?? {};
      if (languageFilterEnabled) {
        const options =
          codeReviewSavedLanguageOptions(items,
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
              .recordCodingSavedCodeReviewSearchLanguageFilter)
              .catch(() => {});
            render();
          });
          if (languageFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip,
            document.createTextNode(" "));
        }
        panel.append(field(LF.label, row));
      }
    }
    const visible =
      codeReviewSavedSortItems(items.filter(
        (item) => codeReviewSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyLanguageLabel, SS.anyStatusLabel,
          statusLabel, languageLabel)
        && codeReviewSavedLanguageMatches(item,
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
      signedIn = Boolean(sessionData?.session?.user?.id);
      if (!signedIn) {
        syncVisibility();
        return;
      }
      const { data: result, error } =
        await supabase.rpc(
          RPCS.myCodingSavedCodeReviewSearches,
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
        ?.codingSavedCodeReviewSearchesLive
        || "coding-saved-code-review-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.codingSavedCodeReviewSearches,
          TABLES.codingCodeReviews]) {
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
