// Home saved shortcut searches (v645 BIG): your own
// saved searches only -- a keyword plus All sections
// or one central section from the site-sections
// registry. On open, each saved search shows a plain
// line naming the registry features and sections
// that match it; tap a match to open that feature.
// Nothing about a match is stored and no alerts are
// sent. Edit or delete your own, and search your own
// saved searches, with a plain All plus each central
// section present in your own saved searches as
// a section filter (v646 SMALL) composing with
// that search. Nobody else sees them; no counts
// are shown. Copy and limits central in
// HOME.savedShortcutSearches. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, HOME } from "./config.js";
import { FEATURE_SECTIONS } from "./site-sections.js";
import { supabase } from "./supabase.js";

const SS = HOME.savedShortcutSearches ?? {};
const panel = document.querySelector(
  "#homeSavedShortcutSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction): section
  // scope options from the central registry, scope
  // label, own-search matching, sort, and the
  // registry features a saved search matches (keyword
  // in the feature name or its section label, kept
  // to the saved section when one is picked).
  function homeSavedScopeOptions(sections, allValue,
      allLabel) {
    return [[allValue, allLabel],
      ...(sections ?? []).map((section) =>
        [section.id, section.label])];
  }
  function homeSavedScopeLabel(saved, sections,
      allValue, allLabel) {
    if (!saved?.sectionScope
        || saved.sectionScope === allValue) {
      return allLabel ?? "";
    }
    return (sections ?? []).find(
      (section) => section.id === saved.sectionScope)
      ?.label ?? saved.sectionScope;
  }
  function homeSavedMatches(saved, query, sections,
      allValue, allLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      homeSavedScopeLabel(saved, sections, allValue,
        allLabel)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function homeSavedSectionOptions(items, sections,
      allValue, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.sectionScope));
    return [[allValue, allLabel ?? "All"],
      ...(sections ?? []).filter((section) =>
        present.has(section.id))
        .map((section) => [section.id, section.label])];
  }
  function homeSavedSectionMatches(saved, filter,
      allValue) {
    return !filter || filter === allValue
      || saved?.sectionScope === filter;
  }
  function homeSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function homeSavedFeatureMatches(saved, sections,
      allValue) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    const scope = saved?.sectionScope ?? allValue;
    const matches = [];
    for (const section of sections ?? []) {
      if (scope !== allValue && section.id !== scope) {
        continue;
      }
      const sectionHit = String(section.label ?? "")
        .toLowerCase().includes(key);
      for (const feature of section.features ?? []) {
        if (sectionHit || String(feature).toLowerCase()
            .includes(key)) {
          matches.push({ feature,
            section: section.label,
            path: section.path,
            visibilityKey: section.visibilityKey });
        }
      }
    }
    return matches;
  }

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let sectionFilter = SS.allSectionsValue;
  let sectionFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();
  const scopeOptions = () => homeSavedScopeOptions(
    FEATURE_SECTIONS, SS.allSectionsValue,
    SS.allSectionsLabel);

  const note = (text, cls = "bus-planner-line") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "bus-planner-btn";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "bus-planner-field";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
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
    return { keyword: "",
      sectionScope: SS.allSectionsValue };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !scopeOptions().some(([value]) =>
          value === draft.sectionScope)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveHomeSavedShortcutSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_section_scope: draft.sectionScope,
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
    form.className = "bus-planner-controls";
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label",
      SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const scope = document.createElement("select");
    scope.setAttribute("aria-label",
      SS.sectionLabel ?? "");
    for (const [value, label] of scopeOptions()) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = draft.sectionScope === value;
      scope.append(option);
    }
    scope.addEventListener("change", () => {
      draft.sectionScope = scope.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.sectionLabel, scope));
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
      section: homeSavedScopeLabel(item,
        FEATURE_SECTIONS, SS.allSectionsValue,
        SS.allSectionsLabel) })));
    if (enabled) {
      const matches = homeSavedFeatureMatches(item,
        FEATURE_SECTIONS, SS.allSectionsValue);
      if (!matches.length) {
        wrap.append(note(SS.noMatchLine));
      } else {
        const line = note(`${SS.matchLine ?? ""} `);
        matches.forEach((match, index) => {
          if (index) {
            line.append(document.createTextNode(
              SS.matchJoin ?? "; "));
          }
          const link = document.createElement("a");
          link.className = "home-day-summary-link";
          link.href = match.path;
          if (match.visibilityKey) {
            link.dataset.feature = match.visibilityKey;
          }
          link.textContent = fill(SS.matchItemLine, {
            feature: match.feature,
            section: match.section });
          line.append(link);
        });
        wrap.append(line);
      }
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          sectionScope: item.sectionScope
            ?? freshDraft().sectionScope,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteHomeSavedShortcutSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "bus-planner-title"),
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
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      sectionFilter = SS.allSectionsValue;
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = SS.searchMaxLength ?? 80;
      search.placeholder = SS.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        SS.searchLabel ?? "");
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
      const row = document.createElement("div");
      row.className = "bus-planner-controls";
      row.append(field(SS.searchLabel, search));
      panel.append(row);
      const SF = SS.sectionFilter ?? {};
      if (sectionFilterEnabled) {
        const options = homeSavedSectionOptions(
          items, FEATURE_SECTIONS,
          SS.allSectionsValue, SF.allLabel);
        if (!options.some(([value]) =>
            value === sectionFilter)) {
          sectionFilter = SS.allSectionsValue;
        }
        const filterRow = note("");
        filterRow.append(document.createTextNode(
          `${SF.label ?? ""} `));
        for (const [value, label] of options) {
          const chip = btn(value === sectionFilter
            ? `${label} \u2713` : label, () => {
            if (sectionFilter === value) return;
            sectionFilter = value;
            render();
            if (RPCS
                .recordHomeSavedShortcutSearchSectionFilter) {
              void supabase.rpc(RPCS
                .recordHomeSavedShortcutSearchSectionFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === sectionFilter));
          filterRow.append(chip,
            document.createTextNode(" "));
        }
        panel.append(filterRow);
      } else {
        sectionFilter = SS.allSectionsValue;
      }
    }
    const visible = homeSavedSortItems(
      items.filter((item) =>
        homeSavedSectionMatches(item,
          enabled && sectionFilterEnabled
            ? sectionFilter : SS.allSectionsValue,
          SS.allSectionsValue)
        && homeSavedMatches(
          item, enabled ? searchQuery : "",
          FEATURE_SECTIONS, SS.allSectionsValue,
          SS.allSectionsLabel)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && sectionFilterEnabled
            && sectionFilter !== SS.allSectionsValue
            ? (SS.sectionFilter?.empty ?? SS.emptySearch)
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
      const { data: result, error } =
        await supabase.rpc(
          RPCS.myHomeSavedShortcutSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextSectionFilterEnabled =
        result?.sectionFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextSectionFilterEnabled, next]);
      enabled = nextEnabled;
      sectionFilterEnabled = nextSectionFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !sectionFilterEnabled) {
        sectionFilter = SS.allSectionsValue;
      }
      items = next;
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
      const base = CHANNELS?.homeSavedShortcutSearchesLive
        || "home-saved-shortcut-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*",
            schema: "public",
            table: TABLES.homeSavedShortcutSearches },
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
