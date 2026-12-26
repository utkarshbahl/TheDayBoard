// Coding saved revision searches (v676 BIG,
// topic filter v677 SMALL):
// your own saved searches only -- a keyword plus
// an optional topic from the central DSA topic
// list and an optional status and confidence
// from the revision queue's own central lists,
// the same lists the queue uses. On open, each
// saved search shows a plain line naming your
// own revision queue entries that match it
// (title, topic and due or done line as the
// queue shows them; keyword matches title or
// topic, never the link), worked out on the
// server from your own queue only; nothing
// about a match is stored and no alerts are
// sent. Edit or delete your own, and search
// your own saved searches. Nobody else sees
// them; no counts are shown. Copy and limits
// central in CODING.revisionQueue.savedSearches,
// topics in CODING.topics.list, statuses and
// confidences in CODING.revisionQueue. The panel
// sits right after the revision queue;
// signed-out hides it; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, CODING }
  from "./config.js";
import { supabase } from "./supabase.js";

const RQ = CODING.revisionQueue ?? {};
const SS = RQ.savedSearches ?? {};
const TOPICS = CODING.topics?.list ?? [];
const STATUSES = RQ.statuses ?? [];
const CONFIDENCES = RQ.confidences ?? [];
const panel = document.querySelector(
  "#codingSavedRevisionSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // using the queue's own due, overdue and done
  // lines so a match reads as the queue shows it.
  function revisionSavedMatches(saved, query,
      anyTopic, anyStatus, anyConfidence,
      statuses, confidences) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.topic,
      saved?.topic ? "" : (anyTopic ?? ""),
      saved?.status
        ? labelOf(statuses, saved.status)
        : (anyStatus ?? ""),
      saved?.confidence
        ? labelOf(confidences, saved.confidence)
        : (anyConfidence ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function revisionSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function revisionSavedTopicMatches(saved, topic) {
    if (!topic || topic === "all") return true;
    return Boolean(saved?.topic)
      && saved.topic === topic;
  }
  // Central topics present in your own saved
  // searches, in central topic order.
  function revisionSavedTopicFilterOptions(items,
      topics, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.topic ?? "").trim())
      .filter(Boolean));
    return [["all", allLabel ?? ""],
      ...(topics ?? []).filter((topic) =>
        present.has(topic))
        .map((topic) => [topic, topic])];
  }
  function revisionSavedMatchLines(matches, lines,
      statuses, today) {
    return (matches ?? []).map((entry) => {
      const dueDate = String(entry?.dueDate ?? "")
        .slice(0, 10);
      const when = entry?.status === "done"
        ? fill(lines.doneLine, {
            date: String(entry?.doneOn ?? "").slice(0, 10)
              || (lines.notSetLine ?? "") })
        : dueDate && dueDate < String(today ?? "")
          ? fill(lines.overdueLine, { date: dueDate })
          : fill(lines.dueLine, {
              date: dueDate || (lines.notSetLine ?? "") });
      return fill(lines.matchName, {
        title: entry?.title ?? "",
        topic: entry?.topic ?? "",
        status: labelOf(statuses, entry?.status),
        when });
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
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
    return { keyword: "", topic: "", status: "",
      confidence: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.topic && !TOPICS.includes(draft.topic))
        || (draft.status && !STATUSES
          .some(([id]) => id === draft.status))
        || (draft.confidence && !CONFIDENCES
          .some(([id]) => id === draft.confidence))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingSavedRevisionSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_topic: draft.topic,
        p_status: draft.status,
        p_confidence: draft.confidence,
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
      pickField(SS.topicLabel, SS.anyTopic,
        TOPICS.map((topic) => [topic, topic]),
        draft.topic, (value) => { draft.topic = value; }),
      pickField(SS.statusLabel, SS.anyStatus,
        STATUSES, draft.status,
        (value) => { draft.status = value; }),
      pickField(SS.confidenceLabel, SS.anyConfidence,
        CONFIDENCES, draft.confidence,
        (value) => { draft.confidence = value; }),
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
      status: item.status
        ? labelOf(STATUSES, item.status) : SS.anyStatus,
      confidence: item.confidence
        ? labelOf(CONFIDENCES, item.confidence)
        : SS.anyConfidence })));
    if (enabled && parentEnabled) {
      const matches = revisionSavedMatchLines(
        item.matches, {
          matchName: SS.matchName,
          dueLine: RQ.dueLine,
          overdueLine: RQ.overdueLine,
          doneLine: RQ.doneLine,
          notSetLine: RQ.notSetLine },
        STATUSES, new Date().toISOString().slice(0, 10));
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
          topic: item.topic ?? "",
          status: item.status ?? "",
          confidence: item.confidence ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteCodingSavedRevisionSearch,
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
    if (messageText) {
      const status = note(messageText);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.queueOff));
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
        const options = revisionSavedTopicFilterOptions(
          items, TOPICS, TF.allLabel);
        if (!options.some(([value]) =>
            value === topicFilter)) {
          topicFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = TF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value === topicFilter
            ? `${label} \u2713` : label, () => {
            if (topicFilter === value) return;
            topicFilter = value;
            render();
            if (RPCS
                .recordCodingSavedRevisionSearchTopicFilter) {
              void supabase.rpc(RPCS
                .recordCodingSavedRevisionSearchTopicFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === topicFilter));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        topicFilter = "all";
      }
    }
    const visible = revisionSavedSortItems(
      items.filter((item) =>
        revisionSavedTopicMatches(item,
          enabled && parentEnabled
            && topicFilterEnabled
            ? topicFilter : "all")
        && revisionSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anyTopic, SS.anyStatus, SS.anyConfidence,
          STATUSES, CONFIDENCES)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && topicFilterEnabled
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
      const userId = sessionData?.session?.user?.id;
      if (!userId) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } = await supabase.rpc(
        RPCS.myCodingSavedRevisionSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextTopicFilter =
        result?.topicFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextTopicFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      topicFilterEnabled = nextTopicFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !topicFilterEnabled) {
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
        ?.codingSavedRevisionSearchesLive
        || "coding-saved-revision-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.codingSavedRevisionSearches,
          TABLES.codingRevisionQueueItems]) {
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
