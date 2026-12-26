// Academics saved certificate searches (v672
// BIG): your own saved searches only -- a
// keyword plus an optional category from the
// central ACADEMICS.certificateVault categories
// (the same list, no duplicate). On open, each
// saved search shows a plain line naming your
// own certificates that match it (title,
// issuer, category and expiry/status as the
// vault derives them; never the credential id
// or link; keyword matches title, issuer or
// category), worked out on the server from
// your own certificates only; nothing about a
// match is stored and no alerts are sent. Edit
// or delete your own, and search your own saved
// searches, with a plain All plus each central
// category present in your own saved searches
// as a category filter (v673 SMALL;
// any-category searches only under All). Nobody
// else sees them; no counts
// are shown. Copy and limits central in
// ACADEMICS.savedCertificateSearches. The panel
// sits beside the certificate vault and follows
// its tab; signed-out hides it; text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = ACADEMICS.savedCertificateSearches ?? {};
const CATEGORIES =
  ACADEMICS.certificateVault?.categories ?? [];
const STATUSES =
  ACADEMICS.certificateVault?.statuses ?? [];
const panel = document.querySelector(
  "#certificateSavedSearchesView");
const vaultPanel = document.querySelector(
  "#certificateVaultView");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const categoryName = (id) => CATEGORIES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function certificateSavedMatches(saved, query,
      categories, anyCategory) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const category = saved?.category
      ? (categories ?? []).find(([id]) =>
          id === saved.category)?.[1] ?? ""
      : (anyCategory ?? "");
    return [saved?.keyword, saved?.category, category]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function certificateSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function certificateSavedCategoryOptions(items,
      categories, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.category).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(categories ?? [])
        .filter(([id]) => present.has(id))];
  }
  function certificateSavedCategoryMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.category ?? "").trim() === key;
  }
  function certificateSavedMatchLines(matches,
      categories, statuses, line, lineExpiry) {
    return (matches ?? []).map((cert) => fill(
      cert?.expiryDate ? lineExpiry : line, {
        title: cert?.title ?? "",
        issuer: cert?.issuer ?? "",
        category: (categories ?? []).find(([id]) =>
          id === cert?.category)?.[1]
          ?? cert?.category ?? "",
        status: (statuses ?? []).find(([id]) =>
          id === cert?.status)?.[1]
          ?? cert?.status ?? "",
        expiry: cert?.expiryDate ?? "" }));
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let categoryFilter = "all";
  let categoryFilterEnabled = true;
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
    return { keyword: "", category: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.category && !CATEGORIES
          .some(([id]) => id === draft.category))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedCertificateSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_category: draft.category,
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
      field(SS.categoryLabel, selectInput(CATEGORIES,
        SS.anyCategory, draft.category, SS.categoryLabel,
        (value) => { draft.category = value; })),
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
      category: item.category
        ? categoryName(item.category) : SS.anyCategory })));
    if (enabled && parentEnabled) {
      const matches = certificateSavedMatchLines(
        item.matches, CATEGORIES, STATUSES, SS.matchName,
        SS.matchNameExpiry);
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
          category: item.category ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedCertificateSearch,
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
      categoryFilter = "all";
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
      const CF = SS.categoryFilter ?? {};
      if (categoryFilterEnabled) {
        const options =
          certificateSavedCategoryOptions(
            items, CATEGORIES, CF.allLabel);
        if (!options.some(([value]) =>
            value === categoryFilter)) {
          categoryFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = CF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === categoryFilter
            ? `${label} \u2713` : label, () => {
            if (categoryFilter === value) return;
            categoryFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedCertificateSearchCategoryFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedCertificateSearchCategoryFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === categoryFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        categoryFilter = "all";
      }
    }
    const visible = certificateSavedSortItems(
      items.filter((item) =>
        certificateSavedCategoryMatches(item,
          enabled && parentEnabled
            && categoryFilterEnabled
            ? categoryFilter : "all")
        && certificateSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          CATEGORIES, SS.anyCategory)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && categoryFilterEnabled
            && categoryFilter !== "all"
            ? (SS.categoryFilter?.empty
              ?? SS.emptySearch)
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
        RPCS.myAcademicsSavedCertificateSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextCategoryFilterEnabled =
        result?.categoryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextCategoryFilterEnabled, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      categoryFilterEnabled = nextCategoryFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !categoryFilterEnabled) {
        categoryFilter = "all";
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
        ?.academicsSavedCertificateSearchesLive
        || "academics-saved-certificate-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.academicsSavedCertificateSearches,
          TABLES.academicsCertificates]) {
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
