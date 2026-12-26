// People saved portfolio searches (v681 BIG):
// your own saved searches only -- a keyword
// plus an optional skill category from the
// central portfolio skill categories (or all
// categories). On open, each saved search
// shows a plain line naming the visible
// opted-in portfolios that match (keyword in
// the @username, headline or skills; a chosen
// category needs a skill in it), worked out
// on the server with the portfolio visibility
// rules exactly: signed-in, owner turned
// visibility on, blocked pairs either way
// and yourself never show, and nothing
// beyond @username, headline and skills as
// the portfolio shows them. Nothing about a
// match is stored and no alerts are sent.
// Edit or delete your own, and search your
// own saved searches, with a plain All plus
// each central skill category in your own
// saved searches as a category filter (v682
// SMALL; any-category searches only under
// All, central category order). Nobody else
// sees them;
// no counts are shown. Copy and limits
// central in PEOPLE.portfolio.savedSearches,
// categories and the skill line central in
// PEOPLE.portfolio. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const PF = PEOPLE.portfolio ?? {};
const SS = PF.savedSearches ?? {};
const CATEGORIES = PF.skillCategories ?? [];
const panel = document.querySelector(
  "#peopleSavedPortfolioSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload,
  // skills grouped in the central category
  // order with the portfolio's own skill line.
  function portfolioSavedOwnMatches(saved, query,
      allCategories) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      saved?.category
        ? saved.category : (allCategories ?? "")]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function portfolioSavedCategoryFilterOptions(
      items, allLabel, allValue, categories) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.category ?? ""))
      .filter(Boolean));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(categories ?? [])
        .filter((category) => present.has(category))
        .map((category) => [category, category])];
  }
  function portfolioSavedCategoryFilterMatches(
      item, filter, allValue) {
    const key = String(filter ?? "").trim();
    if (!key || key === String(allValue ?? "all"))
      return true;
    return String(item?.category ?? "") === key;
  }
  function portfolioSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function portfolioSavedMatchLines(matches, lines,
      categories, skillLine) {
    return (matches ?? []).map((item) => {
      const skills = item?.skills ?? [];
      const ordered = [...(categories ?? []),
        ...skills.map((skill) => skill?.category)
          .filter((category) => category
            && !(categories ?? []).includes(category))];
      const groups = [...new Set(ordered)]
        .map((category) => {
          const tags = skills
            .filter((skill) =>
              skill?.category === category)
            .map((skill) => skill?.tag)
            .filter(Boolean);
          return tags.length
            ? fill(skillLine, { category,
                tags: tags.join(lines.tagJoin ?? " · ") })
            : "";
        })
        .filter(Boolean);
      return fill(lines.matchName, {
        username: item?.username ?? "",
        headline: item?.headline
          ? fill(lines.headlinePart,
              { headline: item.headline }) : "",
        skills: groups.length
          ? fill(lines.skillsPart, {
              skills: groups.join(
                lines.skillsJoin ?? "; ") }) : "",
      });
    });
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let categoryFilter = SS.categoryFilter?.allValue ?? "all";
  let categoryFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "people-profile-line") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "people-profile-close";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "people-profile-line";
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
    return { keyword: "", category: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.category
          && !CATEGORIES.includes(draft.category))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePeoplePortfolioSavedSearch, {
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
    const form = document.createElement("div");
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.className = "people-recent-search";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label",
      SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const category = document.createElement("select");
    category.className = "people-recent-search";
    category.setAttribute("aria-label",
      SS.categoryLabel ?? "");
    for (const [optionValue, optionLabel]
        of [["", SS.allCategories],
          ...CATEGORIES.map((name) => [name, name])]) {
      const el = document.createElement("option");
      el.value = optionValue;
      el.textContent = optionLabel ?? "";
      category.append(el);
    }
    category.value = CATEGORIES.includes(draft.category)
      ? draft.category : "";
    category.addEventListener("change", () => {
      draft.category = category.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.categoryLabel, category));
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
      category: item.category
        ? item.category : SS.allCategories })));
    if (enabled && parentEnabled) {
      const matches = portfolioSavedMatchLines(
        item.matches, SS, CATEGORIES, PF.skillLine);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = note("");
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
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePeoplePortfolioSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "people-profile-title"),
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
    if (messageText) {
      const status = note(messageText);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.portfolioOff));
      searchQuery = "";
      categoryFilter = SS.categoryFilter?.allValue ?? "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "people-recent-search";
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
      panel.append(field(SS.searchLabel, search));
      const CF = SS.categoryFilter ?? {};
      const allValue = CF.allValue ?? "all";
      if (categoryFilterEnabled) {
        const options =
          portfolioSavedCategoryFilterOptions(
            items, CF.allLabel, allValue, CATEGORIES);
        if (!options.some(([value]) =>
            value === categoryFilter)) {
          categoryFilter = allValue;
        }
        const row = note("");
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
                .recordPeoplePortfolioSavedSearchCategoryFilter) {
              void supabase.rpc(RPCS
                .recordPeoplePortfolioSavedSearchCategoryFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === categoryFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        categoryFilter = allValue;
      }
    }
    const visible = portfolioSavedSortItems(
      items.filter((item) =>
        portfolioSavedCategoryFilterMatches(item,
          enabled && parentEnabled
            && categoryFilterEnabled
            ? categoryFilter
            : (SS.categoryFilter?.allValue ?? "all"),
          SS.categoryFilter?.allValue ?? "all")
        && portfolioSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          SS.allCategories)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled
            && categoryFilterEnabled
            && categoryFilter !== String(
              SS.categoryFilter?.allValue ?? "all")
            ? (SS.categoryFilter?.empty ?? SS.emptySearch)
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
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } = await supabase.rpc(
        RPCS.myPeoplePortfolioSavedSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextCategoryFilter =
        result?.categoryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextCategoryFilter, next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      categoryFilterEnabled = nextCategoryFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !categoryFilterEnabled) {
        categoryFilter = SS.categoryFilter?.allValue ?? "all";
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
      const base = CHANNELS
        ?.peoplePortfolioSavedSearchesLive
        || "people-portfolio-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.peoplePortfolioSavedSearches,
          TABLES.profilePortfolios,
          TABLES.profilePortfolioSkills]) {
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
