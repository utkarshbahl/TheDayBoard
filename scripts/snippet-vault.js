// Coding snippet vault (v629 BIG, pinned v630
// SMALL): your own code
// snippets -- title, language from the central code
// review language list, topic from the central DSA
// topic list, plain code text and an optional
// validated link. Search plus language and topic
// filters; edit or delete your own. Own-only, no
// public counts, no ratings. Copy and limits central
// in CODING.snippetVault. Signed-out hides the panel
// (no sign-in prompt); text renders with textContent.
import { RPCS, TABLES, CHANNELS, CODING } from "./config.js";
import { supabase } from "./supabase.js";

const SV = CODING.snippetVault ?? {};
const LANGUAGES = CODING.codeReview?.languages ?? [];
const TOPICS = CODING.topics?.list ?? [];
const panel = document.querySelector("#codingSnippetVault");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): link
  // check, languages/topics present, search/filter
  // matching and display order (newest first).
  function snippetLinkValid(value) {
    const link = String(value ?? "").trim();
    return !link || /^https?:\/\/[^\s]+$/i.test(link);
  }
  function snippetLanguagesPresent(items) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.language ?? "").trim())
      .filter(Boolean));
    return LANGUAGES.filter(([id]) => present.has(id));
  }
  function snippetTopicsPresent(items) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.topic ?? "").trim())
      .filter(Boolean));
    return TOPICS.filter((topic) => present.has(topic));
  }
  function snippetMatches(item, query, language, topic) {
    if (language && language !== "all"
        && item?.language !== language) return false;
    if (topic && topic !== "all"
        && String(item?.topic ?? "").trim() !== topic) {
      return false;
    }
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const languageLabel = LANGUAGES
      .find(([id]) => id === item?.language)?.[1] ?? "";
    return [item?.title, item?.language, languageLabel,
      item?.topic]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function snippetSortItems(items, pinnedFirst) {
    return [...(items ?? [])].sort((a, b) =>
      (pinnedFirst
        ? Number(Boolean(b.pinned))
          - Number(Boolean(a.pinned)) : 0)
      || String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.title ?? "")
        .localeCompare(String(b.title ?? "")));
  }
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";

  panel.innerHTML = `
    <p class="coding-problem-title" data-sv-title></p>
    <p class="coding-problem-intro" data-sv-hint></p>
    <form class="coding-problem-form" data-sv-form>
      <label><span data-sv-title-label></span><input name="title" required data-sv-item-title></label>
      <label><span data-sv-language-label></span><select name="language" data-sv-language></select></label>
      <label><span data-sv-topic-label></span><select name="topic" data-sv-topic></select></label>
      <label><span data-sv-code-label></span><textarea name="code" required data-sv-code></textarea></label>
      <label><span data-sv-link-label></span><input name="link" inputmode="url" data-sv-link></label>
      <button type="submit" data-sv-add></button>
      <button type="button" data-sv-cancel hidden></button>
    </form>
    <p class="coding-problem-status" data-sv-message role="status"></p>
    <form class="coding-problem-form coding-problem-search" data-sv-search-form>
      <label><span data-sv-search-label></span><input type="search" data-sv-search autocomplete="off"></label>
    </form>
    <div class="coding-review-tabs" data-sv-language-filter role="group"></div>
    <div class="coding-review-tabs" data-sv-topic-filter role="group"></div>
    <div data-sv-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-sv-title]").textContent = SV.title ?? "";
  q("[data-sv-hint]").textContent = SV.hint ?? "";
  const form = q("[data-sv-form]");
  const selects = {};
  for (const [name, list] of [
      ["language", LANGUAGES],
      ["topic", TOPICS.map((value) => [value, value])]]) {
    const select = q(`[data-sv-${name}]`);
    selects[name] = select;
    for (const [id, label] of list ?? []) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      select.append(option);
    }
    q(`[data-sv-${name}-label]`).textContent =
      SV[`${name}Label`] ?? "";
  }
  q("[data-sv-title-label]").textContent = SV.titleLabel ?? "";
  const titleInput = q("[data-sv-item-title]");
  titleInput.placeholder = SV.titlePlaceholder ?? "";
  titleInput.maxLength = SV.titleMaxLength ?? 120;
  q("[data-sv-code-label]").textContent = SV.codeLabel ?? "";
  const codeInput = q("[data-sv-code]");
  codeInput.placeholder = SV.codePlaceholder ?? "";
  codeInput.maxLength = SV.codeMaxLength ?? 8000;
  q("[data-sv-link-label]").textContent = SV.linkLabel ?? "";
  const linkInput = q("[data-sv-link]");
  linkInput.placeholder = SV.linkPlaceholder ?? "";
  linkInput.maxLength = SV.linkMaxLength ?? 500;
  const addButton = q("[data-sv-add]");
  const cancelButton = q("[data-sv-cancel]");
  cancelButton.textContent = SV.cancelEditLabel ?? "";
  const message = q("[data-sv-message]");
  const searchInput = q("[data-sv-search]");
  q("[data-sv-search-label]").textContent = SV.searchLabel ?? "";
  searchInput.placeholder = SV.searchPlaceholder ?? "";
  searchInput.maxLength = SV.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", SV.searchLabel ?? "");
  q("[data-sv-search-form]").addEventListener("submit",
    (event) => event.preventDefault());
  const languageFilterRow = q("[data-sv-language-filter]");
  const topicFilterRow = q("[data-sv-topic-filter]");
  const list = q("[data-sv-list]");

  let items = [];
  let enabled = true;
  let pinnedEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let languageFilter = "all";
  let topicFilter = "all";
  let editingId = null;
  let signature = "";
  const busy = new Set();

  function note(parent, text) {
    const empty = document.createElement("p");
    empty.className = "coding-problem-intro";
    empty.textContent = text;
    parent.append(empty);
  }
  function actionButton(label, onClick, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label ?? "";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  function chipRow(row, label, values, active, onPick) {
    row.replaceChildren();
    if (!values.length) { row.hidden = true; return; }
    row.hidden = false;
    const text = document.createElement("span");
    text.textContent = label ?? "";
    row.append(text);
    for (const [value, chipLabel] of values) {
      const chip = actionButton(
        value === active ? `${chipLabel} ✓` : chipLabel,
        () => { if (value !== active) onPick(value); });
      chip.setAttribute("aria-pressed", String(value === active));
      row.append(chip);
    }
  }

  function render() {
    panel.hidden = false;
    form.hidden = !enabled;
    addButton.textContent = editingId
      ? (SV.saveLabel ?? "") : (SV.addLabel ?? "");
    cancelButton.hidden = !editingId;
    const presentLanguages = snippetLanguagesPresent(items);
    if (languageFilter !== "all"
        && !presentLanguages.some(
          ([id]) => id === languageFilter)) {
      languageFilter = "all";
    }
    chipRow(languageFilterRow, SV.languageFilterLabel,
      presentLanguages.length
        ? [["all", SV.allLabel ?? "All"], ...presentLanguages]
        : [],
      languageFilter,
      (value) => { languageFilter = value; render(); });
    const presentTopics = snippetTopicsPresent(items);
    if (topicFilter !== "all"
        && !presentTopics.includes(topicFilter)) {
      topicFilter = "all";
    }
    chipRow(topicFilterRow, SV.topicFilterLabel,
      presentTopics.length
        ? [["all", SV.allLabel ?? "All"],
          ...presentTopics.map((topic) => [topic, topic])]
        : [],
      topicFilter,
      (value) => { topicFilter = value; render(); });
    list.replaceChildren();
    if (!loaded) { note(list, SV.loading ?? ""); return; }
    if (failed && !items.length) {
      note(list, SV.unavailable ?? "");
      list.append(actionButton(SV.retryLabel ?? "Try again",
        () => void load(false, true)));
      return;
    }
    if (!enabled) note(list, SV.featureOff ?? "");
    const visible = snippetSortItems(items.filter((item) =>
      snippetMatches(item, searchQuery, languageFilter,
        topicFilter)), enabled && pinnedEnabled);
    if (!visible.length) {
      note(list, items.length
        ? (SV.emptySearch ?? "") : (SV.empty ?? ""));
      return;
    }
    if (editingId) note(list, SV.editingLine ?? "");
    for (const item of visible) {
      const card = document.createElement("div");
      card.className = "coding-review-card";
      const head = document.createElement("p");
      head.className = "coding-problem-intro";
      const title = document.createElement("strong");
      title.textContent = fill(SV.itemLine,
        { title: item.title ?? "" });
      head.append(title);
      const meta = document.createElement("span");
      meta.textContent = fill(SV.metaLine, {
        language: labelOf(LANGUAGES, item.language),
        topic: item.topic ?? "" });
      head.append(meta);
      if (enabled && pinnedEnabled && item.pinned) {
        const pinLabel = document.createElement("span");
        pinLabel.textContent = SV.pinned?.label ?? "";
        head.append(pinLabel);
      }
      card.append(head);
      const code = document.createElement("pre");
      code.className = "coding-problem-intro";
      code.textContent = item.code ?? "";
      card.append(code);
      if (item.link && snippetLinkValid(item.link)) {
        const linkRow = document.createElement("p");
        linkRow.className = "coding-problem-intro";
        const anchor = document.createElement("a");
        anchor.href = item.link;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.textContent = SV.openLinkLabel ?? "";
        linkRow.append(anchor);
        card.append(linkRow);
      }
      const actions = document.createElement("p");
      actions.className = "coding-review-actions";
      if (enabled && pinnedEnabled) {
        actions.append(actionButton(
          item.pinned ? SV.pinned?.unpinLabel
            : SV.pinned?.pinLabel, async () => {
            const key = `pin:${item.id}`;
            if (busy.has(key)) return;
            busy.add(key);
            render();
            const { data, error } = await supabase.rpc(
              RPCS.setCodingSnippetPinned, {
                p_item_id: item.id,
                p_pinned: !item.pinned });
            busy.delete(key);
            if (error || data?.ok === false) {
              message.textContent =
                SV.pinned?.pinFailed ?? "";
              render();
              return;
            }
            message.textContent = item.pinned
              ? (SV.pinned?.unpinnedMessage ?? "")
              : (SV.pinned?.pinnedMessage ?? "");
            await load(false, true);
          }, busy.has(`pin:${item.id}`)));
      }
      if (enabled) {
        actions.append(actionButton(SV.editLabel, () => {
          editingId = item.id;
          form.title.value = item.title ?? "";
          selects.language.value =
            item.language ?? selects.language.value;
          selects.topic.value = item.topic ?? selects.topic.value;
          form.code.value = item.code ?? "";
          form.link.value = item.link ?? "";
          render();
          form.title.focus();
        }));
      }
      actions.append(actionButton(SV.deleteLabel, async () => {
        if (busy.has(item.id)) return;
        busy.add(item.id);
        render();
        const { data, error } = await supabase.rpc(
          RPCS.deleteCodingSnippet, { p_item_id: item.id });
        busy.delete(item.id);
        if (error || data?.ok === false) {
          message.textContent = SV.deleteFailed ?? "";
          render();
          return;
        }
        if (editingId === item.id) {
          editingId = null;
          form.reset();
        }
        message.textContent = SV.deleted ?? "";
        await load(false, true);
      }, busy.has(item.id)));
      card.append(actions);
      list.append(card);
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
      const { data: result, error } = await supabase.rpc(
        RPCS.myCodingSnippets,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.items)
        ? result.items : [];
      const nextEnabled = result?.enabled !== false;
      const nextPinnedEnabled =
        result?.pinnedEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextPinnedEnabled, next]);
      enabled = nextEnabled;
      pinnedEnabled = nextPinnedEnabled;
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Snippet vault could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  cancelButton.addEventListener("click", () => {
    editingId = null;
    form.reset();
    render();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = form.title.value.trim();
    const code = form.code.value;
    const link = form.link.value.trim();
    if (!title || title.length > (SV.titleMaxLength ?? 120)
        || !code.trim()
        || code.length > (SV.codeMaxLength ?? 8000)
        || link.length > (SV.linkMaxLength ?? 500)
        || !snippetLinkValid(link)
        || !LANGUAGES.some(
          ([id]) => id === selects.language.value)
        || !TOPICS.includes(selects.topic.value)) {
      message.textContent = SV.addFailed ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = SV.savingLabel ?? "";
    const wasEditing = editingId;
    const { data, error } = await supabase.rpc(
      RPCS.saveCodingSnippet, {
        p_item_id: editingId,
        p_title: title,
        p_language: selects.language.value,
        p_topic: selects.topic.value,
        p_code: code,
        p_link: link,
      });
    addButton.disabled = false;
    if (error || data?.ok === false) {
      message.textContent = SV.addFailed ?? "";
      render();
      return;
    }
    editingId = null;
    form.reset();
    message.textContent = wasEditing
      ? (SV.saved ?? "") : (SV.added ?? "");
    await load(false, true);
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.codingSnippetVaultLive
        || "coding-snippet-vault-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingSnippets },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SV.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
