// Mess coupon wallet (v620 BIG, meal filter v621 SMALL): your own mess
// coupons only on the Mess page -- name, central meal
// type, expiry date, coupons total and left, and a
// note. Use a coupon to count left down with a use
// history, plain expired, expiring or used-up line,
// search plus status filter, edit or delete your own.
// Nobody else sees your coupons; no counts are shown.
// Copy and limits central in MESS_MENU.couponWallet.
// Signed-out hides the panel; text rendered with
// textContent only.
import { RPCS, TABLES, CHANNELS, MESS_MENU }
  from "./config.js";
import { supabase } from "./supabase.js";

const CW = MESS_MENU.couponWallet ?? {};
const L = CW.labels ?? {};
const panel = document.querySelector("#messCouponWallet");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): derived
  // status, search and status-filter matching.
  function messCouponStatus(coupon, today, expiringDays) {
    if (!coupon) return "active";
    if (coupon.expiryDate && today
        && coupon.expiryDate < today) return "expired";
    if (Number(coupon.left) <= 0) return "used_up";
    if (coupon.expiryDate && today) {
      const days = Math.round(
        (Date.parse(`${coupon.expiryDate}T00:00:00Z`)
          - Date.parse(`${today}T00:00:00Z`)) / 86400000);
      if (Number.isFinite(days) && days >= 0
          && days <= (Number(expiringDays) || 0)) {
        return "expiring";
      }
    }
    return "active";
  }
  function messCouponMatchesStatus(coupon, status,
      today, expiringDays) {
    if (!status || status === "all") return true;
    const derived = messCouponStatus(coupon, today,
      expiringDays);
    if (status === "active") {
      return derived === "active"
        || derived === "expiring";
    }
    return derived === status;
  }
  function messCouponMatchesSearch(coupon, query,
      mealLabel) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [coupon?.name, mealLabel, coupon?.note,
      coupon?.expiryDate]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function messCouponMealTypesPresent(coupons, mealTypes) {
    const present = new Set((coupons ?? [])
      .map((coupon) => coupon?.mealType));
    return (mealTypes ?? [])
      .filter(([value]) => present.has(value));
  }
  function messCouponMatchesMeal(coupon, meal) {
    if (!meal || meal === "all") return true;
    return coupon?.mealType === meal;
  }
  function messCouponCanUse(coupon, today, expiringDays) {
    const status = messCouponStatus(coupon, today,
      expiringDays);
    return status === "active" || status === "expiring";
  }

  let coupons = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let signedOut = false;
  let userId = null;
  let statusFilter = "all";
  let mealFilter = "all";
  let mealFilterEnabled = true;
  let searchQuery = "";
  let statusText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const mealLabel = (id) => (CW.mealTypes ?? [])
    .find(([value]) => value === id)?.[1] ?? id ?? "";
  const todayKey = () => new Date().toLocaleDateString(
    "en-CA", { timeZone: "Asia/Kolkata" });
  const line = (text, cls = "mess-favourites-note") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "mess-favourites-add";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, build) => {
    const label = document.createElement("label");
    label.append(document.createTextNode(labelText ?? ""),
      build());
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
    if (type === "number") {
      input.min = "0";
      input.max = String(CW.maxCoupons ?? 10000);
      input.step = "1";
      input.inputMode = "numeric";
    }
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

  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      statusText = failText ?? L.saveFailed ?? "";
      render();
      return false;
    }
    statusText = doneText ?? "";
    signature = "";
    await load(false, true);
    statusText = doneText ?? "";
    render();
    return true;
  }

  function freshDraft() {
    return {
      name: "",
      mealType: (CW.mealTypes ?? [])[0]?.[0] ?? "",
      expiryDate: "", total: "", left: "", note: "",
    };
  }
  function renderForm() {
    if (!draft) draft = freshDraft();
    const wrap = document.createElement("div");
    const controls = document.createElement("div");
    controls.className = "mess-favourites-form";
    controls.append(
      field(L.name, () => textInput(draft.name,
        L.namePlaceholder, CW.nameMax, L.name,
        (value) => { draft.name = value; })),
      field(L.mealType, () => selectInput(
        CW.mealTypes ?? [], draft.mealType, L.mealType,
        (value) => { draft.mealType = value; })),
      field(L.expiryDate, () => textInput(
        draft.expiryDate, "", null, L.expiryDate,
        (value) => { draft.expiryDate = value; },
        "date")),
      field(L.total, () => textInput(draft.total, "",
        null, L.total,
        (value) => { draft.total = value; }, "number")),
      field(L.left, () => textInput(draft.left,
        L.leftPlaceholder, null, L.left,
        (value) => { draft.left = value; }, "number")),
      field(L.note, () => textInput(draft.note,
        L.notePlaceholder, CW.noteMax, L.note,
        (value) => { draft.note = value; })));
    wrap.append(controls);
    const row = line("", "mess-favourites-form");
    row.append(btn(editingId ? L.saveChanges : L.add,
      () => void saveCoupon(), busy.has("save")));
    if (editingId) {
      row.append(btn(L.cancelEdit, () => {
        editingId = null;
        draft = null;
        statusText = "";
        render();
      }));
    }
    wrap.append(row);
    return wrap;
  }

  const parseCount = (value) => {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const number = Number(text);
    return Number.isInteger(number) ? number : NaN;
  };
  const validDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
      return false;
    }
    const day = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(day)) return false;
    const today = Date.parse(`${todayKey()}T00:00:00Z`);
    const span = (Number(CW.maxDateYears) || 5)
      * 366 * 86400000;
    return day >= today - span && day <= today + span;
  };

  async function saveCoupon() {
    const name = draft.name.trim();
    const note = draft.note.trim();
    const total = parseCount(draft.total);
    let left = parseCount(draft.left);
    if (left === null && total !== null) left = total;
    const max = Number(CW.maxCoupons) || 10000;
    if (!name || name.length > (CW.nameMax ?? 80)
        || !(CW.mealTypes ?? []).some(
          ([value]) => value === draft.mealType)
        || !validDate(draft.expiryDate)
        || total === null || Number.isNaN(total)
        || Number.isNaN(left)
        || total < 1 || total > max
        || left === null || left < 0 || left > max
        || left > total
        || note.length > (CW.noteMax ?? 200)) {
      statusText = L.invalid ?? "";
      render();
      return;
    }
    const ok = await runAction("save", RPCS.saveMessCoupon, {
      p_id: editingId,
      p_name: name,
      p_meal_type: draft.mealType,
      p_expiry_date: draft.expiryDate,
      p_total: total,
      p_left: left,
      p_note: note,
    }, editingId ? L.saved : L.added, L.saveFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderCoupon(coupon) {
    const wrap = document.createElement("div");
    const today = todayKey();
    const status = messCouponStatus(coupon, today,
      CW.expiringDays);
    const head = line("", "mess-favourites-line");
    const title = document.createElement("strong");
    title.textContent = fill(L.couponLine, {
      name: coupon.name ?? "",
      mealType: mealLabel(coupon.mealType),
    });
    head.append(title);
    wrap.append(head);
    wrap.append(line(fill(L.leftLine, {
      left: coupon.left, total: coupon.total,
    })));
    wrap.append(line(fill(L.expiryLine, {
      expiry: coupon.expiryDate ?? "",
    })));
    if (status === "expired") {
      wrap.append(line(fill(L.expiredLine, {
        expiry: coupon.expiryDate ?? "",
      })));
    } else if (status === "used_up") {
      wrap.append(line(L.usedUpLine));
    } else if (status === "expiring") {
      wrap.append(line(fill(L.expiringLine, {
        expiry: coupon.expiryDate ?? "",
      })));
    }
    if (coupon.note) wrap.append(line(coupon.note));
    const uses = Array.isArray(coupon.uses)
      ? coupon.uses : [];
    wrap.append(line(L.historyTitle));
    if (!uses.length) {
      wrap.append(line(L.historyEmpty));
    } else {
      for (const use of uses) {
        wrap.append(line(fill(L.historyLine, {
          date: use.usedOn ?? "",
        })));
      }
    }
    const row = line("", "mess-favourites-form");
    if (enabled && messCouponCanUse(coupon, today,
        CW.expiringDays)) {
      row.append(btn(L.useCoupon, () => void runAction(
        `use:${coupon.id}`, RPCS.useMessCoupon,
        { p_coupon_id: coupon.id }, L.used,
        L.useFailed), busy.has(`use:${coupon.id}`)));
    }
    if (enabled) {
      row.append(btn(L.edit, () => {
        editingId = coupon.id;
        draft = {
          name: coupon.name ?? "",
          mealType: coupon.mealType ?? "",
          expiryDate: coupon.expiryDate ?? "",
          total: coupon.total ?? "",
          left: coupon.left ?? "",
          note: coupon.note ?? "",
        };
        statusText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    row.append(btn(L.delete, () => {
      if (!window.confirm(L.deleteConfirm ?? "")) return;
      void runAction(`delete:${coupon.id}`,
        RPCS.deleteMessCoupon, { p_id: coupon.id },
        L.deleted, L.deleteFailed);
    }, busy.has(`delete:${coupon.id}`)));
    wrap.append(row);
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.textContent = L.title ?? "";
    panel.append(title, line(L.intro));
    if (signedOut) {
      panel.append(line(L.signIn));
      return;
    }
    if (!loaded) {
      panel.append(line(L.loading));
      return;
    }
    if (failed && !coupons.length) {
      panel.append(line(L.failed));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(L.featureOff));
      statusFilter = "all";
      mealFilter = "all";
    } else {
      panel.append(renderForm());
      const searchRow = document.createElement("div");
      searchRow.className = "mess-favourites-form";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = CW.searchMax ?? 120;
      search.placeholder = L.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        L.searchLabel ?? "");
      search.dataset.cwSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-cw-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchRow.append(field(L.searchLabel,
        () => search));
      panel.append(searchRow);
      const statusRow = line("", "mess-favourites-form");
      const statusLabel = document.createElement("span");
      statusLabel.textContent = L.statusLabel ?? "";
      statusRow.append(statusLabel);
      for (const [value, label] of CW.statuses ?? []) {
        const chip = btn(value === statusFilter
          ? `${label} ✓` : label, () => {
          statusFilter = value;
          render();
        });
        chip.setAttribute("aria-pressed",
          String(value === statusFilter));
        statusRow.append(chip);
      }
      panel.append(statusRow);
      const mealCfg = CW.mealFilter ?? {};
      if (!mealFilterEnabled) mealFilter = "all";
      if (mealFilterEnabled) {
        const mealRow = line("", "mess-favourites-form");
        const mealLabelEl = document.createElement("span");
        mealLabelEl.textContent = mealCfg.label ?? "";
        mealRow.append(mealLabelEl);
        for (const [value, label] of
            [["all", mealCfg.allLabel ?? "All"],
             ...messCouponMealTypesPresent(coupons,
               CW.mealTypes)]) {
          const chip = btn(value === mealFilter
            ? `${label} \u2713` : label, () => {
            if (mealFilter === value) return;
            mealFilter = value;
            render();
            void supabase.rpc(
              RPCS.recordMessCouponMealFilter)
              .catch(() => {});
          });
          chip.setAttribute("aria-pressed",
            String(value === mealFilter));
          mealRow.append(chip);
        }
        panel.append(mealRow);
      }
    }
    const today = todayKey();
    const rows = coupons
      .filter((coupon) => messCouponMatchesSearch(coupon,
          searchQuery, mealLabel(coupon.mealType))
        && messCouponMatchesStatus(coupon,
          enabled ? statusFilter : "all", today,
          CW.expiringDays)
        && messCouponMatchesMeal(coupon,
          enabled && mealFilterEnabled
            ? mealFilter : "all"))
      .sort((a, b) => String(a.expiryDate ?? "")
        .localeCompare(String(b.expiryDate ?? ""))
        || String(a.name ?? "")
          .localeCompare(String(b.name ?? "")));
    if (!rows.length) {
      panel.append(line(coupons.length
        ? (enabled && mealFilterEnabled
            && mealFilter !== "all"
            ? (CW.mealFilter ?? {}).empty ?? L.emptySearch
            : L.emptySearch)
        : L.empty));
      return;
    }
    for (const coupon of rows) {
      panel.append(renderCoupon(coupon));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) {
        signedOut = true;
        loaded = true;
        render();
        return;
      }
      signedOut = false;
      userId = sessionData.session.user.id;
      const { data: result, error } = await supabase.rpc(
        RPCS.myMessCoupons, { p_count_view: countView });
      if (error) throw error;
      const nextCoupons = Array.isArray(result?.coupons)
        ? result.coupons : [];
      const nextEnabled = result?.enabled !== false;
      const nextMealFilterEnabled =
        result?.mealFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextMealFilterEnabled, nextCoupons]);
      enabled = nextEnabled;
      mealFilterEnabled = nextMealFilterEnabled;
      if (!enabled || !mealFilterEnabled) {
        mealFilter = "all";
      }
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        coupons = nextCoupons;
        render();
      }
    } catch (error) {
      console.warn("Mess coupons could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void (async () => {
    await load(true);
    try {
      if (!userId) return;
      const base = CHANNELS?.messCouponLive
        || "mess-coupon-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.messCoupons },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.messCouponUses },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(CW.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
