// Coding saved pair searches (v691 BIG):
// your own saved searches only -- a keyword
// plus an optional topic in your own
// words (as pair sessions use) and/or an
// optional status from the central pair
// status labels, no duplicate lists. On
// open, each saved search shows a plain
// line naming your own pair sessions
// only (the other person as @username,
// topic, the date and time and status
// exactly as the pair UI shows them),
// worked out on the server for sessions
// you take part in only; private
// takeaways, shared notes and checklists
// are never in the payload and nothing
// about a match is stored, no alerts.
// Keyword matches @username, topic or
// status. Edit or delete your own, and
// search your own saved searches, with
// a plain All plus each central status
// in your saved searches as a status
// filter (v692 SMALL). Nobody else
// sees them; no counts are
// shown. Copy, statuses and limits
// central in CODING.pairSessions
// .savedSearches. Signed-out hides the
// panel; text renders with textContent
// only.
import { RPCS, TABLES, CHANNELS, CODING }
  from "./config.js";
import { supabase } from "./supabase.js";

const PS = CODING.pairSessions ?? {};
const SS = PS.savedSearches ?? {};
const STATUSES = Object.entries(PS.statusLabels ?? {});
const panel = document.querySelector(
  "#codingPairSavedSearches");
const pairPanel = document.querySelector(
  "#codingPairSessions");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const statusLabel = (id) =>
    PS.statusLabels?.[id] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match line from the server match payload,
  // reusing the pair UI's own date/time
  // and status wording.
  function pairSavedOwnMatches(saved, query,
      anyTopic, anyStatus, labelForStatus) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.topic || anyTopic,
      saved?.status || anyStatus,
      labelForStatus ? labelForStatus(saved?.status) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function pairSavedStatusMatches(saved,
      filter, allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.status ?? "") === key;
  }
  function pairSavedStatusOptions(items,
      allValue, allLabel, statuses) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.status ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(statuses ?? [])
        .filter(([id]) =>
          id !== (allValue ?? "all")
          && present.has(id))];
  }
  function pairSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function pairSavedMatchLine(matches, entryLine,
      labelForStatus, lineForWhen, formatWhen,
      durationFor, matchJoin) {
    return (matches ?? []).map((match) => {
      const whenText = formatWhen
        ? formatWhen(match?.at) : "";
      const when = lineForWhen && whenText
        ? fill(lineForWhen(match?.atKind), {
            when: whenText,
            duration: durationFor
              ? durationFor(match?.durationMinutes)
              : "",
          }) : whenText;
      return fill(entryLine, {
        username: match?.username ?? "",
        topic: match?.topic ?? "",
        when,
        status: labelForStatus
          ? labelForStatus(match?.status)
          : match?.status ?? "",
      });
    }).join(matchJoin ?? "; ");
  }
  const when = (value) => {
    const date = new Date(value ?? "");
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined,
        { dateStyle: "medium", timeStyle: "short" }) : "";
  };
  const whenLine = (kind) => kind === "rescheduled"
    ? PS.rescheduledLine
    : kind === "agreed" ? PS.whenLine
      : PS.preferredLine;
  const durationLabel = (minutes) =>
    (PS.durations ?? []).find(
      ([value]) => Number(value)
        === Number(minutes))?.[1] ?? "";

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter =
    SS.statusFilter?.allValue ?? "all";
  let statusFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  let signedIn = false;
  const busy = new Set();

  const syncVisibility = () => {
    panel.hidden = !signedIn
      || Boolean(pairPanel?.hidden);
  };
  if (pairPanel && typeof MutationObserver
      !== "undefined") {
    new MutationObserver(syncVisibility).observe(
      pairPanel,
      { attributes: true, attributeFilter: ["hidden"] });
  }

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "coding-problem-intro";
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
    return { keyword: "", topic: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    const topic = draft.topic.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || topic.length > (SS.topicMaxLength ?? 80)
        || (draft.status
          && !STATUSES.some(([id]) => id === draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingPairSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_topic: topic,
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
    const topic = document.createElement("input");
    topic.type = "text";
    topic.autocomplete = "off";
    topic.value = draft.topic;
    topic.placeholder = SS.topicPlaceholder ?? "";
    topic.maxLength = SS.topicMaxLength ?? 80;
    topic.setAttribute("aria-label", SS.topicLabel ?? "");
    topic.addEventListener("input", () => {
      draft.topic = topic.value;
    });
    const status = document.createElement("select");
    status.setAttribute("aria-label", SS.statusLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyStatusLabel ?? "";
    status.append(any);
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
      field(SS.topicLabel, topic),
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
    const head = note("");
    const title = document.createElement("strong");
    title.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    head.append(title);
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      topic: item.topic || SS.anyTopicLabel,
      status: item.status
        ? statusLabel(item.status)
        : SS.anyStatusLabel })));
    if (enabled && parentEnabled) {
      const names = pairSavedMatchLine(item.matches,
        SS.matchEntry, statusLabel, whenLine, when,
        durationLabel, SS.matchJoin);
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
          topic: item.topic ?? "",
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
        RPCS.deleteCodingPairSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    syncVisibility();
    panel.replaceChildren();
    const head = note("");
    const title = document.createElement("strong");
    title.textContent = SS.title ?? "";
    head.append(title);
    panel.append(head, note(SS.hint));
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
        || !statusFilterEnabled) {
      statusFilter =
        SS.statusFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.pairOff));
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
      const SF = SS.statusFilter ?? {};
      if (statusFilterEnabled) {
        const options =
          pairSavedStatusOptions(items,
            SF.allValue, SF.allLabel, STATUSES);
        if (!options.some(([value]) =>
            value === statusFilter)) {
          statusFilter = SF.allValue ?? "all";
        }
        const row = formRow();
        for (const [value, label] of options) {
          const chip = btn(label, () => {
            if (statusFilter === value) return;
            statusFilter = value;
            void supabase.rpc(RPCS
              .recordCodingPairSavedSearchStatusFilter)
              .catch(() => {});
            render();
          });
          if (statusFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip,
            document.createTextNode(" "));
        }
        panel.append(field(SF.label, row));
      }
    }
    const visible = pairSavedSortItems(items.filter(
      (item) => pairSavedOwnMatches(item,
        enabled && parentEnabled ? searchQuery : "",
        SS.anyTopicLabel, SS.anyStatusLabel,
        statusLabel)
        && pairSavedStatusMatches(item,
          enabled && parentEnabled
            && statusFilterEnabled
            ? statusFilter
            : (SS.statusFilter?.allValue ?? "all"),
          SS.statusFilter?.allValue ?? "all")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (statusFilterEnabled
            && statusFilter
              !== (SS.statusFilter?.allValue ?? "all")
            ? (SS.statusFilter?.empty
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
        await supabase.rpc(RPCS.myCodingPairSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextFilter =
        result?.statusFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      statusFilterEnabled = nextFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !statusFilterEnabled) {
        statusFilter =
          SS.statusFilter?.allValue ?? "all";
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
      const base = CHANNELS?.codingPairSavedSearchesLive
        || "coding-pair-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.codingPairSavedSearches,
          TABLES.codingPairSessions]) {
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
