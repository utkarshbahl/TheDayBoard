import { supabase } from "./supabase.js";
import { ABOUT, APP_DOWNLOAD, HOME, RPCS, SITE_SETTING_KEYS, TABLES } from "./config.js";
import { FEATURE_SECTIONS } from "./site-sections.js";

// Every section explained inside the one About bubble, straight from the
// central registry so a new section only needs its `about` line there.
// v565 BIG: the feature directory deepens that list — each section's
// plain feature list (registry `features`, incl. group plans and
// clubs), search + section filter, every feature linking into its
// section. Feature names only, never counts. Toggle off (or a failed
// settings read that says off) keeps the plain section list below.
const directory = ABOUT.featureDirectory;
const sectionsHost = document.getElementById("aboutSections");
const toolsHost = document.getElementById("aboutFeatureTools");
const entries = FEATURE_SECTIONS;

// Pure filter (unit-tested by extraction): query matches a feature
// name, or the section label/about (then all its features show);
// sectionId "all" or one section. Returns [{entry, features}].
function filterAboutFeatures(list, query, sectionId) {
  const q = String(query ?? "").trim().toLowerCase();
  return list
    .filter((entry) => sectionId === "all" || entry.id === sectionId)
    .map((entry) => {
      if (!q) return { entry, features: entry.features };
      const sectionHit = entry.label.toLowerCase().includes(q);
      const features = sectionHit ? entry.features
        : entry.features.filter((name) =>
            name.toLowerCase().includes(q));
      return { entry, features };
    })
    .filter(({ entry, features }) => !q || features.length
      || entry.label.toLowerCase().includes(q));
}

// Pure copy text (unit-tested by extraction): heading, then
// each shown section with its shown features, plain lines.
function buildAboutFeatureCopyText(results, copy) {
  const blocks = results
    .filter(({ features }) => features.length)
    .map(({ entry, features }) => [
      copy.sectionLine.replace("{section}", entry.label),
      ...features.map((feature) =>
        copy.featureLine.replace("{feature}", feature)),
    ].join(copy.lineJoin));
  return [copy.heading, ...blocks].join(copy.sectionJoin);
}

function record(action) {
  void supabase.rpc(RPCS.recordAboutFeatureDirectory,
    { p_action: action }).then(() => {}, () => {});
}

function renderPlain() {
  sectionsHost.replaceChildren();
  for (const entry of entries) {
    const row = document.createElement("a");
    row.className = "about-section-row";
    row.href = entry.path;
    if (entry.visibilityKey) row.dataset.feature = entry.visibilityKey;
    const name = document.createElement("strong");
    name.textContent = entry.label;
    const text = document.createElement("span");
    text.textContent = entry.about;
    row.append(name, text);
    sectionsHost.append(row);
  }
}

// Feature shortcuts (v567 BIG): pin/unpin any directory
// feature; pins + recents show on Home. Signed-in only.
const shortcutsCopy = HOME.featureShortcuts;
function shortcutKey(section, feature) {
  return `${section}|${feature}`;
}
function renderDirectory(copyEnabled = true, shortcuts = null) {
  const title = document.getElementById("aboutSectionsTitle");
  if (title) title.textContent = directory.title;
  let query = "";
  let sectionId = "all";
  let searchTimer = null;
  let lastRecorded = "";
  const intro = document.createElement("p");
  intro.className = "about-feature-intro";
  intro.textContent = directory.intro;
  const searchWrap = document.createElement("div");
  searchWrap.className = "about-feature-search";
  const searchLabel = document.createElement("label");
  searchLabel.htmlFor = "aboutFeatureSearch";
  searchLabel.textContent = directory.searchLabel;
  const search = document.createElement("input");
  search.id = "aboutFeatureSearch";
  search.type = "search";
  search.placeholder = directory.searchPlaceholder;
  search.autocomplete = "off";
  searchWrap.append(searchLabel, search);
  const filterRow = document.createElement("div");
  filterRow.className = "about-feature-filter";
  // Copy features (v566 SMALL): shown features only,
  // clipboard-only, count-only stats, never the text.
  const copy = directory.copy;
  let shownResults = [];
  const copyRow = document.createElement("div");
  copyRow.className = "about-feature-copy";
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "about-plain-btn";
  copyButton.textContent = copy.button;
  const copyStatus = document.createElement("span");
  copyStatus.className = "about-feature-copy-status";
  copyStatus.setAttribute("role", "status");
  copyRow.append(copyButton, copyStatus);
  copyButton.addEventListener("click", async () => {
    const text = buildAboutFeatureCopyText(shownResults, copy);
    const featureCount = shownResults.reduce(
      (sum, { features }) => sum + features.length, 0);
    if (!featureCount) return;
    try {
      await navigator.clipboard.writeText(text);
      copyButton.textContent = copy.copied;
      copyStatus.textContent = "";
      void supabase.rpc(RPCS.recordAboutFeatureCopy, {
        p_lines: text.split(copy.lineJoin).length,
        p_features: featureCount }).then(() => {}, () => {});
      setTimeout(() => {
        copyButton.textContent = copy.button;
      }, copy.resetMs);
    } catch {
      copyStatus.textContent = copy.failed;
    }
  });
  const pinStatus = document.createElement("span");
  pinStatus.className = "about-feature-copy-status";
  pinStatus.setAttribute("role", "status");
  toolsHost.className = "about-feature-tools";
  toolsHost.replaceChildren(intro, searchWrap, filterRow,
    ...(copyEnabled ? [copyRow] : []), pinStatus);

  function renderResults() {
    filterRow.replaceChildren();
    for (const option of [{ id: "all", label: directory.allLabel },
        ...entries]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "about-plain-btn";
      const active = option.id === sectionId;
      button.setAttribute("aria-pressed", String(active));
      button.textContent = option.label
        + (active ? directory.activeSuffix : "");
      button.addEventListener("click", () => {
        if (sectionId === option.id) return;
        sectionId = option.id;
        renderResults();
      });
      filterRow.append(button);
    }
    const results = filterAboutFeatures(entries, query, sectionId);
    shownResults = results;
    copyButton.disabled = !results.some(
      ({ features }) => features.length);
    sectionsHost.replaceChildren();
    if (!results.length) {
      const empty = document.createElement("p");
      empty.className = "about-feature-empty";
      empty.textContent = directory.empty;
      sectionsHost.append(empty);
      return;
    }
    for (const { entry, features } of results) {
      const block = document.createElement("div");
      block.className = "about-section-row";
      if (entry.visibilityKey) {
        block.dataset.feature = entry.visibilityKey;
      }
      const nameLink = document.createElement("a");
      nameLink.className = "about-section-name";
      nameLink.href = entry.path;
      const name = document.createElement("strong");
      name.textContent = entry.label;
      nameLink.append(name);
      nameLink.addEventListener("click", () => record("section"));
      const body = document.createElement("div");
      const text = document.createElement("span");
      text.textContent = entry.about;
      body.append(text);
      if (features.length) {
        const list = document.createElement("ul");
        list.className = "about-feature-list";
        for (const feature of features) {
          const item = document.createElement("li");
          item.className = "about-feature-item";
          const link = document.createElement("a");
          link.className = "about-feature-link";
          link.href = entry.path;
          link.textContent = feature;
          link.addEventListener("click", () => {
            record("feature");
            if (shortcuts?.signedIn && shortcuts.enabled) {
              void supabase.rpc(RPCS.recordFeatureShortcutOpen,
                { p_section: entry.id, p_feature: feature })
                .then(() => {}, () => {});
            }
          });
          item.append(link);
          if (shortcuts?.signedIn && shortcuts.enabled) {
            const key = shortcutKey(entry.id, feature);
            const pinButton = document.createElement("button");
            pinButton.type = "button";
            pinButton.className = "about-plain-btn about-pin-btn";
            const syncPin = () => {
              const pinned = shortcuts.pinned.has(key);
              pinButton.setAttribute("aria-pressed", String(pinned));
              pinButton.textContent = pinned
                ? shortcutsCopy.unpin : shortcutsCopy.pin;
            };
            syncPin();
            pinButton.addEventListener("click", async () => {
              const next = !shortcuts.pinned.has(key);
              pinButton.disabled = true;
              pinStatus.textContent = "";
              const { data, error } = await supabase.rpc(
                RPCS.setFeatureShortcutPin,
                { p_section: entry.id, p_feature: feature,
                  p_pinned: next });
              pinButton.disabled = false;
              if (error || data?.ok === false) {
                pinStatus.textContent = shortcutsCopy.pinFailed;
                return;
              }
              if (next) shortcuts.pinned.add(key);
              else shortcuts.pinned.delete(key);
              syncPin();
            });
            item.append(pinButton);
          }
          list.append(item);
        }
        body.append(list);
      }
      block.append(nameLink, body);
      sectionsHost.append(block);
    }
  }

  search.addEventListener("input", () => {
    query = search.value;
    renderResults();
    const trimmed = query.trim();
    if (trimmed.length < directory.searchMinChars
        || trimmed === lastRecorded) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      lastRecorded = trimmed;
      record("search");
    }, directory.searchRecordDelayMs);
  });
  renderResults();
  record("view");
}

// Plain list first (never a dead page), then upgrade to the
// directory when its toggle is on.
renderPlain();
try {
  const { data } = await supabase.from(TABLES.siteSettings)
    .select("key, value")
    .in("key", [SITE_SETTING_KEYS.aboutFeatureDirectoryEnabled,
      SITE_SETTING_KEYS.aboutFeatureCopyEnabled,
      SITE_SETTING_KEYS.homeFeatureShortcutsEnabled]);
  const settings = new Map(
    (data ?? []).map((row) => [row.key, row.value]));
  if (settings.get(
      SITE_SETTING_KEYS.aboutFeatureDirectoryEnabled) !== "false") {
    let shortcuts = null;
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const signedIn = Boolean(sessionData?.session?.user?.id);
      const enabled = settings.get(
        SITE_SETTING_KEYS.homeFeatureShortcutsEnabled) !== "false";
      shortcuts = { signedIn, enabled, pinned: new Set() };
      if (signedIn && enabled) {
        const { data: mine } = await supabase.rpc(
          RPCS.myFeatureShortcuts, { p_count_view: false });
        if (mine?.enabled === false) shortcuts.enabled = false;
        for (const row of mine?.pinned ?? []) {
          shortcuts.pinned.add(
            shortcutKey(row.section, row.feature));
        }
      }
    } catch { shortcuts = null; }
    renderDirectory(settings.get(
      SITE_SETTING_KEYS.aboutFeatureCopyEnabled) !== "false",
      shortcuts);
  }
} catch {
  renderDirectory();
}

const button = document.getElementById("androidApkButton");
document.getElementById("androidApkNote").textContent = APP_DOWNLOAD.androidNote;
document.getElementById("iphoneNote").textContent = APP_DOWNLOAD.iphoneNote;
document.getElementById("iphoneSteps").innerHTML = APP_DOWNLOAD.iphoneSteps.map((step) => `<li>${step}</li>`).join("");
button.textContent = APP_DOWNLOAD.androidComingSoon;

try {
  const { data } = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.androidApkUrl).maybeSingle();
  const url = String(data?.value || "").trim() || APP_DOWNLOAD.androidUrl;
  if (/^https:\/\/\S+$/i.test(url) || /^\/\S+$/.test(url)) {
    button.href = url;
    button.removeAttribute("aria-disabled");
    button.classList.remove("is-disabled");
    button.textContent = APP_DOWNLOAD.androidReady;
  }
} catch {
  button.href = APP_DOWNLOAD.androidUrl;
  button.removeAttribute("aria-disabled");
  button.classList.remove("is-disabled");
  button.textContent = APP_DOWNLOAD.androidReady;
}
