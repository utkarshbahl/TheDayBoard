// Academics certificate vault (v623 BIG): your own
// certificates only -- title, issuer, date issued,
// central category, optional validated http(s) link,
// optional credential id as plain text and optional
// expiry date. Status is worked out from the expiry
// date; search plus category, status and issuer
// (v624 SMALL: All plus issuers present in your own
// certificates, resets off) filters;
// edit or delete your own. Nobody else sees your
// certificates; no counts are shown. Copy and limits
// central in ACADEMICS.certificateVault. Signed-out
// hides the tab; text renders with textContent only
// and links open in a new tab.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const CV = ACADEMICS.certificateVault ?? {};
const panel = document.querySelector("#certificateVaultView");
const tab = document.querySelector("#certificateVaultTab");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): derived
  // status, categories/statuses present in central
  // order, link validation and search/filter matching.
  function certificateStatus(item, today, soonDays) {
    const expiry = String(item?.expiryDate ?? "").slice(0, 10);
    if (!expiry) return "active";
    if (expiry < today) return "expired";
    const soon = new Date(Date.parse(`${today}T00:00:00Z`)
      + (Number(soonDays) || 0) * 86400000)
      .toISOString().slice(0, 10);
    return expiry <= soon ? "expiring" : "active";
  }
  function certificateCategoriesPresent(items, categories) {
    const present = new Set((items ?? [])
      .map((item) => item?.category).filter(Boolean));
    return (categories ?? [])
      .filter(([id]) => present.has(id));
  }
  function certificateIssuersPresent(items) {
    return [...new Set((items ?? [])
      .map((item) => String(item?.issuer ?? "").trim())
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
      .map((issuer) => [issuer, issuer]);
  }
  function certificateStatusesPresent(items, statuses,
      today, soonDays) {
    const present = new Set((items ?? []).map((item) =>
      certificateStatus(item, today, soonDays)));
    return (statuses ?? []).filter(([id]) => present.has(id));
  }
  function certificateValidLink(link, max) {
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
  function certificateMatches(item, query, category,
      status, today, soonDays, categoryLabel,
      statusLabel, issuer) {
    if (issuer && issuer !== "all"
        && String(item?.issuer ?? "").trim() !== issuer) {
      return false;
    }
    if (category && category !== "all"
        && item?.category !== category) return false;
    if (status && status !== "all"
        && certificateStatus(item, today, soonDays)
          !== status) return false;
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.title, item?.issuer, categoryLabel,
      statusLabel, item?.credentialId, item?.issuedDate,
      item?.expiryDate]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let categoryFilter = "all";
  let statusFilter = "all";
  let issuerFilter = "all";
  let issuerFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const labelOf = (list, id) => (list ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });
  const statusOf = (item) => certificateStatus(item,
    todayKey(), CV.expiringSoonDays);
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
  const selectInput = (options, value, labelText,
      onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      option.selected = optionValue === value;
      select.append(option);
    }
    select.addEventListener("change",
      () => onChange(select.value));
    return select;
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
      messageText = failText ?? CV.actionFailed ?? "";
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
    return {
      title: "", issuer: "", issuedDate: "",
      category: (CV.categories ?? [])[0]?.[0] ?? "",
      link: "", credentialId: "", expiryDate: "",
    };
  }

  const validDate = (value, required) => {
    if (!value) return !required;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const day = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(day)
        || new Date(day).toISOString().slice(0, 10)
          !== value) return false;
    const today = Date.parse(`${todayKey()}T00:00:00Z`);
    const span = (Number(CV.maxDateYears) || 50)
      * 366 * 86400000;
    return day >= today - span && day <= today + span;
  };

  async function saveCertificate() {
    const title = draft.title.trim();
    const issuer = draft.issuer.trim();
    const link = draft.link.trim();
    const credentialId = draft.credentialId.trim();
    if (!title || title.length > (CV.titleMaxLength ?? 120)
        || !issuer
        || issuer.length > (CV.issuerMaxLength ?? 120)
        || !validDate(draft.issuedDate, true)
        || draft.issuedDate > todayKey()
        || !(CV.categories ?? []).some(
          ([id]) => id === draft.category)
        || !certificateValidLink(link, CV.linkMaxLength)
        || credentialId.length
          > (CV.credentialMaxLength ?? 120)
        || !validDate(draft.expiryDate, false)
        || (draft.expiryDate
          && draft.expiryDate < draft.issuedDate)) {
      messageText = CV.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsCertificate, {
        p_id: editingId,
        p_title: title,
        p_issuer: issuer,
        p_issued_date: draft.issuedDate,
        p_category: draft.category,
        p_link: link,
        p_credential_id: credentialId,
        p_expiry_date: draft.expiryDate || null,
      }, wasEditing ? CV.saved : CV.added, CV.addFailed);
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
      field(CV.titleLabel, () => textInput(draft.title,
        CV.titlePlaceholder, CV.titleMaxLength,
        CV.titleLabel, (value) => { draft.title = value; })),
      field(CV.issuerLabel, () => textInput(draft.issuer,
        CV.issuerPlaceholder, CV.issuerMaxLength,
        CV.issuerLabel,
        (value) => { draft.issuer = value; })),
      field(CV.issuedLabel, () => textInput(
        draft.issuedDate, "", null, CV.issuedLabel,
        (value) => { draft.issuedDate = value; }, "date")),
      field(CV.categoryLabel, () => selectInput(
        CV.categories ?? [], draft.category,
        CV.categoryLabel,
        (value) => { draft.category = value; })),
      field(CV.linkLabel, () => textInput(draft.link,
        CV.linkPlaceholder, CV.linkMaxLength, CV.linkLabel,
        (value) => { draft.link = value; }, "url")),
      field(CV.credentialLabel, () => textInput(
        draft.credentialId, CV.credentialPlaceholder,
        CV.credentialMaxLength, CV.credentialLabel,
        (value) => { draft.credentialId = value; })),
      field(CV.expiryLabel, () => textInput(
        draft.expiryDate, "", null, CV.expiryLabel,
        (value) => { draft.expiryDate = value; }, "date")));
    const save = btn(editingId ? CV.saveLabel : CV.addLabel,
      () => void saveCertificate(), busy.has("save"));
    save.className = "timetable-add";
    form.append(save);
    if (editingId) {
      form.append(btn(CV.cancelEditLabel, () => {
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
    title.textContent = fill(CV.itemLine, {
      title: item.title ?? "",
      status: labelOf(CV.statuses, statusOf(item)),
    });
    head.append(title);
    wrap.append(head);
    wrap.append(line(fill(CV.issuerLine, {
      issuer: item.issuer ?? "",
    })));
    wrap.append(line(fill(CV.categoryLine, {
      category: labelOf(CV.categories, item.category),
    })));
    wrap.append(line(fill(CV.issuedLine, {
      date: String(item.issuedDate ?? "").slice(0, 10),
    })));
    wrap.append(line(item.expiryDate
      ? fill(CV.expiryLine, {
        date: String(item.expiryDate).slice(0, 10) })
      : CV.noExpiryLine ?? ""));
    if (item.credentialId) {
      wrap.append(line(fill(CV.credentialLine, {
        credentialId: item.credentialId })));
    }
    if (item.link
        && certificateValidLink(item.link,
          CV.linkMaxLength)) {
      const row = line("");
      const anchor = document.createElement("a");
      anchor.href = item.link;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = CV.openLabel ?? "";
      row.append(anchor);
      wrap.append(row);
    }
    const actions = line("");
    if (enabled) {
      actions.append(btn(CV.editLabel, () => {
        editingId = item.id;
        draft = {
          title: item.title ?? "",
          issuer: item.issuer ?? "",
          issuedDate: String(item.issuedDate ?? "")
            .slice(0, 10),
          category: item.category ?? "",
          link: item.link ?? "",
          credentialId: item.credentialId ?? "",
          expiryDate: item.expiryDate
            ? String(item.expiryDate).slice(0, 10) : "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(CV.deleteLabel, () => {
      if (!window.confirm(CV.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsCertificate,
        { p_id: item.id }, CV.deleted, CV.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    if (tab && CV.tabLabel) tab.textContent = CV.tabLabel;
    panel.replaceChildren();
    const heading = document.createElement("div");
    heading.className = "academic-help-heading";
    const headingText = document.createElement("div");
    const kicker = document.createElement("p");
    kicker.className = "section-kicker";
    kicker.textContent = CV.kicker ?? "";
    const title = document.createElement("h2");
    title.textContent = CV.title ?? "";
    headingText.append(kicker, title);
    const hint = document.createElement("p");
    hint.textContent = CV.hint ?? "";
    heading.append(headingText, hint);
    panel.append(heading);
    if (!loaded) {
      panel.append(note(CV.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(CV.unavailable));
      const row = line("");
      row.append(btn(CV.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) panel.append(line(messageText));
    if (!enabled) {
      panel.append(note(CV.featureOff));
      categoryFilter = "all";
      statusFilter = "all";
      issuerFilter = "all";
      searchQuery = "";
    } else {
      if (editingId) panel.append(note(CV.editingLine));
      panel.append(renderForm());
      const searchRow = line("");
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = CV.searchMaxLength ?? 120;
      search.placeholder = CV.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        CV.searchLabel ?? "");
      search.dataset.cvSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector("[data-cv-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchRow.append(field(CV.searchLabel, () => search));
      panel.append(searchRow);
      const today = todayKey();
      const categories = certificateCategoriesPresent(
        items, CV.categories);
      if (categoryFilter !== "all" && !categories.some(
          ([id]) => id === categoryFilter)) {
        categoryFilter = "all";
      }
      if (categories.length) {
        panel.append(chipRow(CV.categoryFilterLabel,
          [["all", CV.allLabel ?? "All"], ...categories],
          categoryFilter,
          (value) => { categoryFilter = value; render(); }));
      }
      const statuses = certificateStatusesPresent(items,
        CV.statuses, today, CV.expiringSoonDays);
      if (statusFilter !== "all" && !statuses.some(
          ([id]) => id === statusFilter)) {
        statusFilter = "all";
      }
      if (statuses.length) {
        panel.append(chipRow(CV.statusFilterLabel,
          [["all", CV.allLabel ?? "All"], ...statuses],
          statusFilter,
          (value) => { statusFilter = value; render(); }));
      }
      if (!issuerFilterEnabled) issuerFilter = "all";
      const issuers = certificateIssuersPresent(items);
      if (issuerFilter !== "all" && !issuers.some(
          ([id]) => id === issuerFilter)) {
        issuerFilter = "all";
      }
      if (issuerFilterEnabled && issuers.length) {
        panel.append(chipRow(
          CV.issuerFilter?.label ?? CV.issuerLabel,
          [["all", CV.issuerFilter?.allLabel
            ?? CV.allLabel ?? "All"], ...issuers],
          issuerFilter,
          (value) => {
            issuerFilter = value;
            render();
            // Count only; never which issuer was picked.
            void Promise.resolve(supabase.rpc(
              RPCS.recordAcademicsCertificateIssuerFilter))
              .catch(() => {});
          }));
      }
    }
    const today = todayKey();
    const visible = items
      .filter((item) => certificateMatches(item,
        enabled ? searchQuery : "",
        enabled ? categoryFilter : "all",
        enabled ? statusFilter : "all",
        today, CV.expiringSoonDays,
        labelOf(CV.categories, item.category),
        labelOf(CV.statuses, statusOf(item)),
        enabled && issuerFilterEnabled
          ? issuerFilter : "all"))
      .sort((a, b) =>
        String(b.issuedDate ?? "")
          .localeCompare(String(a.issuedDate ?? ""))
        || String(a.title ?? "")
          .localeCompare(String(b.title ?? "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && issuerFilterEnabled
            && issuerFilter !== "all"
          ? (CV.issuerFilter?.empty ?? CV.emptySearch)
          : CV.emptySearch)
        : CV.empty));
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
        RPCS.myAcademicsCertificates,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.certificates)
        ? result.certificates : [];
      const nextEnabled = result?.enabled !== false;
      const nextIssuerEnabled =
        result?.issuerFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextIssuerEnabled, next]);
      enabled = nextEnabled;
      issuerFilterEnabled = nextIssuerEnabled;
      if (!enabled || !issuerFilterEnabled) {
        issuerFilter = "all";
      }
      if (!enabled) {
        categoryFilter = "all";
        statusFilter = "all";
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
      console.warn("Certificate vault could not load.",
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
      const base = CHANNELS?.academicsCertificatesLive
        || "academics-certificates-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsCertificates },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(CV.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
