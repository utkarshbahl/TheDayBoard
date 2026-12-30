// Academics formula sheet vault (v630 BIG, pinned
// v631 SMALL): your own
// formula sheets only -- title, subject, unit or
// topic, plain formulas text and an optional
// validated http(s) link. Search plus a subject
// filter (All plus subjects present in your own
// sheets); edit or delete your own. Nobody else
// sees your sheets; no counts are shown. Copy and
// limits central in ACADEMICS.formulaSheetVault.
// Signed-out hides the tab; text renders with
// textContent only and links open in a new tab.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const FV = ACADEMICS.formulaSheetVault ?? {};
const panel = document.querySelector("#formulaSheetVaultView");
const tab = document.querySelector("#formulaSheetVaultTab");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): subjects
  // present, link validation, search/filter matching
  // and display order (newest first).
  function formulaSubjectsPresent(items) {
    return [...new Set((items ?? [])
      .map((item) => String(item?.subject ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
      .map((subject) => [subject, subject]);
  }
  function formulaValidLink(link, max) {
    const value = String(link ?? "").trim();
    if (!value) return true;
    if (value.length > (Number(max) || 500)
        || /\s/.test(value)) return false;
    try {
      const url = new URL(value);
      return (url.protocol === "http:"
        || url.protocol === "https:")
        && Boolean(url.hostname);
    } catch { return false; }
  }
  function formulaMatches(item, query, subject) {
    if (subject && subject !== "all"
        && String(item?.subject ?? "").trim() !== subject) {
      return false;
    }
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.title, item?.subject, item?.unitTopic,
      item?.formulas]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function formulaSortItems(items, pinnedFirst) {
    return [...(items ?? [])].sort((a, b) =>
      (pinnedFirst
        ? Number(Boolean(b.pinned))
          - Number(Boolean(a.pinned)) : 0)
      || String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.title ?? "")
        .localeCompare(String(b.title ?? "")));
  }

  let items = [];
  let enabled = true;
  let pinnedEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = "all";
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "timetable-empty";
    el.textContent = text ?? "";
    return el;
  };
  const line = (text) => {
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
  const field = (labelText, build) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, build());
    return label;
  };
  const textInput = (value, placeholder, max, labelText,
      onInput, type = "text") => {
    const input = document.createElement("input");
    input.type = type;
    input.autocomplete = "off";
    input.value = value ?? "";
    input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input",
      () => onInput(input.value));
    input.addEventListener("change",
      () => onInput(input.value));
    return input;
  };

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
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
      messageText = failText ?? FV.actionFailed ?? "";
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
    return { title: "", subject: "", unitTopic: "",
      formulas: "", link: "" };
  }

  async function saveSheet() {
    const title = draft.title.trim();
    const subject = draft.subject.trim();
    const unitTopic = draft.unitTopic.trim();
    const link = draft.link.trim();
    if (!title || title.length > (FV.titleMaxLength ?? 120)
        || !subject
        || subject.length > (FV.subjectMaxLength ?? 120)
        || !unitTopic
        || unitTopic.length
          > (FV.unitTopicMaxLength ?? 160)
        || !draft.formulas.trim()
        || draft.formulas.length
          > (FV.formulasMaxLength ?? 8000)
        || !formulaValidLink(link, FV.linkMaxLength)) {
      messageText = FV.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsFormulaSheet, {
        p_id: editingId,
        p_title: title,
        p_subject: subject,
        p_unit_topic: unitTopic,
        p_formulas: draft.formulas,
        p_link: link,
      }, wasEditing ? FV.saved : FV.added, FV.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = document.createElement("div");
    form.className = "timetable-form";
    form.append(
      field(FV.titleLabel, () => textInput(draft.title,
        FV.titlePlaceholder, FV.titleMaxLength,
        FV.titleLabel, (value) => { draft.title = value; })),
      field(FV.subjectLabel, () => textInput(draft.subject,
        FV.subjectPlaceholder, FV.subjectMaxLength,
        FV.subjectLabel,
        (value) => { draft.subject = value; })),
      field(FV.unitTopicLabel, () => textInput(
        draft.unitTopic, FV.unitTopicPlaceholder,
        FV.unitTopicMaxLength, FV.unitTopicLabel,
        (value) => { draft.unitTopic = value; })),
      field(FV.formulasLabel, () => {
        const area = document.createElement("textarea");
        area.value = draft.formulas ?? "";
        area.placeholder = FV.formulasPlaceholder ?? "";
        area.maxLength = FV.formulasMaxLength ?? 8000;
        area.setAttribute("aria-label",
          FV.formulasLabel ?? "");
        area.addEventListener("input",
          () => { draft.formulas = area.value; });
        return area;
      }),
      field(FV.linkLabel, () => textInput(draft.link,
        FV.linkPlaceholder, FV.linkMaxLength, FV.linkLabel,
        (value) => { draft.link = value; }, "url")));
    const save = btn(editingId ? FV.saveLabel : FV.addLabel,
      () => void saveSheet(), busy.has("save"));
    save.className = "timetable-add";
    form.append(save);
    if (editingId) {
      form.append(btn(FV.cancelEditLabel, () => {
        editingId = null;
        draft = null;
        messageText = "";
        render();
      }));
    }
    return form;
  }

  function chipRow(label, values, active, onPick) {
    const row = line("");
    const text = document.createElement("span");
    text.textContent = label ?? "";
    row.append(text);
    for (const [value, chipLabel] of values) {
      const chip = btn(value === active
        ? `${chipLabel} ✓` : chipLabel, () => {
        if (value !== active) onPick(value);
      });
      chip.setAttribute("aria-pressed",
        String(value === active));
      row.append(chip);
    }
    return row;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = fill(FV.itemLine, {
      title: item.title ?? "" });
    head.append(title);
    if (enabled && pinnedEnabled && item.pinned) {
      const pinLabel = document.createElement("span");
      pinLabel.textContent = FV.pinned?.label ?? "";
      head.append(pinLabel);
    }
    wrap.append(head);
    wrap.append(line(fill(FV.subjectLine, {
      subject: item.subject ?? "" })));
    wrap.append(line(fill(FV.unitTopicLine, {
      unitTopic: item.unitTopic ?? "" })));
    const formulas = document.createElement("pre");
    formulas.className = "timetable-class";
    formulas.textContent = item.formulas ?? "";
    wrap.append(formulas);
    if (item.link
        && formulaValidLink(item.link, FV.linkMaxLength)) {
      const row = line("");
      const anchor = document.createElement("a");
      anchor.href = item.link;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = FV.openLabel ?? "";
      row.append(anchor);
      wrap.append(row);
    }
    const actions = line("");
    if (enabled && pinnedEnabled) {
      actions.append(btn(item.pinned
        ? FV.pinned?.unpinLabel : FV.pinned?.pinLabel,
      () => {
        void runAction(`pin:${item.id}`,
          RPCS.setAcademicsFormulaSheetPinned, {
            p_item_id: item.id,
            p_pinned: !item.pinned,
          }, item.pinned
            ? FV.pinned?.unpinnedMessage
            : FV.pinned?.pinnedMessage,
          FV.pinned?.pinFailed);
      }, busy.has(`pin:${item.id}`)));
    }
    if (enabled) {
      actions.append(btn(FV.editLabel, () => {
        editingId = item.id;
        draft = {
          title: item.title ?? "",
          subject: item.subject ?? "",
          unitTopic: item.unitTopic ?? "",
          formulas: item.formulas ?? "",
          link: item.link ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(FV.deleteLabel, () => {
      if (!window.confirm(FV.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsFormulaSheet,
        { p_id: item.id }, FV.deleted, FV.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    if (tab && FV.tabLabel) tab.textContent = FV.tabLabel;
    panel.replaceChildren();
    const heading = document.createElement("div");
    heading.className = "academic-help-heading";
    const headingText = document.createElement("div");
    const kicker = document.createElement("p");
    kicker.className = "section-kicker";
    kicker.textContent = FV.kicker ?? "";
    const title = document.createElement("h2");
    title.textContent = FV.title ?? "";
    headingText.append(kicker, title);
    const hint = document.createElement("p");
    hint.textContent = FV.hint ?? "";
    heading.append(headingText, hint);
    panel.append(heading);
    if (!loaded) {
      panel.append(note(FV.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(FV.unavailable));
      const row = line("");
      row.append(btn(FV.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) panel.append(line(messageText));
    if (!enabled) {
      panel.append(note(FV.featureOff));
      subjectFilter = "all";
      searchQuery = "";
    } else {
      if (editingId) panel.append(note(FV.editingLine));
      panel.append(renderForm());
      const searchRow = line("");
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = FV.searchMaxLength ?? 120;
      search.placeholder = FV.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        FV.searchLabel ?? "");
      search.dataset.fvSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector("[data-fv-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchRow.append(field(FV.searchLabel, () => search));
      panel.append(searchRow);
      const subjects = formulaSubjectsPresent(items);
      if (subjectFilter !== "all" && !subjects.some(
          ([id]) => id === subjectFilter)) {
        subjectFilter = "all";
      }
      if (subjects.length) {
        panel.append(chipRow(FV.subjectFilterLabel,
          [["all", FV.allLabel ?? "All"], ...subjects],
          subjectFilter,
          (value) => { subjectFilter = value; render(); }));
      }
    }
    const visible = formulaSortItems(items.filter((item) =>
      formulaMatches(item,
        enabled ? searchQuery : "",
        enabled ? subjectFilter : "all")),
      enabled && pinnedEnabled);
    if (!visible.length) {
      panel.append(note(items.length
        ? FV.emptySearch : FV.empty));
      return;
    }
    const list = document.createElement("div");
    list.className = "timetable-week";
    for (const item of visible) list.append(renderItem(item));
    panel.append(list);
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        hideAll();
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsFormulaSheets,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.sheets)
        ? result.sheets : [];
      const nextEnabled = result?.enabled !== false;
      const nextPinnedEnabled =
        result?.pinnedEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextPinnedEnabled, next]);
      enabled = nextEnabled;
      pinnedEnabled = nextPinnedEnabled;
      if (!enabled) {
        subjectFilter = "all";
        searchQuery = "";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Formula sheet vault could not load.",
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
      const base = CHANNELS?.academicsFormulaSheetsLive
        || "academics-formula-sheets-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsFormulaSheets },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(FV.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
