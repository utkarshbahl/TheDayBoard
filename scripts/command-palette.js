import { CLUBS, RPCS, SEARCH, SITE_SETTING_KEYS, STORAGE_KEYS, TABLES, TIMEOUTS } from "./config.js";
import { FEATURE_SECTIONS, SEARCH_PAGES } from "./site-sections.js?v=20261226-grouptripsearchgroupplanstatus725";
const CLUB_ITEMS = CLUBS.items.map(([, name, focus]) => ({
  title: `${name} Club`, subtitle: focus, href: "/clubs", kind: "Club", key: "clubs",
}));
const STATIC_ITEMS = [...SEARCH_PAGES, ...CLUB_ITEMS];
const COPY = SEARCH.personal;
const FEATURES = SEARCH.featureDirectory;
const SAVED = SEARCH.saved;
// Central scopes from the existing palette registry:
// All / Sections / Features plus every personal and
// group-plan group (labels from the same registry).
const SCOPES = [...SAVED.baseScopes,
  ...COPY.groups.map((g) => ({ id: g.id, label: g.label })),
  ...SEARCH.groupPlans.groups.map(
    (g) => ({ id: g.id, label: g.label }))];
const SCOPE_IDS = SCOPES.map((scope) => scope.id);
const GROUP_BY_ID = new Map([...COPY.groups,
  ...SEARCH.groupPlans.groups].map((group) => [group.id, group]));

let modal = null;
let inputEl = null;
let resultsEl = null;
let activeIndex = 0;
let currentResults = [];
let personalState = { query: "", groups: [], loading: false,
  failed: false, enabled: true, seq: 0, countedFor: "",
  groupEnabled: true, groupFailed: false, countedGroupFor: "" };
let debounceTimer = null;
let featureTimer = null;
// Feature directory results (v566): instant registry data,
// toggle re-read live on each palette open.
let featureState = { enabled: true, countedFor: "" };
let supabasePromise = null;
let sessionUserId = null;
let sessionKnown = false;
let scopeId = "all";
let scopeEl = null;
let savedTimer = null;
let savedState = { enabled: true, loading: false,
  failed: false, items: [], message: "",
  renamingId: null, nameText: "", importText: "",
  cleanupEnabled: true };
const SAVED_CLEANUP = SAVED.cleanup ?? {};
// Saved searches cleanup (v600 SMALL): duplicates are
// the same scope + normalised query, keeping the first
// by the person's order. Pure helpers (unit-tested by
// extraction); the server re-checks and deletes.
function normaliseSavedQuery(query) {
  return String(query ?? "").trim().toLowerCase()
    .replace(/\s+/g, " ");
}
function findDuplicateSavedIds(items) {
  const seen = new Set();
  const duplicates = [];
  (items ?? []).forEach((item) => {
    const key = `${item.scope}\u0000${normaliseSavedQuery(item.query)}`;
    if (seen.has(key)) duplicates.push(item.id);
    else seen.add(key);
  });
  return duplicates;
}

const loadSupabase = () => {
  supabasePromise ??= import("./supabase.js")
    .then((mod) => mod.supabase).catch(() => null);
  return supabasePromise;
};

// Recent searches: this device only, kept apart per person.
function readRecents() {
  try {
    const all = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.personalSearchRecents)
        || "{}");
    const list = sessionUserId ? all[sessionUserId] : null;
    return Array.isArray(list)
      ? list.filter((item) => typeof item === "string")
          .slice(0, COPY.recentMax)
      : [];
  } catch { return []; }
}
function writeRecents(list) {
  if (!sessionUserId) return;
  try {
    const all = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.personalSearchRecents)
        || "{}");
    if (list.length) all[sessionUserId] = list;
    else delete all[sessionUserId];
    localStorage.setItem(STORAGE_KEYS.personalSearchRecents,
      JSON.stringify(all));
  } catch { /* storage unavailable: no recents */ }
}
function rememberSearch(query) {
  const clean = query.trim();
  if (!clean || clean.length < COPY.minChars) return;
  writeRecents([clean, ...readRecents()
    .filter((item) => item.toLowerCase() !== clean.toLowerCase())]
    .slice(0, COPY.recentMax));
}

// Saved searches (v599 BIG) pure helpers (unit-tested
// by extraction): plain text codes round-trip name,
// scope and query (parts are URI-encoded so any text
// survives), unknown scopes / malformed lines are
// rejected, and reorder swaps neighbours only.
function encodeSavedSearchCode(item) {
  return [SAVED.codePrefix, item.scope,
    encodeURIComponent(item.name),
    encodeURIComponent(item.query)]
    .join(SAVED.codeSeparator);
}
function parseSavedSearchCode(line, scopeIds) {
  const parts = String(line ?? "").trim()
    .split(SAVED.codeSeparator);
  if (parts.length !== 4
      || parts[0] !== SAVED.codePrefix
      || !scopeIds.includes(parts[1])) return null;
  let name, query;
  try {
    name = decodeURIComponent(parts[2]).trim();
    query = decodeURIComponent(parts[3]).trim();
  } catch { return null; }
  if (!name || name.length > SAVED.nameMax
      || query.length < COPY.minChars
      || query.length > SAVED.queryMax) return null;
  return { name, scope: parts[1], query };
}
function moveSavedItem(items, id, direction) {
  const list = [...(items ?? [])];
  const index = list.findIndex((item) => item.id === id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= list.length)
    return list;
  [list[index], list[next]] = [list[next], list[index]];
  return list;
}
function scopeLabel(id) {
  return SCOPES.find((scope) => scope.id === id)?.label
    ?? id;
}

// Pure feature search (unit-tested by extraction): query
// matches a feature name, or the section label (then all
// its features show); hidden sections stay out.
function searchFeatureGroups(list, query, hiddenSet) {
  const q = String(query ?? "").trim().toLowerCase();
  if (q.length < FEATURES.minChars) return [];
  return list
    .filter((entry) => !entry.visibilityKey
      || !hiddenSet.has(entry.visibilityKey))
    .map((entry) => {
      const features = entry.label.toLowerCase().includes(q)
        ? entry.features
        : entry.features.filter((name) =>
            name.toLowerCase().includes(q));
      return { entry, features };
    })
    .filter(({ features }) => features.length);
}

function hiddenSectionSet() {
  return new Set(
    (document.documentElement.dataset.hiddenSections || "")
      .split(/\s+/).filter(Boolean));
}

function recordFeature(action, results = 0, groups = 0) {
  if (!featureState.enabled) return;
  void loadSupabase().then((supabase) => supabase?.rpc(
    RPCS.recordSearchFeatureDirectory,
    { p_action: action, p_results: results,
      p_groups: groups })).then(() => {}, () => {});
}

// Recent features (v567 BIG): opening a feature result
// also updates the signed-in person's Home recents;
// signed-out / shortcuts-off is a silent no-op server-side.
// Admin feature overview (v569 BIG): counted searches
// also count which registry features they matched, and
// opening a feature result counts a search open --
// section/feature names only, never the query or who.
function recordFeatureSearchHits(groups) {
  const hits = groups.flatMap(({ entry, features }) =>
    features.map((feature) => ({ section: entry.id, feature })));
  if (!hits.length) return;
  void loadSupabase().then((supabase) => supabase?.rpc(
    RPCS.recordFeatureDirectorySearchHits, { p_hits: hits }))
    .then(() => {}, () => {});
}
function recordFeatureSearchOpen(item) {
  if (!item?.section || !item?.featureName) return;
  void loadSupabase().then((supabase) => supabase?.rpc(
    RPCS.recordFeatureDirectorySearchOpen,
    { p_section: item.section, p_feature: item.featureName }))
    .then(() => {}, () => {});
}
function recordShortcutOpen(item) {
  if (!item?.section || !item?.featureName) return;
  void loadSupabase().then((supabase) => supabase?.rpc(
    RPCS.recordFeatureShortcutOpen,
    { p_section: item.section, p_feature: item.featureName }))
    .then(() => {}, () => {});
}

function scheduleFeatureRecord(raw) {
  window.clearTimeout(featureTimer);
  if (!featureState.enabled
      || raw.trim().length < FEATURES.minChars
      || featureState.countedFor === raw.trim().toLowerCase()) return;
  featureTimer = window.setTimeout(() => {
    if (!featureState.enabled || !inputEl
        || inputEl.value.trim() !== raw) return;
    featureState.countedFor = raw.trim().toLowerCase();
    const groups = searchFeatureGroups(
      FEATURE_SECTIONS, raw, hiddenSectionSet());
    recordFeature("search",
      groups.reduce((sum, g) => sum + g.features.length, 0),
      groups.length);
    recordFeatureSearchHits(groups);
  }, FEATURES.recordDelayMs);
}

async function refreshFeatureToggle() {
  const supabase = await loadSupabase();
  if (!supabase) return;
  try {
    const { data } = await supabase.from(TABLES.siteSettings)
      .select("value")
      .eq("key", SITE_SETTING_KEYS.searchFeatureDirectoryEnabled)
      .maybeSingle();
    const enabled = data?.value !== "false";
    if (enabled !== featureState.enabled) {
      featureState = { ...featureState, enabled };
      if (modal && !modal.hidden) updateResults();
    }
  } catch { /* keep last known state */ }
}

// Saved searches (v599 BIG): own-only panel in the
// palette, next to recent searches. Live refresh on
// open, tab return and a slow timer while open; the
// query is stored only when explicitly saved.
async function loadSavedSearches() {
  const supabase = await loadSupabase();
  if (!supabase) {
    savedState = { ...savedState, loading: false,
      failed: true };
    return;
  }
  const { data: sessionData } =
    await supabase.auth.getSession();
  sessionUserId = sessionData?.session?.user?.id ?? null;
  sessionKnown = true;
  if (!sessionUserId) {
    savedState = { ...savedState, loading: false,
      failed: false, items: [] };
    if (modal && !modal.hidden) updateResults();
    return;
  }
  savedState = { ...savedState, loading: true };
  try {
    const { data: cleanupSetting } = await supabase
      .from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.searchSavedCleanupEnabled)
      .maybeSingle();
    savedState = { ...savedState,
      cleanupEnabled: cleanupSetting?.value !== "false" };
  } catch { /* keep last known state */ }
  const { data, error } = await supabase.rpc(
    RPCS.mySavedSearches);
  if (error || !data) {
    savedState = { ...savedState, loading: false,
      failed: true };
  } else {
    savedState = { ...savedState, loading: false,
      failed: false, enabled: data.enabled !== false,
      items: Array.isArray(data.items) ? data.items : [] };
  }
  const active = document.activeElement;
  if (modal && !modal.hidden
      && !active?.classList?.contains("cmdk-saved-input"))
    updateResults();
}

async function savedRpc(rpc, args, done, failed) {
  const supabase = await loadSupabase();
  const { data, error } = supabase
    ? await supabase.rpc(rpc, args)
    : { data: null, error: true };
  savedState = { ...savedState,
    message: error || data?.ok === false ? failed : done };
  await loadSavedSearches();
  return !(error || data?.ok === false);
}

function savedButton(label, onClick, ariaLabel) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "cmdk-saved-action";
  button.textContent = label;
  if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
  button.addEventListener("click", onClick);
  return button;
}

function savedPanelNodes(raw) {
  const nodes = [];
  if (!savedState.enabled) return nodes;
  if (raw) {
    if (!sessionUserId) return nodes;
    const row = document.createElement("div");
    row.className = "cmdk-saved-row";
    const name = document.createElement("input");
    name.className = "cmdk-saved-input";
    name.maxLength = SAVED.nameMax;
    name.placeholder = SAVED.namePlaceholder;
    name.setAttribute("aria-label", SAVED.nameLabel);
    name.value = savedState.nameText;
    name.addEventListener("input", () => {
      savedState.nameText = name.value;
    });
    row.append(name, savedButton(SAVED.saveLabel,
      async () => {
        const ok = await savedRpc(RPCS.saveSavedSearch, {
          p_name: name.value.trim() || raw,
          p_query: raw, p_scope: scopeId },
          SAVED.savedLine, SAVED.saveFailed);
        if (ok) savedState.nameText = "";
        updateResults();
      }));
    nodes.push(row);
    if (savedState.message)
      nodes.push(plainLine(savedState.message));
    return nodes;
  }
  nodes.push(groupHeading(SAVED.title));
  if (!sessionKnown || savedState.loading) {
    nodes.push(plainLine(SAVED.loading));
    return nodes;
  }
  if (!sessionUserId) {
    nodes.push(plainLine(SAVED.signedOut));
    return nodes;
  }
  if (savedState.failed) {
    nodes.push(plainLine(SAVED.failed));
    return nodes;
  }
  if (!savedState.items.length)
    nodes.push(plainLine(SAVED.empty));
  savedState.items.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "cmdk-saved-row";
    if (savedState.renamingId === item.id) {
      const name = document.createElement("input");
      name.className = "cmdk-saved-input";
      name.maxLength = SAVED.nameMax;
      name.value = item.name;
      name.setAttribute("aria-label", SAVED.nameLabel);
      row.append(name,
        savedButton(SAVED.renameSave, async () => {
          savedState.renamingId = null;
          await savedRpc(RPCS.renameSavedSearch, {
            p_id: item.id, p_name: name.value.trim() },
            SAVED.renamedLine, SAVED.renameFailed);
          updateResults();
        }),
        savedButton(SAVED.renameCancel, () => {
          savedState.renamingId = null;
          updateResults();
        }));
      nodes.push(row);
      return;
    }
    const run = document.createElement("button");
    run.type = "button";
    run.className = "cmdk-saved-run";
    const strong = document.createElement("strong");
    strong.textContent = item.name;
    const small = document.createElement("small");
    small.textContent = SAVED.detailLine
      .replace("{query}", item.query)
      .replace("{scope}", scopeLabel(item.scope));
    run.append(strong, small);
    run.setAttribute("aria-label",
      `${SAVED.runLabel} ${item.name}`);
    run.addEventListener("click", () => {
      scopeId = SCOPE_IDS.includes(item.scope)
        ? item.scope : "all";
      if (scopeEl) scopeEl.value = scopeId;
      inputEl.value = item.query;
      rememberSearch(item.query);
      void loadSupabase().then((supabase) => supabase?.rpc(
        RPCS.recordSavedSearchRun, { p_id: item.id }))
        .then(() => {}, () => {});
      updateResults();
      schedulePersonalSearch();
      inputEl.focus();
    });
    row.append(run,
      savedButton("\u2191", async () => {
        savedState.items = moveSavedItem(
          savedState.items, item.id, -1);
        updateResults();
        await savedRpc(RPCS.moveSavedSearch, {
          p_id: item.id, p_direction: -1 },
          "", SAVED.moveFailed);
        updateResults();
      }, `${SAVED.upLabel} ${item.name}`),
      savedButton("\u2193", async () => {
        savedState.items = moveSavedItem(
          savedState.items, item.id, 1);
        updateResults();
        await savedRpc(RPCS.moveSavedSearch, {
          p_id: item.id, p_direction: 1 },
          "", SAVED.moveFailed);
        updateResults();
      }, `${SAVED.downLabel} ${item.name}`),
      savedButton(SAVED.renameLabel, () => {
        savedState.renamingId = item.id;
        updateResults();
      }),
      savedButton(SAVED.deleteLabel, async () => {
        await savedRpc(RPCS.deleteSavedSearch,
          { p_id: item.id },
          SAVED.deletedLine, SAVED.deleteFailed);
        updateResults();
      }));
    if (index === 0) run.dataset.firstSaved = "1";
    nodes.push(row);
  });
  const codes = document.createElement("div");
  codes.className = "cmdk-saved-codes";
  const area = document.createElement("textarea");
  area.className = "cmdk-saved-input";
  area.rows = SAVED.importRows;
  area.placeholder = SAVED.importPlaceholder;
  area.setAttribute("aria-label", SAVED.importLabel);
  area.value = savedState.importText;
  area.addEventListener("input", () => {
    savedState.importText = area.value;
  });
  const actions = document.createElement("div");
  actions.className = "cmdk-saved-row";
  actions.append(
    savedButton(SAVED.exportLabel, async () => {
      try {
        await navigator.clipboard.writeText(
          savedState.items.map(encodeSavedSearchCode)
            .join("\n"));
        savedState.message = SAVED.exported;
        void loadSupabase().then((supabase) =>
          supabase?.rpc(RPCS.recordSavedSearchExport, {
            p_lines: savedState.items.length }))
          .then(() => {}, () => {});
      } catch {
        savedState.message = SAVED.exportFailed;
      }
      updateResults();
    }),
    savedButton(SAVED.importButton, async () => {
      const lines = area.value.split("\n")
        .map((line) => line.trim()).filter(Boolean);
      if (!lines.length) {
        savedState.message = SAVED.importEmpty;
        updateResults();
        return;
      }
      const parsed = lines.map((line) =>
        parseSavedSearchCode(line, SCOPE_IDS));
      const valid = parsed.filter(Boolean);
      const supabase = await loadSupabase();
      const { data, error } = supabase
        ? await supabase.rpc(RPCS.importSavedSearches,
            { p_items: valid })
        : { data: null, error: true };
      if (error || !data || data.ok === false) {
        savedState.message = SAVED.importFailed;
      } else {
        savedState.message = SAVED.importedLine
          .replace("{imported}", String(data.imported ?? 0))
          .replace("{skipped}", String(
            (lines.length - valid.length)
            + (data.skipped ?? 0)));
        savedState.importText = "";
      }
      await loadSavedSearches();
      updateResults();
    }));
  if (savedState.cleanupEnabled && SAVED_CLEANUP.label
      && savedState.items.length) {
    actions.append(savedButton(SAVED_CLEANUP.label,
      async () => {
        const supabase = await loadSupabase();
        const { data, error } = supabase
          ? await supabase.rpc(RPCS.dedupeSavedSearches)
          : { data: null, error: true };
        if (error || !data || data.ok === false) {
          savedState.message = SAVED_CLEANUP.failed;
        } else if (data.removed > 0) {
          savedState.message = SAVED_CLEANUP.removedLine
            .replace("{removed}", String(data.removed));
        } else {
          savedState.message = SAVED_CLEANUP.noneLine;
        }
        await loadSavedSearches();
        updateResults();
      }));
  }
  codes.append(area, actions);
  nodes.push(codes);
  if (savedState.message)
    nodes.push(plainLine(savedState.message));
  return nodes;
}

function ensureModal() {
  if (modal) return;
  modal = document.createElement("div");
  modal.className = "cmdk-modal";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="cmdk-dialog" role="dialog" aria-modal="true">
      <div class="cmdk-input-row">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
        <input class="cmdk-input" type="search">
        <button type="button" class="cmdk-close"></button>
      </div>
      <div class="cmdk-scope-row" hidden>
        <select class="cmdk-scope-select"></select>
      </div>
      <div class="cmdk-results"></div>
    </div>
  `;
  modal.querySelector(".cmdk-dialog")
    .setAttribute("aria-label", COPY.dialogLabel);
  document.body.append(modal);
  inputEl = modal.querySelector(".cmdk-input");
  inputEl.placeholder = COPY.placeholder;
  inputEl.setAttribute("aria-label", COPY.inputLabel);
  resultsEl = modal.querySelector(".cmdk-results");
  scopeEl = modal.querySelector(".cmdk-scope-select");
  scopeEl.setAttribute("aria-label", SAVED.scopeLabel);
  SCOPES.forEach((scope) => {
    const option = document.createElement("option");
    option.value = scope.id;
    option.textContent = scope.label;
    scopeEl.append(option);
  });
  scopeEl.value = scopeId;
  scopeEl.addEventListener("change", () => {
    scopeId = scopeEl.value;
    updateResults();
    inputEl.focus();
  });
  const closeBtn = modal.querySelector(".cmdk-close");
  closeBtn.textContent = COPY.closeLabel;

  modal.addEventListener("click", (event) => {
    if (event.target === modal) closePalette();
  });
  closeBtn.addEventListener("click", closePalette);
  inputEl.addEventListener("input", () => {
    updateResults();
    schedulePersonalSearch();
    scheduleFeatureRecord(inputEl.value.trim());
  });
  inputEl.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      activeIndex = Math.min(currentResults.length - 1, activeIndex + 1);
      highlightSelected();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      activeIndex = Math.max(0, activeIndex - 1);
      highlightSelected();
    } else if (event.key === "Enter" && currentResults[activeIndex]) {
      event.preventDefault();
      rememberSearch(inputEl.value);
      if (currentResults[activeIndex].feature) {
        recordFeature("open");
        recordFeatureSearchOpen(currentResults[activeIndex]);
        recordShortcutOpen(currentResults[activeIndex]);
      }
      window.location.href = currentResults[activeIndex].href;
    }
  });
}

function highlightSelected() {
  resultsEl?.querySelectorAll(".cmdk-item").forEach((el, index) => {
    el.classList.toggle("is-selected", index === activeIndex);
    if (index === activeIndex)
      el.scrollIntoView({ block: "nearest" });
  });
}

function resultLink(item) {
  const link = document.createElement("a");
  link.className = "cmdk-item";
  link.href = item.href;
  if (/^https?:\/\//i.test(item.href)) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  const left = document.createElement("div");
  left.className = "cmdk-item-left";
  const copy = document.createElement("div");
  copy.className = "cmdk-item-copy";
  const strong = document.createElement("strong");
  strong.textContent = item.title;
  const small = document.createElement("small");
  small.textContent = item.subtitle ?? "";
  copy.append(strong, small);
  left.append(copy);
  const badge = document.createElement("span");
  badge.className = "cmdk-kind";
  badge.textContent = item.kind;
  link.append(left, badge);
  link.addEventListener("click", () => {
    rememberSearch(inputEl.value);
    if (item.feature) {
      recordFeature("open");
      recordFeatureSearchOpen(item);
      recordShortcutOpen(item);
    }
  });
  return link;
}

function groupHeading(text, extra = null) {
  const row = document.createElement("div");
  row.className = "cmdk-group";
  const label = document.createElement("span");
  label.textContent = text;
  row.append(label);
  if (extra) row.append(extra);
  return row;
}

function plainLine(text) {
  const p = document.createElement("p");
  p.className = "cmdk-status";
  p.textContent = text;
  return p;
}

function updateResults() {
  const scopeRow = modal?.querySelector(".cmdk-scope-row");
  if (scopeRow) scopeRow.hidden = !savedState.enabled;
  const raw = inputEl.value.trim();
  const q = raw.toLowerCase();
  const hiddenSet = hiddenSectionSet();
  const staticMatches = (scopeId === "all"
    || scopeId === "sections")
    ? STATIC_ITEMS.filter((item) => {
    if (item.key && hiddenSet.has(item.key)) return false;
    return !q || `${item.title} ${item.subtitle} ${item.kind}`
      .toLowerCase().includes(q);
    }) : [];

  const nodes = [];
  currentResults = [];

  if (q.length >= COPY.minChars)
    nodes.push(...savedPanelNodes(raw));
  if (!q) {
    nodes.push(...savedPanelNodes(""));
    const recents = readRecents();
    if (recents.length) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "cmdk-clear";
      clear.textContent = COPY.clearRecents;
      clear.addEventListener("click", () => {
        writeRecents([]);
        updateResults();
        inputEl.focus();
      });
      nodes.push(groupHeading(COPY.recentTitle, clear));
      recents.forEach((recent) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cmdk-item cmdk-recent";
        const left = document.createElement("div");
        left.className = "cmdk-item-left";
        const copy = document.createElement("div");
        copy.className = "cmdk-item-copy";
        const strong = document.createElement("strong");
        strong.textContent = recent;
        copy.append(strong);
        left.append(copy);
        button.append(left);
        button.addEventListener("click", () => {
          inputEl.value = recent;
          updateResults();
          schedulePersonalSearch();
          inputEl.focus();
        });
        nodes.push(button);
      });
    }
  }

  if (staticMatches.length) {
    if (q || nodes.length) nodes.push(groupHeading(COPY.sectionsTitle));
    staticMatches.forEach((item) => {
      currentResults.push(item);
      nodes.push(resultLink(item));
    });
  }

  if (featureState.enabled && (scopeId === "all"
      || scopeId === "features")) {
    searchFeatureGroups(FEATURE_SECTIONS, raw, hiddenSet)
      .forEach(({ entry, features }) => {
        nodes.push(groupHeading(FEATURES.groupTitle
          .replace("{section}", entry.label)));
        features.forEach((feature) => {
          const result = { title: feature,
            subtitle: FEATURES.openLabel
              .replace("{section}", entry.label),
            kind: FEATURES.kind, href: entry.path,
            feature: true, section: entry.id,
            featureName: feature };
          currentResults.push(result);
          nodes.push(resultLink(result));
        });
      });
  }

  const personal = personalState;
  if (q.length >= COPY.minChars && personal.enabled
      && personal.query === raw) {
    personal.groups.forEach((group) => {
      if (scopeId !== "all" && scopeId !== group.id) return;
      const meta = GROUP_BY_ID.get(group.id);
      if (!meta || !group.items?.length) return;
      nodes.push(groupHeading(meta.label));
      group.items.forEach((item) => {
        const result = { title: item.title || meta.kind,
          subtitle: [item.date, item.time, item.subtitle]
            .filter(Boolean)
            .join(SEARCH.groupPlans.separator), kind: meta.kind,
          href: item.href && /^https?:\/\//i.test(item.href)
            ? item.href : meta.href };
        currentResults.push(result);
        nodes.push(resultLink(result));
      });
      if (group.items.length < group.total) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "cmdk-more";
        more.textContent = `${COPY.loadMore} · ${COPY.showing
          .replace("{shown}", String(group.items.length))
          .replace("{total}", String(group.total))}`;
        more.addEventListener("click", () =>
          void loadMoreGroup(group.id));
        nodes.push(more);
      }
    });
    if (personal.loading) nodes.push(plainLine(COPY.loading));
    else if (personal.failed) nodes.push(plainLine(COPY.failed));
    else if (personal.groupEnabled && personal.groupFailed)
      nodes.push(plainLine(SEARCH.groupPlans.failed));
  } else if (q.length >= COPY.minChars && personal.enabled
      && personal.loading) {
    nodes.push(plainLine(COPY.loading));
  }

  if (!currentResults.length && !nodes.length) {
    resultsEl.innerHTML = "";
    resultsEl.append(plainLine(
      COPY.empty.replace("{query}", raw)));
    activeIndex = 0;
    return;
  }
  if (q && !currentResults.length
      && !(personal.loading && personal.query === raw)
      && !personal.failed) {
    nodes.push(plainLine(COPY.empty.replace("{query}", raw)));
  }
  activeIndex = Math.min(activeIndex,
    Math.max(0, currentResults.length - 1));
  resultsEl.replaceChildren(...nodes);
  highlightSelected();
}

function schedulePersonalSearch() {
  window.clearTimeout(debounceTimer);
  const raw = inputEl.value.trim();
  if (raw.length < COPY.minChars) {
    personalState = { ...personalState, query: raw, groups: [],
      loading: false, failed: false, seq: personalState.seq + 1 };
    return;
  }
  personalState = { ...personalState, loading: true };
  debounceTimer = window.setTimeout(
    () => void runPersonalSearch(raw), COPY.debounceMs);
}

async function runPersonalSearch(raw) {
  const seq = ++personalState.seq;
  personalState = { ...personalState, query: raw, loading: true,
    failed: false };
  updateResults();
  const supabase = await loadSupabase();
  if (seq !== personalState.seq) return;
  if (!supabase) {
    personalState = { ...personalState, loading: false,
      failed: true, groups: [] };
    updateResults();
    return;
  }
  const { data: sessionData } = await supabase.auth.getSession();
  sessionUserId = sessionData?.session?.user?.id ?? null;
  if (!sessionUserId) {
    personalState = { ...personalState, loading: false,
      groups: [], enabled: false };
    updateResults();
    return;
  }
  const [personalRes, groupRes] = await Promise.all([
    supabase.rpc(RPCS.myPersonalSearch, {
      p_query: raw, p_group: null, p_offset: 0,
      p_limit: COPY.pageSize }),
    supabase.rpc(RPCS.myGroupPlanSearch, {
      p_query: raw, p_group: null, p_offset: 0,
      p_limit: COPY.pageSize }),
  ]);
  if (seq !== personalState.seq) return;
  const { data, error } = personalRes;
  if (error || !data) {
    personalState = { ...personalState, loading: false,
      failed: true, groups: [] };
    updateResults();
    return;
  }
  const groupData = groupRes.error ? null : groupRes.data;
  const groupEnabled = data.enabled !== false
    && groupData?.enabled !== false && !groupRes.error;
  const groupGroups = groupEnabled
    && Array.isArray(groupData?.groups)
    ? groupData.groups.map((group) =>
        ({ ...group, source: "groupPlans" })) : [];
  personalState = { ...personalState, loading: false,
    enabled: data.enabled !== false, groupEnabled,
    groupFailed: Boolean(groupRes.error),
    groups: [...(Array.isArray(data.groups) ? data.groups : []),
      ...groupGroups] };
  updateResults();
  if (personalState.enabled
      && personalState.countedFor !== raw.toLowerCase()) {
    personalState.countedFor = raw.toLowerCase();
    const results = personalState.groups
      .reduce((sum, group) => sum + (group.total ?? 0), 0);
    void supabase.rpc(RPCS.recordPersonalSearch, {
      p_results: results, p_groups: personalState.groups.length })
      .then(() => {}, () => {});
  }
  if (personalState.enabled && personalState.groupEnabled
      && personalState.countedGroupFor !== raw.toLowerCase()) {
    personalState.countedGroupFor = raw.toLowerCase();
    const own = personalState.groups
      .filter((group) => group.source === "groupPlans");
    void supabase.rpc(RPCS.recordGroupPlanSearch, {
      p_results: own.reduce(
        (sum, group) => sum + (group.total ?? 0), 0),
      p_groups: own.length }).then(() => {}, () => {});
  }
}

async function loadMoreGroup(groupId) {
  const raw = inputEl.value.trim();
  const group = personalState.groups.find((g) => g.id === groupId);
  if (!group || personalState.query !== raw) return;
  const supabase = await loadSupabase();
  if (!supabase) return;
  const { data, error } = await supabase.rpc(
    group.source === "groupPlans"
      ? RPCS.myGroupPlanSearch : RPCS.myPersonalSearch, {
    p_query: raw, p_group: groupId,
    p_offset: group.items.length, p_limit: COPY.pageSize });
  if (error || !data || personalState.query !== raw) return;
  const next = (data.groups ?? []).find((g) => g.id === groupId);
  if (!next) return;
  group.items = [...group.items, ...(next.items ?? [])];
  group.total = next.total ?? group.total;
  updateResults();
}

export function openCommandPalette() {
  ensureModal();
  modal.hidden = false;
  inputEl.value = "";
  activeIndex = 0;
  personalState = { query: "", groups: [], loading: false,
    failed: false, enabled: true, seq: personalState.seq + 1,
    countedFor: "", groupEnabled: true, groupFailed: false,
    countedGroupFor: "" };
  featureState = { ...featureState, countedFor: "" };
  scopeId = "all";
  if (scopeEl) scopeEl.value = scopeId;
  savedState = { ...savedState, message: "",
    renamingId: null, nameText: "", importText: "" };
  void refreshFeatureToggle();
  void loadSavedSearches();
  window.clearInterval(savedTimer);
  savedTimer = window.setInterval(() => {
    if (modal && !modal.hidden
        && document.visibilityState === "visible")
      void loadSavedSearches();
  }, SAVED.refreshMs);
  updateResults();
  // Know whose recents to show without blocking the palette.
  void loadSupabase().then(async (supabase) => {
    if (!supabase) return;
    const { data } = await supabase.auth.getSession();
    const id = data?.session?.user?.id ?? null;
    sessionKnown = true;
    if (id !== sessionUserId) {
      sessionUserId = id;
      if (!inputEl.value.trim()) updateResults();
    }
  });
  window.setTimeout(() => inputEl.focus(), TIMEOUTS.commandPaletteFocusMs);
}

function closePalette() {
  if (modal) modal.hidden = true;
  window.clearInterval(savedTimer);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible"
      && modal && !modal.hidden)
    void loadSavedSearches();
});

document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (modal && !modal.hidden) closePalette();
    else openCommandPalette();
  } else if (event.key === "/" && !isTyping) {
    event.preventDefault();
    openCommandPalette();
  } else if (event.key === "Escape" && modal && !modal.hidden) {
    closePalette();
  }
});
