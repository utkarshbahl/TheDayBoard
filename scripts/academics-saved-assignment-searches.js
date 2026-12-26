// Academics saved assignment searches (v647
// BIG): your own saved searches only -- a
// keyword, an optional subject and a status
// scope from the central assignment filter
// options. On open, each saved search shows a
// plain line naming your own assignments that
// match it, worked out from your assignments;
// nothing about a match is stored and no alerts
// are sent. Edit or delete your own, and search
// your own saved searches. Nobody else sees
// them; no counts are shown. Copy and limits
// central in ACADEMICS.assignments.savedSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const AS = ACADEMICS.assignments ?? {};
const SS = AS.savedSearches ?? {};
const STATUS_OPTIONS = Array.isArray(AS.filter?.options)
  ? AS.filter.options : [];
const host = document.querySelector("#assignmentsView");
if (host) {
  const panel = document.createElement("div");
  host.append(panel);
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // status label, own-search matching, sort, and
  // the own assignments a saved search matches.
  function acadAssignStatusLabel(status, options) {
    return (options ?? []).find(
      (option) => option.id === status)?.label
      ?? status ?? "";
  }
  function acadAssignOwnMatches(saved, query, options) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.subject,
      acadAssignStatusLabel(saved?.statusScope, options)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function acadAssignSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function acadAssignStatusMatches(scope, status) {
    if (!scope || scope === "all") return true;
    if (scope === "open") return status !== "done";
    return status === scope;
  }
  function acadAssignStatusFilterMatches(saved, status) {
    const key = String(status ?? "").trim().toLowerCase();
    return !key || key === "all"
      || String(saved?.statusScope ?? "").trim()
        .toLowerCase() === key;
  }
  function acadAssignStatusFilterOptions(items, options,
      allLabel) {
    const present = new Set((items ?? []).map((item) =>
      String(item?.statusScope ?? "").trim().toLowerCase()));
    return [["all", allLabel ?? ""],
      ...(options ?? []).filter((option) =>
        present.has(String(option.id).toLowerCase()))
        .map((option) => [option.id, option.label])];
  }
  function acadAssignMatches(saved, assignments, options,
      titleLine) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const subject = String(saved?.subject ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    return (assignments ?? []).filter((entry) =>
      acadAssignStatusMatches(saved?.statusScope,
        entry?.status)
      && [entry?.subject, entry?.title,
        acadAssignStatusLabel(entry?.status, options)]
        .some((value) => String(value ?? "")
          .toLowerCase().includes(key))
      && (!subject || String(entry?.subject ?? "")
        .toLowerCase().includes(subject)))
      .map((entry) => fill(titleLine, {
        subject: entry.subject ?? "",
        title: entry.title ?? "",
        date: entry.dueOn ?? "",
        status: acadAssignStatusLabel(entry.status,
          options) }));
  }

  let items = [];
  let assignments = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter = "all";
  let statusFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "timetable-class";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "timetable-delete";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "timetable-class";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const textInput = (value, placeholder, maxLength,
      label, onInput, type = "text") => {
    const input = document.createElement("input");
    input.type = type;
    input.autocomplete = "off";
    input.value = value ?? "";
    input.placeholder = placeholder ?? "";
    input.maxLength = maxLength ?? 80;
    input.setAttribute("aria-label", label ?? "");
    input.addEventListener("input", () => {
      onInput(input.value);
    });
    return input;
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
    return { keyword: "", subject: "",
      statusScope: STATUS_OPTIONS[0]?.id ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    const subject = draft.subject.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || subject.length > (SS.subjectMaxLength ?? 80)
        || !STATUS_OPTIONS.some((option) =>
          option.id === draft.statusScope)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedAssignmentSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_subject: subject,
        p_status_scope: draft.statusScope,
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
    const status = document.createElement("select");
    status.setAttribute("aria-label", SS.statusLabel ?? "");
    for (const option of STATUS_OPTIONS) {
      const el = document.createElement("option");
      el.value = option.id;
      el.textContent = option.label;
      el.selected = draft.statusScope === option.id;
      status.append(el);
    }
    status.addEventListener("change", () => {
      draft.statusScope = status.value;
    });
    form.append(
      field(SS.keywordLabel, textInput(draft.keyword,
        SS.keywordPlaceholder, SS.keywordMaxLength,
        SS.keywordLabel, (value) => {
          draft.keyword = value;
        })),
      field(SS.subjectLabel, textInput(draft.subject,
        SS.subjectPlaceholder, SS.subjectMaxLength,
        SS.subjectLabel, (value) => {
          draft.subject = value;
        })),
      field(SS.statusLabel, status));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel
      : SS.addLabel,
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
      subject: item.subject || SS.anySubject,
      status: acadAssignStatusLabel(item.statusScope,
        STATUS_OPTIONS) })));
    if (enabled) {
      const matches = acadAssignMatches(
        item, assignments, STATUS_OPTIONS, SS.matchTitle);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            titles: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          subject: item.subject ?? "",
          statusScope: item.statusScope
            ?? freshDraft().statusScope,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedAssignmentSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.textContent = SS.title ?? "";
    panel.append(title, note(SS.hint));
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
      statusFilter = "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = textInput(searchQuery,
        SS.searchPlaceholder, SS.searchMaxLength,
        SS.searchLabel, () => {}, "search");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      panel.append(field(SS.searchLabel, search));
      const SF = SS.statusFilter ?? {};
      if (statusFilterEnabled) {
        const options = acadAssignStatusFilterOptions(
          items, STATUS_OPTIONS, SF.allLabel);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === statusFilter.toLowerCase())) {
          statusFilter = "all";
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === statusFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (statusFilter.toLowerCase()
                === value.toLowerCase()) return;
            statusFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedAssignmentSearchStatusFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedAssignmentSearchStatusFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === statusFilter.toLowerCase()));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        statusFilter = "all";
      }
    }
    const visible = acadAssignSortItems(items.filter(
      (item) => acadAssignStatusFilterMatches(item,
          enabled && statusFilterEnabled
            ? statusFilter : "all")
        && acadAssignOwnMatches(item,
          enabled ? searchQuery : "", STATUS_OPTIONS)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && statusFilterEnabled
            && statusFilter !== "all"
            ? (SS.statusFilter?.empty ?? SS.emptySearch)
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
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsSavedAssignmentSearches,
        { p_count_view: countView });
      if (error) throw error;
      if (result?.parentEnabled === false) {
        panel.hidden = true;
        return;
      }
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextAssignments = Array.isArray(
        result?.assignments) ? result.assignments : [];
      const nextEnabled = result?.enabled !== false;
      const nextStatusFilterEnabled =
        result?.statusFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextStatusFilterEnabled,
          next, nextAssignments]);
      enabled = nextEnabled;
      statusFilterEnabled = nextStatusFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !statusFilterEnabled) {
        statusFilter = "all";
      }
      items = next;
      assignments = nextAssignments;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Saved searches could not load.",
        error);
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
        ?.academicsSavedAssignmentSearchesLive
        || "academics-saved-assignment-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsSavedAssignmentSearches },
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
