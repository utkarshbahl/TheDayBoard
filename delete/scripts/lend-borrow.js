// People lend & borrow board (v580 BIG): signed-in panel
// to post an item to lend or a request to borrow, browse
// and search active posts, request to borrow on a lend
// post, and walk the loan through accept, received,
// returned and owner-confirmed return (either side can
// cancel before received with a reason). Copy and limits
// central in PEOPLE.lendBorrow. Signed-out hides the
// panel; text is rendered with textContent only,
// @username labels, loan details participant-only (the
// board read only returns my own loans).
import { RPCS, TABLES, CHANNELS, PEOPLE, SITE_SETTING_KEYS } from "./config.js";
import { supabase } from "./supabase.js";

const LB = PEOPLE.lendBorrow ?? {};
const LBCF = LB.categoryFilter ?? {};
const panel = document.querySelector("#peopleLendBorrow");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): which list a
  // post or loan belongs to, and search matching.
  function lendBorrowPostInList(post, list) {
    if (!post) return false;
    if (list === "browse") {
      return post.status === "active" && !post.mine;
    }
    if (list === "mine") return Boolean(post.mine);
    return false;
  }
  function lendBorrowLoanInList(loan, list) {
    if (!loan) return false;
    if (list === "requests") {
      return ["requested", "declined", "cancelled"]
        .includes(loan.status);
    }
    if (list === "active") {
      return ["accepted", "received", "return_marked", "returned"]
        .includes(loan.status);
    }
    return false;
  }
  // Pure category filter (unit-tested by extraction):
  // All, or posts/loans in that central category.
  function filterLendBorrowByCategory(rows, category) {
    if (!category || category === "all") return rows ?? [];
    return (rows ?? []).filter(
      (row) => row.category === category);
  }
  function lendBorrowMatchesSearch(post, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [post?.title, post?.category, post?.ownerUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }

  let posts = [];
  let loans = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let activeList = "browse";
  let activeCategory = "all";
  let categoryFilterEnabled = true;
  let searchQuery = "";
  let statusText = "";
  let signature = "";
  const busy = new Set();
  const draft = { kind: "lend", title: "", category: "",
    condition: "", untilDate: "", note: "" };
  const requestDrafts = new Map();
  const cancelDrafts = new Map();

  const line = (text, cls = "people-profile-line") => {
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
  const field = (labelText, build) => {
    const label = document.createElement("label");
    label.textContent = labelText ?? "";
    label.append(build());
    return label;
  };
  const textInput = (value, placeholder, max, labelText, onInput) => {
    const input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.value = value ?? "";
    input.placeholder = placeholder ?? "";
    input.maxLength = max ?? 200;
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input", () => onInput(input.value));
    return input;
  };
  const dateInput = (value, labelText, onInput) => {
    const input = document.createElement("input");
    input.type = "date";
    input.value = value ?? "";
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input", () => onInput(input.value));
    input.addEventListener("change", () => onInput(input.value));
    return input;
  };
  const selectInput = (options, value, labelText, onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    for (const [optionValue, optionLabel] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionLabel;
      select.append(option);
    }
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    return select;
  };
  const todayKey = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
      + `-${pad(now.getDate())}`;
  };
  const validDate = (value) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") && value >= todayKey();

  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      statusText = failText ?? LB.actionFailed ?? "";
      render();
      return false;
    }
    statusText = doneText ?? "";
    await load(false, true);
    statusText = doneText ?? "";
    render();
    return true;
  }

  function renderPostForm() {
    const wrap = document.createElement("div");
    if (!draft.category) draft.category = LB.categories?.[0] ?? "";
    wrap.append(
      field(LB.kindLabel, () => selectInput(
        LB.kinds ?? [], draft.kind, LB.kindLabel, (value) => {
          draft.kind = value;
          render();
        })),
      field(LB.titleLabel, () => textInput(
        draft.title, LB.titlePlaceholder, LB.titleMaxLength,
        LB.titleLabel, (value) => { draft.title = value; })),
      field(LB.categoryLabel, () => selectInput(
        (LB.categories ?? []).map((c) => [c, c]),
        draft.category, LB.categoryLabel,
        (value) => { draft.category = value; })));
    if (draft.kind === "lend") {
      wrap.append(field(LB.conditionLabel, () => textInput(
        draft.condition, LB.conditionPlaceholder,
        LB.conditionMaxLength, LB.conditionLabel,
        (value) => { draft.condition = value; })));
    }
    const dateLabel = draft.kind === "lend"
      ? LB.lendDateLabel : LB.borrowDateLabel;
    wrap.append(
      field(dateLabel, () => dateInput(
        draft.untilDate, dateLabel,
        (value) => { draft.untilDate = value; })),
      field(LB.noteLabel, () => textInput(
        draft.note, LB.notePlaceholder, LB.noteMaxLength,
        LB.noteLabel, (value) => { draft.note = value; })));
    const post = btn(
      busy.has("post") ? LB.postingLabel : LB.postLabel,
      async () => {
        const title = draft.title.trim();
        const condition = draft.kind === "lend"
          ? draft.condition.trim() : "";
        const note = draft.note.trim();
        if (!title
            || !(LB.kinds ?? []).some(([k]) => k === draft.kind)
            || !(LB.categories ?? []).includes(draft.category)
            || title.length > (LB.titleMaxLength ?? 100)
            || condition.length > (LB.conditionMaxLength ?? 200)
            || note.length > (LB.noteMaxLength ?? 200)
            || !validDate(draft.untilDate)) {
          statusText = LB.postFailed ?? "";
          render();
          return;
        }
        const ok = await runAction("post",
          RPCS.createPeopleLendBorrowPost, {
            p_kind: draft.kind, p_title: title,
            p_category: draft.category,
            p_condition_note: condition,
            p_until_date: draft.untilDate, p_note: note,
          }, LB.posted, LB.postFailed);
        if (ok) {
          draft.title = "";
          draft.condition = "";
          draft.untilDate = "";
          draft.note = "";
          activeList = "mine";
          render();
        }
      }, busy.has("post"));
    wrap.append(post);
    return wrap;
  }

  function renderRequestForm(post) {
    const wrap = document.createElement("div");
    const entry = requestDrafts.get(post.id)
      ?? { message: "", returnBy: "" };
    requestDrafts.set(post.id, entry);
    wrap.append(
      line(LB.requestTitle, "people-profile-title"),
      field(LB.requestMessageLabel, () => textInput(
        entry.message, LB.requestMessagePlaceholder,
        LB.messageMaxLength, LB.requestMessageLabel,
        (value) => { entry.message = value; })),
      field(LB.returnByLabel, () => dateInput(
        entry.returnBy, LB.returnByLabel,
        (value) => { entry.returnBy = value; })));
    wrap.append(btn(
      busy.has(`request:${post.id}`)
        ? LB.requestingLabel : LB.requestLabel,
      async () => {
        const message = entry.message.trim();
        if (!message
            || message.length > (LB.messageMaxLength ?? 300)
            || !validDate(entry.returnBy)) {
          statusText = LB.requestFailed ?? "";
          render();
          return;
        }
        const ok = await runAction(`request:${post.id}`,
          RPCS.requestPeopleLendBorrowLoan, {
            p_post_id: post.id, p_message: message,
            p_return_by: entry.returnBy,
          }, LB.requested, LB.requestFailed);
        if (ok) {
          requestDrafts.delete(post.id);
          activeList = "requests";
          render();
        }
      }, busy.has(`request:${post.id}`)));
    return wrap;
  }

  function renderPost(post) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = post.title ?? "";
    head.append(title);
    wrap.append(head, line(fill(LB.byLine, {
      username: post.ownerUsername ?? "",
      kind: LB.kindLabels?.[post.kind] ?? post.kind ?? "",
      category: post.category ?? "",
    })));
    if (post.conditionNote) {
      wrap.append(line(fill(LB.conditionLine,
        { condition: post.conditionNote })));
    }
    wrap.append(line(fill(
      post.kind === "lend" ? LB.lendDateLine : LB.borrowDateLine,
      { date: post.untilDate ?? "" })));
    if (post.note) wrap.append(line(post.note));
    if (post.mine) {
      wrap.append(line(
        LB.postStatusLabels?.[post.status] ?? post.status ?? ""));
    }
    if (post.onLoan) wrap.append(line(LB.onLoanLine));
    const myOpenLoan = loans.some((loan) =>
      loan.postId === post.id && loan.mineBorrower
      && ["requested", "accepted", "received", "return_marked"]
        .includes(loan.status));
    if (enabled && !post.mine && post.kind === "lend"
        && post.status === "active" && !post.onLoan
        && !myOpenLoan) {
      wrap.append(renderRequestForm(post));
    }
    if (post.mine) {
      const actions = line("");
      if (post.status === "active") {
        actions.append(btn(LB.closePostLabel, () => void runAction(
          `close:${post.id}`, RPCS.managePeopleLendBorrowPost,
          { p_post_id: post.id, p_action: "close" },
          LB.postClosed, LB.actionFailed),
          busy.has(`close:${post.id}`)));
      } else if (enabled) {
        actions.append(btn(LB.reopenPostLabel, () => void runAction(
          `reopen:${post.id}`, RPCS.managePeopleLendBorrowPost,
          { p_post_id: post.id, p_action: "reopen" },
          LB.postReopened, LB.actionFailed),
          busy.has(`reopen:${post.id}`)));
      }
      actions.append(btn(LB.deletePostLabel, () => void runAction(
        `delete:${post.id}`, RPCS.managePeopleLendBorrowPost,
        { p_post_id: post.id, p_action: "delete" },
        LB.postDeleted, LB.actionFailed),
        busy.has(`delete:${post.id}`)));
      wrap.append(actions);
    }
    return wrap;
  }

  function renderLoan(loan) {
    const wrap = document.createElement("div");
    wrap.append(
      line(fill(LB.loanLine, {
        title: loan.title ?? "",
        owner: loan.ownerUsername ?? "",
        borrower: loan.borrowerUsername ?? "",
      })),
      line(LB.loanStatusLabels?.[loan.status] ?? loan.status ?? ""),
      line(fill(LB.returnByLine, { date: loan.returnBy ?? "" })));
    if (loan.message) wrap.append(line(loan.message));
    if (loan.cancelReason) {
      wrap.append(line(fill(LB.cancelReasonLine,
        { reason: loan.cancelReason })));
    }
    const actions = line("");
    const act = (label, action, doneText, extra = {}) =>
      btn(label, () => void runAction(
        `${action}:${loan.id}`, RPCS.actPeopleLendBorrowLoan,
        { p_loan_id: loan.id, p_action: action, ...extra },
        doneText, LB.actionFailed),
        busy.has(`${action}:${loan.id}`));
    if (loan.mineOwner && loan.status === "requested") {
      if (enabled) {
        actions.append(act(LB.acceptLabel, "accept", LB.accepted));
      }
      actions.append(act(LB.declineLabel, "decline", LB.declined));
    }
    if (loan.mineBorrower && loan.status === "accepted") {
      actions.append(act(LB.receivedLabel, "received", LB.received));
    }
    if (loan.mineBorrower && loan.status === "received") {
      actions.append(act(LB.markReturnedLabel, "return_marked",
        LB.returnMarked));
    }
    if (loan.mineOwner && loan.status === "return_marked") {
      actions.append(act(LB.confirmReturnLabel, "returned",
        LB.returned));
    }
    wrap.append(actions);
    if (["requested", "accepted"].includes(loan.status)) {
      const entry = cancelDrafts.get(loan.id) ?? { reason: "" };
      cancelDrafts.set(loan.id, entry);
      const cancelWrap = document.createElement("div");
      cancelWrap.append(field(LB.cancelReasonLabel, () => textInput(
        entry.reason, LB.cancelReasonPlaceholder,
        LB.cancelReasonMaxLength, LB.cancelReasonLabel,
        (value) => { entry.reason = value; })));
      cancelWrap.append(btn(LB.cancelLabel, async () => {
        const reason = entry.reason.trim();
        if (!reason
            || reason.length > (LB.cancelReasonMaxLength ?? 200)) {
          statusText = LB.actionFailed ?? "";
          render();
          return;
        }
        const ok = await runAction(`cancel:${loan.id}`,
          RPCS.actPeopleLendBorrowLoan, {
            p_loan_id: loan.id, p_action: "cancel",
            p_reason: reason,
          }, LB.cancelled, LB.actionFailed);
        if (ok) cancelDrafts.delete(loan.id);
      }, busy.has(`cancel:${loan.id}`)));
      wrap.append(cancelWrap);
    }
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    panel.append(line(LB.title, "people-profile-title"),
      line(LB.intro));
    if (!loaded) { panel.append(line(LB.loading)); return; }
    if (failed && !posts.length && !loans.length) {
      panel.append(line(LB.unavailable));
      return;
    }
    if (statusText) panel.append(line(statusText));
    if (!enabled) {
      panel.append(line(LB.featureOff));
      if (activeList === "browse") activeList = "mine";
    } else {
      panel.append(renderPostForm());
      const searchLabel = document.createElement("label");
      searchLabel.textContent = LB.searchLabel ?? "";
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = LB.searchMaxLength ?? 80;
      search.placeholder = LB.searchPlaceholder ?? "";
      search.setAttribute("aria-label", LB.searchLabel ?? "");
      search.dataset.lbSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        if (searchQuery.trim()) activeList = "browse";
        render();
        const again = panel.querySelector("[data-lb-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      searchLabel.append(search);
      panel.append(searchLabel);
    }
    if (enabled && categoryFilterEnabled) {
      const filterRow = line("");
      filterRow.setAttribute("aria-label", LBCF.label ?? "");
      for (const category of [LBCF.allLabel ?? "All",
          ...(LB.categories ?? [])]) {
        const value = category === (LBCF.allLabel ?? "All")
          ? "all" : category;
        const chip = btn(
          value === activeCategory ? `${category} \u2713` : category,
          () => {
            if (activeCategory === value) return;
            activeCategory = value;
            render();
            // Count only; never which category was picked.
            void Promise.resolve(supabase.rpc(
              RPCS.recordPeopleLendBorrowCategoryFilter))
              .catch(() => {});
          });
        chip.setAttribute("aria-pressed",
          String(activeCategory === value));
        filterRow.append(chip);
      }
      panel.append(filterRow);
    }
    const listsRow = line("");
    for (const [value, label] of LB.lists ?? []) {
      if (!enabled && value === "browse") continue;
      const chip = btn(value === activeList ? `${label} ✓` : label,
        () => { activeList = value; render(); });
      chip.setAttribute("aria-pressed", String(value === activeList));
      listsRow.append(chip);
    }
    panel.append(listsRow);
    if (activeList === "browse" || activeList === "mine") {
      const visible = filterLendBorrowByCategory(
        posts, enabled && categoryFilterEnabled
          ? activeCategory : "all").filter((post) =>
        lendBorrowPostInList(post, activeList)
        && (activeList !== "browse"
          || lendBorrowMatchesSearch(post, searchQuery)));
      if (!visible.length) {
        panel.append(line(
          enabled && categoryFilterEnabled
              && activeCategory !== "all"
            ? LBCF.empty
            : activeList === "browse" && searchQuery.trim()
              ? LB.emptySearch : LB.empty?.[activeList]));
        return;
      }
      for (const post of visible) panel.append(renderPost(post));
      return;
    }
    const visibleLoans = filterLendBorrowByCategory(
      loans, enabled && categoryFilterEnabled
        ? activeCategory : "all").filter((loan) =>
      lendBorrowLoanInList(loan, activeList));
    if (!visibleLoans.length) {
      panel.append(line(
        enabled && categoryFilterEnabled
            && activeCategory !== "all"
          ? LBCF.empty : LB.empty?.[activeList]));
      return;
    }
    for (const loan of visibleLoans) panel.append(renderLoan(loan));
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myPeopleLendBorrow, { p_count_view: countView });
      if (error) throw error;
      const nextPosts = Array.isArray(result?.posts)
        ? result.posts : [];
      const nextLoans = Array.isArray(result?.loans)
        ? result.loans : [];
      const nextEnabled = result?.enabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextPosts, nextLoans]);
      enabled = nextEnabled;
      posts = nextPosts;
      loans = nextLoans;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Lend & borrow could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void supabase.from(TABLES.siteSettings).select("value")
    .eq("key",
      SITE_SETTING_KEYS.peopleLendBorrowCategoryFilterEnabled)
    .maybeSingle().then(({ data, error }) => {
      if (error) return;
      categoryFilterEnabled = data?.value !== "false";
      if (!categoryFilterEnabled) activeCategory = "all";
      render();
    }).catch(() => {});
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.peopleLendBorrowLive
        || "people-lend-borrow-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleLendBorrowPosts },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleLendBorrowLoans },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(LB.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
