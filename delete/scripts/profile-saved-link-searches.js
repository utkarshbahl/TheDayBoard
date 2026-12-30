// Profile saved link searches (v646 BIG,
 // category filter v647 SMALL): your own
// saved searches only -- a keyword plus All
// categories or one central category. On open, each
// saved search shows a plain line naming your own
// links that match: portfolio project links plus
// your own saved links vault (title, validated
// http/https link, central category); tap a match
// to open it. Nothing about a match is stored and
// no alerts are sent. Edit or delete your own
// searches and vault links, and search your own.
// Nobody else sees them; no counts are shown. Copy
// and limits central in PROFILE.savedLinkSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, PROFILE }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = PROFILE.savedLinkSearches ?? {};
const panel = document.querySelector(
  "#profileSavedLinkSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // category label, own-search matching, sort, link
  // validation, and the own links a saved search
  // matches (keyword in title, link or category
  // label, kept to the saved category when picked).
  function profileLinkCategoryLabel(category,
      categories) {
    return (categories ?? []).find(
      ([value]) => value === category)?.[1]
      ?? category ?? "";
  }
  function profileLinkValidUrl(value, maxLength) {
    const url = String(value ?? "").trim();
    if (!url || url.length > (maxLength ?? 300)) {
      return false;
    }
    try {
      const parsed = new URL(url);
      return parsed.protocol === "http:"
        || parsed.protocol === "https:";
    } catch { return false; }
  }
  function profileLinkOwnMatches(item, query,
      categories) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [item?.keyword, item?.title, item?.url,
      profileLinkCategoryLabel(item?.category,
        categories)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function profileLinkSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? a.title ?? "")
        .localeCompare(String(b.keyword ?? b.title ?? "")));
  }
  function profileLinkMatches(saved, links, categories,
      allValue) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    const scope = saved?.category ?? allValue;
    return (links ?? []).filter((link) =>
      (scope === allValue || link?.category === scope)
      && [link?.title, link?.url,
        profileLinkCategoryLabel(link?.category,
          categories)]
        .some((value) => String(value ?? "")
          .toLowerCase().includes(key)));
  }

  function profileLinkCategoryOptions(items,
      categories, allValue, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.category));
    return [[allValue, allLabel ?? "All"],
      ...(categories ?? []).filter(([value]) =>
        value !== allValue && present.has(value))];
  }
  function profileLinkCategoryMatches(item, filter,
      allValue) {
    return !filter || filter === allValue
      || item?.category === filter;
  }

  let items = [];
  let links = [];
  let portfolioLinks = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let categoryFilter = SS.allCategoriesValue;
  let categoryFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  let editingLinkId = null;
  let linkDraft = null;
  const busy = new Set();
  const categories = () => SS.categories ?? [];
  const linkCategories = () => categories().filter(
    ([value]) => value !== SS.allCategoriesValue);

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
  const categorySelect = (options, value, onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label",
      SS.categoryLabel ?? "");
    for (const [optionValue, label] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = label;
      option.selected = value === optionValue;
      select.append(option);
    }
    select.addEventListener("change", () => {
      onChange(select.value);
    });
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
    return { keyword: "",
      category: SS.allCategoriesValue };
  }
  function freshLinkDraft() {
    return { title: "", url: "",
      category: linkCategories()[0]?.[0] ?? "other" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !categories().some(([value]) =>
          value === draft.category)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveProfileSavedLinkSearch, {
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

  async function saveLink() {
    const title = linkDraft.title.trim();
    const url = linkDraft.url.trim();
    if (title.length < (SS.titleMinLength ?? 1)
        || title.length > (SS.titleMaxLength ?? 90)
        || !profileLinkValidUrl(url, SS.urlMaxLength)
        || !linkCategories().some(([value]) =>
          value === linkDraft.category)) {
      messageText = SS.linkAddFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingLinkId;
    const ok = await runAction("saveLink",
      RPCS.saveProfileSavedLink, {
        p_id: editingLinkId,
        p_title: title,
        p_url: url,
        p_category: linkDraft.category,
      }, wasEditing ? SS.linkSaved : SS.linkAdded,
      SS.linkAddFailed);
    if (ok) {
      editingLinkId = null;
      linkDraft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = document.createElement("div");
    form.className = "bus-planner-controls";
    form.append(
      field(SS.keywordLabel, textInput(draft.keyword,
        SS.keywordPlaceholder, SS.keywordMaxLength,
        SS.keywordLabel, (value) => {
          draft.keyword = value;
        })),
      field(SS.categoryLabel, categorySelect(
        categories(), draft.category, (value) => {
          draft.category = value;
        })));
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

  function renderLinkForm() {
    if (!linkDraft) linkDraft = freshLinkDraft();
    const form = document.createElement("div");
    form.className = "bus-planner-controls";
    form.append(
      field(SS.linkTitleLabel, textInput(linkDraft.title,
        SS.linkTitlePlaceholder, SS.titleMaxLength,
        SS.linkTitleLabel, (value) => {
          linkDraft.title = value;
        })),
      field(SS.linkUrlLabel, textInput(linkDraft.url,
        SS.linkUrlPlaceholder, SS.urlMaxLength,
        SS.linkUrlLabel, (value) => {
          linkDraft.url = value;
        }, "url")),
      field(SS.categoryLabel, categorySelect(
        linkCategories(), linkDraft.category, (value) => {
          linkDraft.category = value;
        })));
    const actions = note("");
    actions.append(btn(editingLinkId ? SS.linkSaveLabel
      : SS.linkAddLabel,
      () => void saveLink(), busy.has("saveLink")));
    if (editingLinkId) {
      actions.append(document.createTextNode(" "),
        btn(SS.cancelEditLabel, () => {
          editingLinkId = null;
          linkDraft = null;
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
      category: profileLinkCategoryLabel(item.category,
        categories()) })));
    if (enabled) {
      const matches = profileLinkMatches(item,
        [...portfolioLinks, ...links], categories(),
        SS.allCategoriesValue);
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
          link.href = match.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = fill(SS.matchItemLine, {
            title: match.title,
            category: profileLinkCategoryLabel(
              match.category, categories()) });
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
          category: item.category
            ?? freshDraft().category,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteProfileSavedLinkSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function renderLink(link) {
    const wrap = document.createElement("div");
    const line = note("");
    const anchor = document.createElement("a");
    anchor.className = "home-day-summary-link";
    anchor.href = link.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = fill(SS.linkLine, {
      title: link.title ?? "",
      category: profileLinkCategoryLabel(link.category,
        categories()) });
    line.append(anchor);
    wrap.append(line);
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingLinkId = link.id;
        linkDraft = {
          title: link.title ?? "",
          url: link.url ?? "",
          category: link.category
            ?? freshLinkDraft().category,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`deleteLink:${link.id}`,
        RPCS.deleteProfileSavedLink,
        { p_id: link.id }, SS.linkDeleted,
        SS.linkDeleteFailed);
    }, busy.has(`deleteLink:${link.id}`)));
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
    if (failed && !items.length && !links.length) {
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
      categoryFilter = SS.allCategoriesValue;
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
      const row = document.createElement("div");
      row.className = "bus-planner-controls";
      row.append(field(SS.searchLabel, search));
      panel.append(row);
      const CF = SS.categoryFilter ?? {};
      if (categoryFilterEnabled) {
        const options = profileLinkCategoryOptions(
          items, categories(), SS.allCategoriesValue,
          CF.allLabel);
        if (!options.some(([value]) =>
            value === categoryFilter)) {
          categoryFilter = SS.allCategoriesValue;
        }
        const filterRow = note("");
        const name = document.createElement("span");
        name.textContent = CF.label ?? "";
        filterRow.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === categoryFilter
            ? `${label} \u2713` : label, () => {
            if (categoryFilter === value) return;
            categoryFilter = value;
            render();
            if (RPCS
                .recordProfileSavedLinkSearchCategoryFilter) {
              void supabase.rpc(RPCS
                .recordProfileSavedLinkSearchCategoryFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === categoryFilter));
          filterRow.append(
            document.createTextNode(" "), chip);
        }
        panel.append(filterRow);
      } else {
        categoryFilter = SS.allCategoriesValue;
      }
    }
    const visible = profileLinkSortItems(
      items.filter((item) =>
        profileLinkCategoryMatches(item,
          enabled && categoryFilterEnabled
            ? categoryFilter : SS.allCategoriesValue,
          SS.allCategoriesValue)
        && profileLinkOwnMatches(item,
          enabled ? searchQuery : "", categories())));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && categoryFilterEnabled
            && categoryFilter !== SS.allCategoriesValue
            ? (SS.categoryFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
    } else {
      for (const item of visible) {
        panel.append(renderItem(item));
      }
    }
    panel.append(note(SS.linksTitle, "bus-planner-title"),
      note(SS.linksHint));
    if (enabled) {
      if (editingLinkId) {
        panel.append(note(SS.linkEditingLine));
      }
      panel.append(renderLinkForm());
    }
    const visibleLinks = profileLinkSortItems(
      links.filter((link) => profileLinkOwnMatches(
        link, enabled ? searchQuery : "", categories())));
    if (!visibleLinks.length) {
      panel.append(note(links.length
        ? SS.emptySearch : SS.linksEmpty));
    } else {
      for (const link of visibleLinks) {
        panel.append(renderLink(link));
      }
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
          RPCS.myProfileSavedLinkSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextLinks = Array.isArray(result?.links)
        ? result.links : [];
      const nextPortfolio = Array.isArray(
        result?.portfolioLinks)
        ? result.portfolioLinks : [];
      const nextEnabled = result?.enabled !== false;
      const nextCategoryFilterEnabled =
        result?.categoryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextCategoryFilterEnabled,
          next, nextLinks, nextPortfolio]);
      enabled = nextEnabled;
      categoryFilterEnabled = nextCategoryFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !categoryFilterEnabled) {
        categoryFilter = SS.allCategoriesValue;
      }
      items = next;
      links = nextLinks;
      portfolioLinks = nextPortfolio;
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
      const base = CHANNELS?.profileSavedLinkSearchesLive
        || "profile-saved-link-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [TABLES.profileSavedLinkSearches,
          TABLES.profileSavedLinks]) {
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
