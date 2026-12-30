// Academics saved formula searches (v675 BIG,
// subject filter v676 SMALL):
// your own saved searches only -- a keyword plus
// an optional subject chosen from the subjects
// present in your own formula sheets (the vault
// keeps subjects as your own words, so there is
// no central subject list). On open, each saved
// search shows a plain line naming your own
// formula sheets that match it (title, subject
// and unit or topic; never the formulas or the
// link; keyword matches title, subject or unit
// or topic), worked out on the server from your
// own sheets only; nothing about a match is
// stored and no alerts are sent. Edit or delete
// your own, and search your own saved searches.
// Nobody else sees them; no counts are shown.
// Copy and limits central in
// ACADEMICS.savedFormulaSearches. The panel sits
// beside the formula sheet vault and follows its
// tab; signed-out hides it; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = ACADEMICS.savedFormulaSearches ?? {};
const panel = document.querySelector(
  "#formulaSavedSearchesView");
const vaultPanel = document.querySelector(
  "#formulaSheetVaultView");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, subject options
  // present in your own sheets, and the plain
  // match lines from the server match payload.
  function formulaSavedMatches(saved, query,
      anySubject) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.subject,
      saved?.subject ? "" : (anySubject ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function formulaSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function formulaSavedSubjectOptions(subjects,
      current) {
    const present = [...new Set((subjects ?? [])
      .map((subject) => String(subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    const kept = String(current ?? "").trim();
    if (kept && !present.includes(kept)) {
      present.push(kept);
      present.sort((a, b) => a.localeCompare(b));
    }
    return present.map((subject) => [subject, subject]);
  }
  function formulaSavedSubjectMatches(saved,
      subject) {
    if (!subject || subject === "all") return true;
    return Boolean(saved?.subject)
      && saved.subject === subject;
  }
  // Subjects are your own words, so the central
  // rule is alphabetical order (the same order
  // the subject picker uses).
  function formulaSavedSubjectFilterOptions(items,
      allLabel) {
    const present = [...new Set((items ?? [])
      .map((item) => String(item?.subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    return [["all", allLabel ?? ""],
      ...present.map((subject) => [subject, subject])];
  }
  function formulaSavedMatchLines(matches, line,
      lineUnit) {
    return (matches ?? []).map((sheet) => fill(
      sheet?.unitTopic ? lineUnit : line, {
        title: sheet?.title ?? "",
        subject: sheet?.subject ?? "",
        unitTopic: sheet?.unitTopic ?? "" }));
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = "all";
  let subjectFilterEnabled = true;
  let subjects = [];
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  let signedIn = false;
  const busy = new Set();

  const syncVisibility = () => {
    panel.hidden = !signedIn
      || Boolean(vaultPanel?.hidden);
  };
  if (vaultPanel && typeof MutationObserver
      !== "undefined") {
    new MutationObserver(syncVisibility).observe(
      vaultPanel,
      { attributes: true, attributeFilter: ["hidden"] });
  }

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
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "timetable-class";
    return row;
  };
  const selectInput = (options, anyLabel, value,
      labelText, onChange) => {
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
    select.value = options.some(([optionValue]) =>
      optionValue === value) ? value : "";
    select.addEventListener("change",
      () => onChange(select.value));
    return select;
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
    return { keyword: "", subject: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || draft.subject.trim().length
          > (SS.subjectMaxLength ?? 120)
        || (draft.subject
          && !formulaSavedSubjectOptions(subjects,
            editingId ? draft.subject : "")
            .some(([id]) => id === draft.subject))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedFormulaSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_subject: draft.subject,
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
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.subjectLabel, selectInput(
        formulaSavedSubjectOptions(subjects,
          editingId ? draft.subject : ""),
        SS.anySubject, draft.subject, SS.subjectLabel,
        (value) => { draft.subject = value; })),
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
      subject: item.subject || SS.anySubject })));
    if (enabled && parentEnabled) {
      const matches = formulaSavedMatchLines(
        item.matches, SS.matchName, SS.matchNameUnit);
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
          subject: item.subject ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedFormulaSearch,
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
        ? SS.featureOff : SS.vaultOff));
      searchQuery = "";
      subjectFilter = "all";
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
      const SF = SS.subjectFilter ?? {};
      if (subjectFilterEnabled) {
        const options = formulaSavedSubjectFilterOptions(
          items, SF.allLabel);
        if (!options.some(([value]) =>
            value === subjectFilter)) {
          subjectFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name, document.createTextNode(" "));
        for (const [value, label] of options) {
          const chip = btn(value === subjectFilter
            ? `${label} \u2713` : label, () => {
            if (subjectFilter === value) return;
            subjectFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedFormulaSearchSubjectFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedFormulaSearchSubjectFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === subjectFilter));
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        subjectFilter = "all";
      }
    }
    const visible = formulaSavedSortItems(
      items.filter((item) =>
        formulaSavedSubjectMatches(item,
          enabled && parentEnabled
            && subjectFilterEnabled
            ? subjectFilter : "all")
        && formulaSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.anySubject)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && subjectFilterEnabled
            && subjectFilter !== "all"
            ? (SS.subjectFilter?.empty ?? SS.emptySearch)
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
        signedIn = false;
        syncVisibility();
        return;
      }
      signedIn = true;
      syncVisibility();
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsSavedFormulaSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextSubjectFilter =
        result?.subjectFilterEnabled !== false;
      const nextSubjects = Array.isArray(result?.subjects)
        ? result.subjects : [];
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextSubjectFilter,
          nextSubjects, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      subjectFilterEnabled = nextSubjectFilter;
      subjects = nextSubjects;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !subjectFilterEnabled) {
        subjectFilter = "all";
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
        ?.academicsSavedFormulaSearchesLive
        || "academics-saved-formula-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedFormulaSearches,
          TABLES.academicsFormulaSheets]) {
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
