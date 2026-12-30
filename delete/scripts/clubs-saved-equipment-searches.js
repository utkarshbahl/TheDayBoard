// Clubs saved equipment searches (v684
// BIG): your own saved searches only --
// a keyword plus an optional category
// from the central
// CLUBS.equipment.categories and an
// optional club from the central
// CLUBS.items. On open, each saved
// search shows a plain line naming the
// equipment items you can already see
// in the inventory that match it (item,
// club, category and availability
// exactly as the inventory shows them),
// worked out on the server with the
// inventory visibility rules -- blocked
// pairs' items and other people's
// retired items never appear, and
// borrower @usernames and loan notes
// are never in the payload; nothing
// about a match is stored and no alerts
// are sent. Edit or delete your own,
// and search your own saved searches,
// with a plain All plus each central
// category present in your own saved
// searches as a category filter (v685
// SMALL; any-category searches only
// under All).
// Nobody else sees them; no counts are
// shown. Copy and limits central in
// CLUBS.savedEquipmentSearches.
// Signed-out hides the panel; text
// renders with textContent only.
import { RPCS, TABLES, CHANNELS, CLUBS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = CLUBS.savedEquipmentSearches ?? {};
const EQUIP = CLUBS.equipment ?? {};
const CATEGORIES = EQUIP.categories ?? [];
const clubSlug = (name) => String(name ?? "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "");
const CLUB_OPTIONS = (CLUBS.items ?? [])
  .map((club) => [clubSlug(club?.[1]), club?.[1] ?? ""]);
const anchor = document.querySelector(
  "#clubEquipment");
if (anchor) {
  const panel = document.createElement("section");
  panel.className = "club-planner";
  panel.id = "clubsSavedEquipmentSearches";
  panel.hidden = true;
  anchor.after(panel);

  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const categoryName = (id) => CATEGORIES
    .find(([category]) => category === id)?.[1] ?? "";
  const clubName = (slug) => CLUB_OPTIONS
    .find(([value]) => value === slug)?.[1] ?? slug ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function clubsEquipmentSavedMatches(saved, query,
      categories, clubs, anyCategory, anyClub) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const category = saved?.category
      ? (categories ?? []).find(([id]) =>
          id === saved.category)?.[1] ?? ""
      : (anyCategory ?? "");
    const club = saved?.clubSlug
      ? (clubs ?? []).find(([slug]) =>
          slug === saved.clubSlug)?.[1] ?? ""
      : (anyClub ?? "");
    return [saved?.keyword, saved?.category, category,
      saved?.clubSlug, club]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function clubsEquipmentSavedCategoryOptions(items,
      categories, nameOf, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.category).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(categories ?? [])
        .filter(([id]) => present.has(id))
        .map(([id]) => [id, nameOf?.(id) ?? id])];
  }
  function clubsEquipmentSavedCategoryMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.category ?? "").trim() === key;
  }
  function clubsEquipmentSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function clubsEquipmentSavedMatchLines(matches,
      categories, clubs, lines, equipment) {
    return (matches ?? []).map((item) => {
      const available = Math.max(0,
        Number(item?.available) || 0);
      const availability = available > 0
          || item?.status !== "active"
        ? fill(lines.availabilityLine, {
            available,
            quantity: item?.quantity ?? "" })
        : (equipment?.noneAvailable ?? "");
      return fill(item?.status === "retired"
        ? lines.matchNameRetired : lines.matchName, {
        item: item?.name ?? "",
        club: (clubs ?? []).find(([slug]) =>
          slug === item?.clubSlug)?.[1]
          ?? item?.clubSlug ?? "",
        category: (categories ?? []).find(([id]) =>
          id === item?.category)?.[1]
          ?? item?.category ?? "",
        availability,
        retired: equipment?.retiredTag ?? "" });
    });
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
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "club-planner-hint";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "club-share-btn";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "club-event-form";
    return row;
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
    return { keyword: "", category: "", clubSlug: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.category && !CATEGORIES
          .some(([id]) => id === draft.category))
        || (draft.clubSlug && !CLUB_OPTIONS
          .some(([slug]) => slug === draft.clubSlug))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveClubsSavedEquipmentSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_category: draft.category,
        p_club_slug: draft.clubSlug,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function selectField(labelText, anyLabel, options,
      value, onChange) {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = anyLabel ?? "";
    select.append(any);
    for (const [optionValue, label] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = label;
      select.append(option);
    }
    select.value = options
      .some(([optionValue]) => optionValue === value)
      ? value : "";
    select.addEventListener("change", () => {
      onChange(select.value);
    });
    return field(labelText, select);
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
      selectField(SS.categoryLabel, SS.anyCategory,
        CATEGORIES, draft.category,
        (value) => { draft.category = value; }),
      selectField(SS.clubLabel, SS.anyClub, CLUB_OPTIONS,
        draft.clubSlug,
        (value) => { draft.clubSlug = value; }),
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
    wrap.className = "club-planner-item";
    const head = document.createElement("h3");
    head.textContent = fill(SS.itemLine, {
      keyword: item.keyword ?? "" });
    wrap.append(head);
    wrap.append(note(fill(SS.metaLine, {
      category: item.category
        ? categoryName(item.category) : SS.anyCategory,
      club: item.clubSlug
        ? clubName(item.clubSlug) : SS.anyClub })));
    if (enabled && parentEnabled) {
      const matches = clubsEquipmentSavedMatchLines(
        item.matches, CATEGORIES, CLUB_OPTIONS, SS, EQUIP);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            names: matches.join(SS.matchJoin ?? "; ") })
        : SS.noMatchLine));
    }
    const actions = formRow();
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          category: item.category ?? "",
          clubSlug: item.clubSlug ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteClubsSavedEquipmentSearch,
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
      status.className = "club-announcement-meta";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.equipmentOff));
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
          clubsEquipmentSavedCategoryOptions(
            items, CATEGORIES, categoryName,
            CF.allLabel);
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
                .recordClubsSavedEquipmentSearchCategoryFilter) {
              void supabase.rpc(RPCS
                .recordClubsSavedEquipmentSearchCategoryFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === categoryFilter));
          row.append(chip);
        }
        panel.append(row);
      }
    }
    const visible = clubsEquipmentSavedSortItems(
      items.filter((item) =>
        clubsEquipmentSavedCategoryMatches(item,
          enabled && parentEnabled
            && categoryFilterEnabled
            ? categoryFilter : "all")
        && clubsEquipmentSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          CATEGORIES, CLUB_OPTIONS,
          SS.anyCategory, SS.anyClub)));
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
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const { data: result, error } = await supabase.rpc(
        RPCS.myClubsSavedEquipmentSearches,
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
        ?.clubsSavedEquipmentSearchesLive
        || "clubs-saved-equipment-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.clubsSavedEquipmentSearches,
          TABLES.clubEquipmentItems,
          TABLES.clubEquipmentLoans]) {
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
