// Mess saved coupon searches (v668 BIG): your
// own saved searches only -- a keyword plus an
// optional meal type from the central
// MESS_MENU.couponWallet.mealTypes (the same
// list, no duplicate). On open, each saved
// search shows a plain line naming your own
// mess coupons that match it (name, meal type,
// expiry and status as the wallet derives them,
// with coupons left as the wallet shows; never
// any coupon code or id; keyword matches name
// or meal type), worked out on the server from
// your own coupons only; nothing about a match
// is stored and no alerts are sent. Edit or
// delete your own, and search your own saved
// searches, with a plain All plus each central
// meal type present in your own saved searches
// as a meal filter (v669 SMALL; any-meal
// searches only under All). Nobody else sees
// them; no counts are shown. Copy and limits
// central in
// MESS_MENU.savedCouponSearches. Signed-out
// hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, MESS_MENU }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = MESS_MENU.savedCouponSearches ?? {};
const TYPES = MESS_MENU.couponWallet?.mealTypes ?? [];
const STATUSES = MESS_MENU.couponWallet?.statuses ?? [];
const WALLET_LABELS = MESS_MENU.couponWallet?.labels ?? {};
const panel = document.querySelector(
  "#messSavedCouponSearches");
if (panel) {

  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  const typeName = (id) => TYPES
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the plain
  // match lines from the server match payload.
  function messCouponSavedMatches(saved, query,
      types, anyType) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    const type = saved?.mealType
      ? (types ?? []).find(([id]) =>
          id === saved.mealType)?.[1] ?? ""
      : (anyType ?? "");
    return [saved?.keyword, saved?.mealType, type]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function messCouponSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function messCouponSavedMatchLines(matches,
      types, statuses, line, leftLine) {
    return (matches ?? []).map((coupon) =>
      fill(line, {
        name: coupon?.name ?? "",
        mealType: (types ?? []).find(([id]) =>
          id === coupon?.mealType)?.[1]
          ?? coupon?.mealType ?? "",
        expiry: coupon?.expiryDate ?? "",
        status: (statuses ?? []).find(([id]) =>
          id === coupon?.status)?.[1]
          ?? coupon?.status ?? "",
        left: fill(leftLine, {
          left: coupon?.left ?? "",
          total: coupon?.total ?? "" }) }));
  }

  function messCouponSavedMealOptions(items,
      types, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.mealType).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(types ?? [])
        .filter(([id]) => present.has(id))];
  }
  function messCouponSavedMealMatches(item,
      filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.mealType ?? "").trim() === key;
  }

  let items = [];
  let enabled = true;
  let parentEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let mealFilter = "all";
  let mealFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "mess-favourites-note") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "mess-favourites-remove";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "mess-favourites-note";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "mess-favourites-form";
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
    return { keyword: "", mealType: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.mealType && !TYPES
          .some(([id]) => id === draft.mealType))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveMessSavedCouponSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_meal_type: draft.mealType,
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
    const type = document.createElement("select");
    type.setAttribute("aria-label", SS.typeLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyType ?? "";
    type.append(any);
    for (const [value, label] of TYPES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      type.append(option);
    }
    type.value = TYPES.some(([value]) =>
      value === draft.mealType) ? draft.mealType : "";
    type.addEventListener("change", () => {
      draft.mealType = type.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.typeLabel, type),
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
      mealType: item.mealType
        ? typeName(item.mealType) : SS.anyType }),
      "mess-favourites-note"));
    if (enabled && parentEnabled) {
      const matches = messCouponSavedMatchLines(
        item.matches, TYPES, STATUSES, SS.matchName,
        WALLET_LABELS.leftLine);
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
          mealType: item.mealType ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteMessSavedCouponSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title),
      note(SS.hint));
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
      const status = note(messageText,
        "mess-favourites-note");
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.walletOff));
      searchQuery = "";
      mealFilter = "all";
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
      const MF = SS.mealFilter ?? {};
      if (mealFilterEnabled) {
        const options =
          messCouponSavedMealOptions(
            items, TYPES, MF.allLabel);
        if (!options.some(([value]) =>
            value === mealFilter)) {
          mealFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = MF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === mealFilter
            ? `${label} \u2713` : label, () => {
            if (mealFilter === value) return;
            mealFilter = value;
            render();
            if (RPCS
                .recordMessSavedCouponSearchMealFilter) {
              void supabase.rpc(RPCS
                .recordMessSavedCouponSearchMealFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === mealFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        mealFilter = "all";
      }
    }
    const visible = messCouponSavedSortItems(
      items.filter((item) =>
        messCouponSavedMealMatches(item,
          enabled && parentEnabled && mealFilterEnabled
            ? mealFilter : "all")
        && messCouponSavedMatches(item,
          enabled && parentEnabled ? searchQuery : "",
          TYPES, SS.anyType)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && mealFilterEnabled
            && mealFilter !== "all"
            ? (SS.mealFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty, "mess-favourites-note"));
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
        RPCS.myMessSavedCouponSearches,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextMealFilterEnabled =
        result?.mealFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent, nextMealFilterEnabled,
          next]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      mealFilterEnabled = nextMealFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !mealFilterEnabled) {
        mealFilter = "all";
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
        ?.messSavedCouponSearchesLive
        || "mess-saved-coupon-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.messSavedCouponSearches,
          TABLES.messCoupons]) {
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
