// People saved skill searches (v659 BIG): your
// own saved searches only -- a keyword plus a
// central skill category (or all categories)
// and a scope (offered or wanted, they can help
// with, or they want to learn). On open, each
// saved search shows a plain line naming the
// matching skill-swap @usernames whose listing
// is active and not blocked either way; paused
// and blocked people never show, nothing about
// a match is stored and no alerts are sent.
// Edit or delete your own, and search your own
// saved searches, with a plain All plus each
// central category in your saved searches as a
// category filter (v660 SMALL). Nobody else sees them; no
// counts are shown. Copy, scopes and limits
// central in PEOPLE.skillSwap.savedSearches,
// categories central in PEOPLE.skillSwap
// .categories. Signed-out hides the panel;
// text renders with textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const SKW = PEOPLE.skillSwap ?? {};
const SS = SKW.savedSearches ?? {};
const CATEGORIES = SKW.categories ?? [];
const SCOPES = SS.scopeOptions ?? [];
const panel = document.querySelector(
  "#peopleSavedSkillSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const scopeLabel = (id) => SCOPES.find(
    (option) => option.id === id)?.label ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // listing matching against a saved search
  // (active only, category and keyword within
  // the scope side), own-search matching, match
  // names and sort.
  function skillSavedMatchesListing(saved, listing) {
    if (listing?.active === false) return false;
    const scope = String(saved?.scope ?? "all");
    const sides = scope === "offer"
      ? [[listing?.offerTags, listing?.offerCategories]]
      : scope === "want"
        ? [[listing?.wantTags, listing?.wantCategories]]
        : [[listing?.offerTags, listing?.offerCategories],
           [listing?.wantTags, listing?.wantCategories]];
    if (saved?.category && saved.category !== "all"
        && !sides.some(([, categories]) =>
          (categories ?? []).includes(saved.category))) {
      return false;
    }
    const key = String(saved?.keyword ?? "").trim()
      .toLowerCase().replace(/^@/, "");
    if (!key) return false;
    return [listing?.username, listing?.availability,
      listing?.note,
      ...sides.flatMap(([tags, categories]) =>
        [...(tags ?? []), ...(categories ?? [])])]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function skillSavedMatchNames(saved, listings) {
    return (listings ?? [])
      .filter((listing) =>
        skillSavedMatchesListing(saved, listing))
      .map((listing) => String(listing?.username ?? ""))
      .filter(Boolean);
  }
  function skillSavedOwnMatches(saved, query,
      allLabel, labelForScope) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const categoryLabel = saved?.category === "all"
      ? (allLabel ?? "") : (saved?.category ?? "");
    return [saved?.keyword, categoryLabel,
      saved?.scope,
      labelForScope ? labelForScope(saved?.scope) : ""]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function skillSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }

  function skillSavedCategoryMatches(saved, filter,
      allValue) {
    const key = String(filter ?? "").trim();
    return !key || key === (allValue ?? "all")
      || String(saved?.category ?? "") === key;
  }
  function skillSavedCategoryOptions(items, allValue,
      allLabel, categories) {
    const present = new Set((items ?? [])
      .map((item) => String(item?.category ?? "")));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(categories ?? [])
        .filter((category) => present.has(category))
        .map((category) => [category, category])];
  }

  let items = [];
  let listings = [];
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
  const categoryLabel = (category) =>
    category === "all"
      ? (SS.allCategoriesLabel ?? "") : (category ?? "");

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
    return { keyword: "", category: "all",
      scope: SCOPES[0]?.id ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.category !== "all"
          && !CATEGORIES.includes(draft.category))
        || !SCOPES.some((option) =>
          option.id === draft.scope)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePeopleSkillSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_category: draft.category,
        p_scope: draft.scope,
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
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const category = document.createElement("select");
    category.className = "people-recent-search";
    category.setAttribute("aria-label",
      SS.categoryLabel ?? "");
    for (const value of ["all", ...CATEGORIES]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = categoryLabel(value);
      option.selected = draft.category === value;
      category.append(option);
    }
    category.addEventListener("change", () => {
      draft.category = category.value;
    });
    const scope = document.createElement("select");
    scope.className = "people-recent-search";
    scope.setAttribute("aria-label", SS.scopeLabel ?? "");
    for (const option of SCOPES) {
      const el = document.createElement("option");
      el.value = option.id;
      el.textContent = option.label ?? option.id;
      el.selected = draft.scope === option.id;
      scope.append(el);
    }
    scope.addEventListener("change", () => {
      draft.scope = scope.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.categoryLabel, category),
      field(SS.scopeLabel, scope));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel : SS.addLabel,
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
      category: categoryLabel(item.category),
      scope: scopeLabel(item.scope) })));
    if (enabled && parentEnabled) {
      const names = skillSavedMatchNames(item, listings)
        .map((username) => fill(SS.matchName, { username }));
      wrap.append(note(names.length
        ? fill(SS.matchLine, {
            names: names.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          category: item.category ?? "all",
          scope: item.scope ?? SCOPES[0]?.id ?? "all",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePeopleSkillSavedSearch,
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
    if (messageText) panel.append(note(messageText));
    if (!enabled || !parentEnabled
        || !categoryFilterEnabled) {
      categoryFilter = SS.categoryFilter?.allValue ?? "all";
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.skillSwapOff));
      searchQuery = "";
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
      panel.append(field(SS.searchLabel, search));
      const CF = SS.categoryFilter ?? {};
      if (categoryFilterEnabled) {
        const options = skillSavedCategoryOptions(items,
          CF.allValue, CF.allLabel, CATEGORIES);
        if (!options.some(([value]) =>
            value === categoryFilter)) {
          categoryFilter = CF.allValue ?? "all";
        }
        const row = note("");
        for (const [value, label] of options) {
          const chip = btn(label, () => {
            if (categoryFilter === value) return;
            categoryFilter = value;
            void supabase.rpc(RPCS
              .recordPeopleSkillSavedSearchCategoryFilter)
              .catch(() => {});
            render();
          });
          if (categoryFilter === value) {
            chip.setAttribute("aria-pressed", "true");
            chip.style.fontWeight = "700";
          }
          row.append(chip, document.createTextNode(" "));
        }
        panel.append(field(CF.label, row));
      }
    }
    const visible = skillSavedSortItems(items.filter(
      (item) => skillSavedOwnMatches(item,
        enabled && parentEnabled ? searchQuery : "",
        SS.allCategoriesLabel, scopeLabel)
        && skillSavedCategoryMatches(item,
          enabled && parentEnabled
            && categoryFilterEnabled
            ? categoryFilter
            : (SS.categoryFilter?.allValue ?? "all"),
          SS.categoryFilter?.allValue ?? "all")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (categoryFilterEnabled
            && categoryFilter
              !== (SS.categoryFilter?.allValue ?? "all")
            ? (SS.categoryFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) panel.append(renderItem(item));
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
        await supabase.rpc(RPCS.myPeopleSkillSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextListings = Array.isArray(result?.listings)
        ? result.listings : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextFilter =
        result?.categoryFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextFilter, next, nextListings]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      categoryFilterEnabled = nextFilter;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !categoryFilterEnabled) {
        categoryFilter =
          SS.categoryFilter?.allValue ?? "all";
      }
      items = next;
      listings = nextListings;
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
      const base = CHANNELS?.peopleSkillSavedSearchesLive
        || "people-skill-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.peopleSkillSavedSearches,
          TABLES.peopleSkillSwapListings]) {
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
