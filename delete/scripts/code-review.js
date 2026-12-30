// Coding peer code review (v572 BIG): ask a specific
// person by @username to review a code snippet. Only the
// requester and that reviewer can see the request or its
// comments (participant-only RLS + RPCs). The reviewer can
// comment and mark reviewed or changes suggested; the
// requester can reply, mark resolved or reopen, and
// delete their own request. Plain text only, rendered
// with textContent so code/comments can never inject
// markup. Copy central in CODING.codeReview. Signed-out /
// feature off shows nothing (no sign-in prompt, no public
// counts, no ratings, no notifications).
import { RPCS, CODING, LIVE } from "./config.js";
import { supabase } from "./supabase.js";

const CR = CODING.codeReview ?? {};
const panel = document.querySelector("#codingCodeReview");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): usernames
  // are trimmed, a leading @ is dropped; lists split by
  // role and resolved state; search matches title,
  // usernames and language; allowed status actions follow
  // who you are in the review.
  function normaliseUsername(value) {
    return String(value ?? "").trim().replace(/^@+/, "").trim();
  }
  function buildReviewLists(reviews) {
    const rows = reviews ?? [];
    return {
      toMe: rows.filter((review) => review.isReviewer
        && review.status !== "resolved"),
      mine: rows.filter((review) => review.isRequester
        && review.status !== "resolved"),
      resolved: rows.filter((review) =>
        review.status === "resolved"),
    };
  }
  function filterReviews(reviews, query) {
    const needle = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!needle) return [...(reviews ?? [])];
    return (reviews ?? []).filter((review) => [
      review.title, review.requesterUsername,
      review.reviewerUsername, review.language,
      review.languageLabel,
    ].some((value) => String(value ?? "").toLowerCase()
      .includes(needle)));
  }
  function reviewActions(review) {
    const actions = [];
    if (!review) return actions;
    if (review.isReviewer && review.status !== "resolved") {
      if (review.status !== "reviewed") actions.push("reviewed");
      if (review.status !== "changes_suggested") {
        actions.push("changes_suggested");
      }
    }
    if (review.isRequester) {
      actions.push(review.status === "resolved"
        ? "open" : "resolved");
    }
    return actions;
  }
  // Language filter (v573 SMALL): All + the central
  // languages present in your own lists, in central
  // order; filtering composes with list + search.
  function reviewLanguages(reviews) {
    const present = new Set((reviews ?? [])
      .map((review) => review.language));
    return (CR.languages ?? [])
      .filter(([value]) => present.has(value));
  }
  function filterReviewsByLanguage(reviews, language) {
    if (!language) return [...(reviews ?? [])];
    return (reviews ?? [])
      .filter((review) => review.language === language);
  }
  function isSafeReviewLink(value) {
    return /^https?:\/\/[^\s]+$/i.test(String(value ?? "").trim());
  }

  panel.innerHTML = `
    <p class="coding-problem-title" data-cr-title></p>
    <p class="coding-problem-intro" data-cr-hint></p>
    <form class="coding-problem-form" data-cr-create>
      <label><span data-cr-reviewer-label></span><input data-cr-reviewer required autocomplete="off"></label>
      <label><span data-cr-title-label></span><input data-cr-review-title required></label>
      <label><span data-cr-link-label></span><input data-cr-link inputmode="url"></label>
      <label><span data-cr-language-label></span><select data-cr-language></select></label>
      <label class="coding-review-wide"><span data-cr-code-label></span><textarea data-cr-code required rows="8"></textarea></label>
      <label class="coding-review-wide"><span data-cr-note-label></span><textarea data-cr-note rows="2"></textarea></label>
      <button type="submit" data-cr-create-btn></button>
    </form>
    <p class="coding-problem-status" data-cr-message role="status"></p>
    <div class="coding-review-tabs" data-cr-tabs role="tablist"></div>
    <form class="coding-problem-form coding-problem-search" data-cr-search-form>
      <label><span data-cr-search-label></span><input data-cr-search autocomplete="off"></label>
      <label data-cr-language-filter-wrap hidden><span data-cr-language-filter-label></span><select data-cr-language-filter></select></label>
    </form>
    <div data-cr-list></div>`;
  const el = (name) => panel.querySelector(`[data-cr-${name}]`);
  el("title").textContent = CR.title ?? "";
  el("hint").textContent = CR.hint ?? "";
  el("reviewer-label").textContent = CR.reviewerLabel ?? "";
  el("reviewer").placeholder = CR.reviewerPlaceholder ?? "";
  el("reviewer").maxLength = (CR.usernameMax ?? 40) + 1;
  el("title-label").textContent = CR.titleLabel ?? "";
  el("review-title").placeholder = CR.titlePlaceholder ?? "";
  el("review-title").maxLength = CR.titleMax ?? 120;
  el("link-label").textContent = CR.linkLabel ?? "";
  el("link").placeholder = CR.linkPlaceholder ?? "";
  el("link").maxLength = CR.linkMax ?? 500;
  el("language-label").textContent = CR.languageLabel ?? "";
  el("code-label").textContent = CR.codeLabel ?? "";
  el("code").placeholder = CR.codePlaceholder ?? "";
  el("code").maxLength = CR.codeMax ?? 8000;
  el("note-label").textContent = CR.noteLabel ?? "";
  el("note").placeholder = CR.notePlaceholder ?? "";
  el("note").maxLength = CR.noteMax ?? 1000;
  el("create-btn").textContent = CR.create ?? "";
  el("search-label").textContent = CR.searchLabel ?? "";
  el("search").placeholder = CR.searchPlaceholder ?? "";
  el("search").maxLength = CR.searchMax ?? 120;
  const languageSelect = el("language");
  for (const [value, label] of CR.languages ?? []) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    languageSelect.append(option);
  }
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  message.textContent = CR.loading ?? "";

  let reviews = [];
  let activeList = (CR.lists ?? [])[0]?.[0] ?? "toMe";
  let counted = false;
  let languageFilter = "";
  let languageFilterEnabled = true;
  let languageFilterCounted = false;
  let signedIn = false;
  let signature = "";

  const statusLabel = (status) => (CR.statuses ?? [])
    .find(([value]) => value === status)?.[1] ?? status ?? "";
  const languageLabel = (review) => review.languageLabel
    ?? (CR.languages ?? [])
      .find(([value]) => value === review.language)?.[1]
    ?? review.language ?? "";
  const dateLine = (value) => {
    const date = new Date(value ?? "");
    return Number.isNaN(date.getTime()) ? ""
      : date.toLocaleDateString(undefined,
        { day: "numeric", month: "short", year: "numeric" });
  };
  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  const actionButton = (label, onClick) => {
    const button = text("button", "", label);
    button.type = "button";
    button.addEventListener("click", async () => {
      button.disabled = true;
      await onClick();
      button.disabled = false;
    });
    return button;
  };

  function hideAll() { panel.hidden = true; }

  async function act(rpc, args, doneLabel, failedLabel) {
    const { data: result, error } = await supabase.rpc(rpc, args);
    if (error || result?.ok === false) {
      message.textContent = failedLabel ?? CR.failed ?? "";
      return null;
    }
    if (doneLabel) {
      message.textContent = typeof doneLabel === "function"
        ? doneLabel(result) : doneLabel;
    }
    signature = "";
    await load();
    return result;
  }

  function renderReview(review, drafts) {
    const box = document.createElement("div");
    box.className = "coding-review-card";
    box.append(text("p", "coding-problem-title",
      fill(CR.reviewLine, {
        title: review.title ?? "",
        language: languageLabel(review),
        status: statusLabel(review.status),
      })));
    box.append(text("p", "coding-problem-intro",
      fill(CR.peopleLine, {
        requester: review.requesterUsername ?? "",
        reviewer: review.reviewerUsername ?? "",
        date: dateLine(review.createdAt),
      })));
    if (review.link && isSafeReviewLink(review.link)) {
      const row = document.createElement("p");
      row.className = "coding-problem-intro";
      const anchor = document.createElement("a");
      anchor.href = review.link;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = review.link;
      row.append(anchor);
      box.append(row);
    }
    if (review.note) {
      box.append(text("p", "coding-problem-intro",
        fill(CR.noteLine, { note: review.note })));
    }
    const code = text("pre", "coding-review-code", review.code);
    box.append(code);
    box.append(text("p", "coding-problem-title",
      CR.commentsTitle ?? ""));
    const comments = review.comments ?? [];
    if (comments.length) {
      const commentList = document.createElement("ul");
      commentList.className = "coding-problem-list";
      for (const comment of comments) {
        commentList.append(text("li", "",
          fill(CR.commentLine, {
            username: comment.username ?? "",
            body: comment.body ?? "",
          })));
      }
      box.append(commentList);
    } else {
      box.append(text("p", "coding-problem-empty",
        CR.commentsEmpty ?? ""));
    }
    const commentForm = document.createElement("form");
    commentForm.className = "coding-problem-form";
    const commentLabel = document.createElement("label");
    commentLabel.append(text("span", "", CR.commentLabel ?? ""));
    const commentInput = document.createElement("input");
    commentInput.required = true;
    commentInput.maxLength = CR.commentMax ?? 1000;
    commentInput.placeholder = CR.commentPlaceholder ?? "";
    commentInput.dataset.crDraft = review.id;
    if (drafts[review.id]) commentInput.value = drafts[review.id];
    commentLabel.append(commentInput);
    const commentAdd = text("button", "", CR.commentAdd ?? "");
    commentAdd.type = "submit";
    commentForm.append(commentLabel, commentAdd);
    commentForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const body = commentInput.value.trim();
      if (!body) return;
      commentAdd.disabled = true;
      const result = await act(RPCS.addCodingCodeReviewComment,
        { p_review: review.id, p_body: body },
        "", CR.commentFailed);
      if (result) commentInput.value = "";
      commentAdd.disabled = false;
    });
    box.append(commentForm);
    const actions = document.createElement("p");
    actions.className = "coding-review-actions";
    const actionLabels = {
      reviewed: CR.markReviewed,
      changes_suggested: CR.markChanges,
      resolved: CR.markResolved,
      open: CR.reopen,
    };
    for (const next of reviewActions(review)) {
      actions.append(actionButton(actionLabels[next] ?? next,
        () => act(RPCS.setCodingCodeReviewStatus,
          { p_review: review.id, p_status: next },
          CR.statusDone, CR.statusFailed)));
    }
    if (review.isRequester) {
      actions.append(actionButton(CR.deleteLabel ?? "",
        async () => {
          if (!confirm(CR.deleteConfirm ?? "")) return;
          await act(RPCS.deleteCodingCodeReview,
            { p_review: review.id },
            CR.deleted, CR.deleteFailed);
        }));
    }
    if (actions.childNodes.length) box.append(actions);
    return box;
  }

  function render() {
    const drafts = {};
    list.querySelectorAll("[data-cr-draft]").forEach((input) => {
      if (input.value) drafts[input.dataset.crDraft] = input.value;
    });
    const lists = buildReviewLists(reviews);
    tabs.replaceChildren();
    for (const [id, label] of CR.lists ?? []) {
      const tab = text("button",
        id === activeList ? "is-active" : "",
        fill(CR.listCount, {
          label, count: (lists[id] ?? []).length,
        }));
      tab.type = "button";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected",
        id === activeList ? "true" : "false");
      tab.addEventListener("click", () => {
        activeList = id;
        render();
      });
      tabs.append(tab);
    }
    const filterWrap = el("language-filter-wrap");
    const filterSelect = el("language-filter");
    el("language-filter-label").textContent =
      CR.languageFilter?.label ?? "";
    const present = reviewLanguages(reviews);
    if (languageFilter
        && !present.some(([value]) => value === languageFilter)) {
      languageFilter = "";
    }
    filterWrap.hidden = !languageFilterEnabled || !present.length;
    filterSelect.replaceChildren();
    const allOption = document.createElement("option");
    allOption.value = "";
    allOption.textContent = CR.languageFilter?.allLabel ?? "";
    filterSelect.append(allOption);
    for (const [value, label] of present) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      filterSelect.append(option);
    }
    filterSelect.value = languageFilter;
    const query = el("search").value;
    const rows = filterReviews(
      filterReviewsByLanguage(
        lists[activeList] ?? [],
        languageFilterEnabled ? languageFilter : ""), query)
      .map((review) => ({
        ...review, languageLabel: languageLabel(review),
      }));
    list.replaceChildren();
    if (!rows.length) {
      const emptyByList = {
        toMe: CR.emptyToMe, mine: CR.emptyMine,
        resolved: CR.emptyResolved,
      };
      list.append(text("p", "coding-problem-empty",
        query.trim() ? (CR.emptySearch ?? "")
          : languageFilterEnabled && languageFilter
            ? (CR.languageFilter?.empty ?? "")
            : (emptyByList[activeList] ?? "")));
      return;
    }
    for (const review of rows) {
      list.append(renderReview(review, drafts));
    }
  }

  el("search").addEventListener("input", () => render());
  el("language-filter").addEventListener("change", (event) => {
    languageFilter = event.target.value;
    render();
    if (languageFilter && !languageFilterCounted) {
      languageFilterCounted = true;
      void supabase.rpc(
        RPCS.recordCodingCodeReviewLanguageFilter)
        .catch(() => {});
    }
  });
  el("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
  });
  el("create").addEventListener("submit", async (event) => {
    event.preventDefault();
    const reviewer = normaliseUsername(el("reviewer").value);
    const title = el("review-title").value.trim();
    const link = el("link").value.trim();
    const code = el("code").value;
    const note = el("note").value.trim();
    if (!reviewer || !title || !code.trim()
        || (link && !isSafeReviewLink(link))) {
      message.textContent = CR.createFailed ?? "";
      return;
    }
    const createButton = el("create-btn");
    createButton.disabled = true;
    const result = await act(RPCS.createCodingCodeReview, {
      p_reviewer_username: reviewer,
      p_title: title,
      p_link: link,
      p_language: languageSelect.value,
      p_code: code,
      p_note: note,
    }, () => fill(CR.created, { username: reviewer }),
      CR.createFailed);
    createButton.disabled = false;
    if (result) {
      el("reviewer").value = "";
      el("review-title").value = "";
      el("link").value = "";
      el("code").value = "";
      el("note").value = "";
      activeList = "mine";
      render();
    }
  });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      signedIn = true;
      const { data: result, error } = await supabase.rpc(
        RPCS.myCodingCodeReviews, { p_count_view: !counted });
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      counted = true;
      languageFilterEnabled =
        result?.languageFilterEnabled !== false;
      if (!languageFilterEnabled) languageFilter = "";
      panel.hidden = false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      signature = nextSignature;
      reviews = Array.isArray(result?.reviews)
        ? result.reviews : [];
      if (message.textContent === (CR.loading ?? "")) {
        message.textContent = "";
      }
      render();
    } catch (error) {
      console.warn("Code reviews could not load.", error);
      if (signedIn) {
        panel.hidden = false;
        if (!counted) message.textContent = CR.failed ?? "";
      }
    }
  }
  void load();
  window.setInterval(() => { void load(); },
    LIVE?.homeTickMs ?? 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void load();
  });
}
