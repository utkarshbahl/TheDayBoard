// Placements referral request board (v603 BIG):
// signed-in Placements panel labelled Referral
// requests. Post a request (company, role, central
// type, optional validated job/resume links, deadline,
// note); open requests are visible to signed-in people
// (blocked pairs excluded server-side) who offer to
// refer with a note. The requester accepts one offer
// (the rest are declined), the referrer marks
// referred, the requester confirms, either participant
// cancels accepted/referred with a reason, and after
// completion each participant's private note comes
// back only to its author. Offer details are
// participant-only in the RPC/RLS. Copy and limits
// central in PLACEMENTS.referralRequests. Signed-out
// hides the panel (no sign-in prompt, no public
// counts); all text rendered with textContent.
import { RPCS, TABLES, CHANNELS, PLACEMENTS }
  from "./config.js";
import { supabase } from "./supabase.js";

const RR = PLACEMENTS.referralRequests ?? {};
const RRTF = RR.typeFilter ?? {};
const panel = document.querySelector("#placementReferral");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): list
  // membership, search matching, link/deadline checks,
  // and which actions each person may take.
  function referralInList(request, list) {
    if (!request) return false;
    if (list === "open") {
      return request.status === "open"
        && !request.expired && !request.mine;
    }
    if (list === "mine") {
      return Boolean(request.mine)
        && ["open", "accepted", "referred"]
          .includes(request.status);
    }
    if (list === "referring") {
      return Boolean(request.referring)
        && ["open", "accepted", "referred"]
          .includes(request.status);
    }
    if (list === "completed") {
      return ["completed", "cancelled", "closed"]
        .includes(request.status)
        && (Boolean(request.mine)
          || (request.offers ?? []).some(
            (offer) => offer.mine));
    }
    return false;
  }
  function referralMatchesSearch(request, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [request?.company, request?.role,
      request?.requesterUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Pure type filter (unit-tested by extraction):
  // All, or requests of that central type.
  function filterReferralByType(requests, type) {
    if (!type || type === "all") return requests ?? [];
    return (requests ?? []).filter(
      (request) => request.jobType === type);
  }
  function referralLinkValid(value) {
    const link = String(value ?? "").trim();
    return !link || /^https?:\/\/[^\s]+$/i.test(link);
  }
  function referralDeadlineValid(value, todayIso,
      maxDays) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
      return false;
    }
    const day = Date.parse(`${value}T00:00:00Z`);
    const today = Date.parse(`${todayIso}T00:00:00Z`);
    if (!Number.isFinite(day)
        || !Number.isFinite(today)) return false;
    return day >= today
      && day <= today + (Number(maxDays) || 90) * 86400000;
  }
  function referralActions(request, enabled) {
    const actions = [];
    if (!request) return actions;
    const myOffer = (request.offers ?? [])
      .find((offer) => offer.mine
        && offer.status === "offered");
    if (enabled && !request.mine
        && request.status === "open" && !request.expired
        && !myOffer) actions.push("offer");
    if (myOffer && request.status === "open") {
      actions.push("withdraw");
    }
    if (enabled && request.acceptedReferrer
        && request.status === "accepted") {
      actions.push("referred");
    }
    if (enabled && request.mine
        && request.status === "referred") {
      actions.push("confirm");
    }
    if (request.mine && request.status === "open") {
      actions.push("close");
    }
    if ((request.mine || request.acceptedReferrer)
        && ["accepted", "referred"]
          .includes(request.status)) {
      actions.push("cancel");
    }
    return actions;
  }
  const dateLabel = (value) => {
    const date = new Date(`${value ?? ""}T00:00:00`);
    return Number.isFinite(date.getTime())
      ? date.toLocaleDateString(undefined,
        { dateStyle: "medium" }) : "";
  };

  panel.innerHTML = `
    <p class="placement-tracker-title" data-rr-title></p>
    <p class="placement-tracker-intro" data-rr-intro></p>
    <p class="placement-tracker-intro" data-rr-off hidden></p>
    <form class="placement-tracker-form" data-rr-post>
      <label><span data-rr-company-label></span><input data-rr-company required autocomplete="off"></label>
      <label><span data-rr-role-label></span><input data-rr-role required autocomplete="off"></label>
      <label><span data-rr-type-label></span><select data-rr-type></select></label>
      <label><span data-rr-joblink-label></span><input data-rr-joblink inputmode="url" autocomplete="off"></label>
      <label><span data-rr-resumelink-label></span><input data-rr-resumelink inputmode="url" autocomplete="off"></label>
      <label><span data-rr-deadline-label></span><input data-rr-deadline type="date" required></label>
      <label><span data-rr-note-label></span><textarea data-rr-note rows="2"></textarea></label>
      <button type="submit" data-rr-post-btn></button>
    </form>
    <p class="placement-tracker-status" data-rr-message role="status"></p>
    <div class="placement-mock-tabs" data-rr-tabs role="tablist"></div>
    <div class="placement-mock-tabs" data-rr-type-filter></div>
    <form class="placement-tracker-form" data-rr-search-form>
      <label><span data-rr-search-label></span><input data-rr-search type="search" autocomplete="off"></label>
    </form>
    <div data-rr-list></div>`;
  const el = (name) => panel.querySelector(`[data-rr-${name}]`);
  el("title").textContent = RR.title ?? "";
  el("intro").textContent = RR.intro ?? "";
  el("off").textContent = RR.featureOff ?? "";
  const fields = [
    ["company", RR.companyLabel, RR.companyPlaceholder,
      RR.companyMax],
    ["role", RR.roleLabel, RR.rolePlaceholder, RR.roleMax],
    ["joblink", RR.jobLinkLabel, RR.jobLinkPlaceholder,
      RR.linkMax],
    ["resumelink", RR.resumeLinkLabel,
      RR.resumeLinkPlaceholder, RR.linkMax],
    ["note", RR.noteLabel, RR.notePlaceholder, RR.noteMax],
  ];
  for (const [name, label, placeholder, max] of fields) {
    el(`${name}-label`).textContent = label ?? "";
    el(name).placeholder = placeholder ?? "";
    el(name).maxLength = max ?? 200;
  }
  el("type-label").textContent = RR.typeLabel ?? "";
  el("deadline-label").textContent = RR.deadlineLabel ?? "";
  const typeSelect = el("type");
  for (const type of RR.types ?? []) {
    const option = document.createElement("option");
    option.value = type;
    option.textContent = type;
    typeSelect.append(option);
  }
  el("post-btn").textContent = RR.postLabel ?? "";
  el("search-label").textContent = RR.searchLabel ?? "";
  el("search").placeholder = RR.searchPlaceholder ?? "";
  el("search").maxLength = RR.searchMax ?? 120;
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  const typeFilterRow = el("type-filter");
  message.textContent = RR.loading ?? "";

  let requests = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let signedIn = false;
  let activeList = (RR.lists ?? [])[0]?.[0] ?? "open";
  let activeType = "all";
  let typeFilterEnabled = true;
  let signature = "";
  const busy = new Set();
  const drafts = new Map();

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, key, onClick) {
    const button = text("button", "", label ?? "");
    button.type = "button";
    button.disabled = busy.has(key);
    button.addEventListener("click", () => void onClick());
    return button;
  }
  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? RR.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    signature = "";
    await load(false, true);
    return true;
  }
  const updateRequest = (request, action, reason,
      doneText) => runAction(`${action}:${request.id}`,
    RPCS.updatePlacementReferralRequest,
    { p_request_id: request.id, p_action: action,
      p_reason: reason ?? "" },
    doneText, RR.actionFailed);
  const respondOffer = (offer, action, doneText) =>
    runAction(`${action}:${offer.id}`,
      RPCS.respondPlacementReferralOffer,
      { p_offer_id: offer.id, p_action: action },
      doneText, RR.actionFailed);

  function linkRow(label, href) {
    const row = document.createElement("p");
    row.className = "placement-tracker-intro";
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = label;
    row.append(anchor);
    return row;
  }

  function offerForm(request) {
    const draftKey = `offer:${request.id}`;
    const form = document.createElement("form");
    form.className = "placement-tracker-form";
    const label = document.createElement("label");
    label.append(text("span", "", RR.offerNoteLabel ?? ""));
    const input = document.createElement("input");
    input.maxLength = RR.offerNoteMax ?? 500;
    input.placeholder = RR.offerNotePlaceholder ?? "";
    input.value = drafts.get(draftKey) ?? "";
    input.setAttribute("aria-label",
      RR.offerNoteLabel ?? "");
    input.addEventListener("input",
      () => drafts.set(draftKey, input.value));
    label.append(input);
    const send = text("button", "", RR.offerLabel ?? "");
    send.type = "submit";
    send.disabled = busy.has(draftKey);
    form.append(label, send);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const ok = await runAction(draftKey,
        RPCS.offerPlacementReferral,
        { p_request_id: request.id, p_note: input.value },
        RR.offered, RR.offerFailed);
      if (ok) {
        drafts.delete(draftKey);
        activeList = "referring";
        render();
      }
    });
    return form;
  }

  function cancelForm(request) {
    const draftKey = `cancel:${request.id}`;
    const form = document.createElement("form");
    form.className = "placement-tracker-form";
    const label = document.createElement("label");
    label.append(text("span", "",
      RR.cancelReasonLabel ?? ""));
    const input = document.createElement("input");
    input.required = true;
    input.maxLength = RR.cancelReasonMax ?? 300;
    input.placeholder = RR.cancelReasonPlaceholder ?? "";
    input.value = drafts.get(draftKey) ?? "";
    input.setAttribute("aria-label",
      RR.cancelReasonLabel ?? "");
    input.addEventListener("input",
      () => drafts.set(draftKey, input.value));
    label.append(input);
    const send = text("button", "", RR.cancelLabel ?? "");
    send.type = "submit";
    send.disabled = busy.has(draftKey);
    form.append(label, send);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const reason = input.value.trim();
      if (!reason) {
        message.textContent = RR.actionFailed ?? "";
        return;
      }
      const ok = await updateRequest(request, "cancel",
        reason, RR.cancelledDone);
      if (ok) drafts.delete(draftKey);
    });
    return form;
  }

  function privateNoteForm(request) {
    const draftKey = `note:${request.id}`;
    const wrap = document.createElement("div");
    wrap.append(text("p", "placement-tracker-title",
      RR.privateNoteTitle ?? ""));
    const form = document.createElement("form");
    form.className = "placement-tracker-form";
    const label = document.createElement("label");
    label.append(text("span", "",
      RR.privateNoteLabel ?? ""));
    const area = document.createElement("textarea");
    area.rows = 3;
    area.value = drafts.get(draftKey)
      ?? request.myPrivateNote ?? "";
    area.placeholder = RR.privateNotePlaceholder ?? "";
    area.maxLength = RR.privateNoteMax ?? 2000;
    area.setAttribute("aria-label",
      RR.privateNoteLabel ?? "");
    area.addEventListener("input",
      () => drafts.set(draftKey, area.value));
    label.append(area);
    const save = text("button", "",
      RR.savePrivateNoteLabel ?? "");
    save.type = "submit";
    save.disabled = busy.has(draftKey);
    form.append(label, save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const ok = await runAction(draftKey,
        RPCS.savePlacementReferralPrivateNote,
        { p_request_id: request.id, p_note: area.value },
        RR.privateNoteSaved, RR.privateNoteFailed);
      if (ok) drafts.delete(draftKey);
    });
    wrap.append(form);
    return wrap;
  }

  function renderRequest(request) {
    const box = document.createElement("div");
    box.className = "placement-diary-company";
    box.append(text("p", "placement-diary-company-name",
      fill(RR.requestLine, {
        company: request.company ?? "",
        role: request.role ?? "",
        status: RR.statusLabels?.[request.status]
          ?? request.status ?? "",
      })));
    box.append(text("p", "placement-tracker-intro",
      fill(RR.peopleLine, {
        username: request.requesterUsername ?? "",
        type: request.jobType ?? "",
      })));
    box.append(text("p", "placement-tracker-intro",
      request.expired
        ? (RR.expiredLine ?? "")
        : fill(RR.deadlineLine,
          { date: dateLabel(request.deadline) })));
    if (request.note) {
      box.append(text("p", "placement-tracker-intro",
        fill(RR.noteLine, { note: request.note })));
    }
    if (request.jobLink
        && referralLinkValid(request.jobLink)) {
      box.append(linkRow(RR.jobLinkLabelShort ?? "",
        request.jobLink));
    }
    if (request.resumeLink
        && referralLinkValid(request.resumeLink)) {
      box.append(linkRow(RR.resumeLinkLabelShort ?? "",
        request.resumeLink));
    }
    if (request.status === "cancelled"
        && request.cancelReason) {
      box.append(text("p", "placement-tracker-intro",
        fill(RR.cancelReasonLine,
          { reason: request.cancelReason })));
    }
    const offers = request.offers ?? [];
    if (request.mine && offers.length) {
      box.append(text("p", "placement-tracker-title",
        RR.offersTitle ?? ""));
      const ul = document.createElement("ul");
      ul.className = "placement-tracker-list";
      for (const offer of offers) {
        const li = document.createElement("li");
        li.append(text("span", "", fill(RR.offerLine, {
          username: offer.referrerUsername ?? "",
          status: RR.offerStatusLabels?.[offer.status]
            ?? offer.status ?? "",
        })));
        if (offer.note) {
          li.append(text("span",
            "placement-tracker-intro",
            fill(RR.offerNoteLine,
              { note: offer.note })));
        }
        if (offer.status === "offered"
            && request.status === "open") {
          if (enabled) {
            li.append(actionButton(RR.acceptOfferLabel,
              `accept:${offer.id}`,
              () => respondOffer(offer, "accept",
                RR.offerAccepted)));
          }
          li.append(actionButton(RR.declineOfferLabel,
            `decline:${offer.id}`,
            () => respondOffer(offer, "decline",
              RR.offerDeclined)));
        }
        ul.append(li);
      }
      box.append(ul);
    } else if (!request.mine && offers.length) {
      for (const offer of offers) {
        box.append(text("p", "placement-tracker-intro",
          fill(RR.offerLine, {
            username: offer.referrerUsername ?? "",
            status: RR.offerStatusLabels?.[offer.status]
              ?? offer.status ?? "",
          })));
      }
    }
    const actions = referralActions(request, enabled);
    const row = document.createElement("p");
    row.className = "placement-mock-actions";
    for (const action of actions) {
      if (action === "offer" || action === "cancel") {
        continue;
      }
      if (action === "withdraw") {
        const myOffer = offers.find((offer) => offer.mine
          && offer.status === "offered");
        if (myOffer) {
          row.append(actionButton(RR.withdrawOfferLabel,
            `withdraw:${myOffer.id}`,
            () => respondOffer(myOffer, "withdraw",
              RR.offerWithdrawn)));
        }
      } else if (action === "referred") {
        row.append(actionButton(RR.referredLabel,
          `referred:${request.id}`,
          () => updateRequest(request, "referred", "",
            RR.referredDone)));
      } else if (action === "confirm") {
        row.append(actionButton(RR.confirmLabel,
          `confirm:${request.id}`,
          () => updateRequest(request, "confirm", "",
            RR.confirmedDone)));
      } else if (action === "close") {
        row.append(actionButton(RR.closeLabel,
          `close:${request.id}`,
          () => updateRequest(request, "close", "",
            RR.closedDone)));
      }
    }
    if (row.childNodes.length) box.append(row);
    if (actions.includes("offer")) {
      box.append(offerForm(request));
    }
    if (actions.includes("cancel")) {
      box.append(cancelForm(request));
    }
    if (request.status === "completed"
        && (request.mine || request.acceptedReferrer)) {
      box.append(privateNoteForm(request));
    }
    return box;
  }

  function render() {
    el("post").hidden = !enabled;
    el("off").hidden = enabled;
    tabs.replaceChildren();
    for (const [id, label] of RR.lists ?? []) {
      const tab = text("button",
        id === activeList ? "is-active" : "", label);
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
    typeFilterRow.replaceChildren();
    typeFilterRow.hidden = !typeFilterEnabled;
    typeFilterRow.setAttribute("aria-label",
      RRTF.label ?? "");
    if (typeFilterEnabled) {
      for (const type of [RRTF.allLabel ?? "All",
          ...(RR.types ?? [])]) {
        const value = type === (RRTF.allLabel ?? "All")
          ? "all" : type;
        const chip = text("button",
          value === activeType ? "is-active" : "", type);
        chip.type = "button";
        chip.setAttribute("aria-pressed",
          String(value === activeType));
        chip.addEventListener("click", () => {
          if (activeType === value) return;
          activeType = value;
          render();
          // Count only; never which type was picked.
          void Promise.resolve(supabase.rpc(
            RPCS.recordPlacementReferralTypeFilter))
            .catch(() => {});
        });
        typeFilterRow.append(chip);
      }
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "placement-tracker-empty",
        RR.loading ?? ""));
      return;
    }
    if (failed && !requests.length) {
      list.append(text("p", "placement-tracker-empty",
        RR.failed ?? ""));
      return;
    }
    const query = el("search").value;
    const rows = filterReferralByType(requests,
      typeFilterEnabled ? activeType : "all")
      .filter((request) =>
        referralInList(request, activeList)
        && referralMatchesSearch(request, query));
    if (!rows.length) {
      list.append(text("p", "placement-tracker-empty",
        typeFilterEnabled && activeType !== "all"
          ? (RRTF.empty ?? "")
          : query.trim() ? (RR.emptySearch ?? "")
            : (RR.empty?.[activeList] ?? "")));
      return;
    }
    for (const request of rows) {
      list.append(renderRequest(request));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      signedIn = true;
      const { data: result, error } = await supabase.rpc(
        RPCS.myPlacementReferralRequests,
        { p_count_view: countView });
      if (error) throw error;
      panel.hidden = false;
      enabled = result?.enabled !== false;
      typeFilterEnabled =
        result?.typeFilterEnabled !== false;
      if (!typeFilterEnabled) activeType = "all";
      const next = Array.isArray(result?.requests)
        ? result.requests : [];
      const nextSignature = JSON.stringify(
        [enabled, typeFilterEnabled, next]);
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        requests = next;
        if (message.textContent === (RR.loading ?? "")) {
          message.textContent = "";
        }
        render();
      }
    } catch (error) {
      console.warn("Referral requests could not load.",
        error);
      loaded = true;
      failed = true;
      if (signedIn) {
        panel.hidden = false;
        message.textContent = RR.failed ?? "";
        render();
      }
    }
  }

  el("search").addEventListener("input", () => render());
  el("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
  });
  el("post").addEventListener("submit", async (event) => {
    event.preventDefault();
    const company = el("company").value.trim();
    const role = el("role").value.trim();
    const type = typeSelect.value;
    const jobLink = el("joblink").value.trim();
    const resumeLink = el("resumelink").value.trim();
    const deadline = el("deadline").value;
    const note = el("note").value.trim();
    const todayIso = new Date().toLocaleDateString("en-CA",
      { timeZone: "Asia/Kolkata" });
    if (!company || !role
        || !(RR.types ?? []).includes(type)
        || !referralLinkValid(jobLink)
        || !referralLinkValid(resumeLink)
        || jobLink.length > (RR.linkMax ?? 500)
        || resumeLink.length > (RR.linkMax ?? 500)
        || note.length > (RR.noteMax ?? 500)
        || !referralDeadlineValid(deadline, todayIso,
          RR.maxDeadlineDays)) {
      message.textContent = RR.postFailed ?? "";
      return;
    }
    const button = el("post-btn");
    button.disabled = true;
    button.textContent = RR.postingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.postPlacementReferralRequest, {
        p_company: company, p_role: role,
        p_job_type: type, p_job_link: jobLink,
        p_resume_link: resumeLink, p_deadline: deadline,
        p_note: note,
      });
    button.disabled = false;
    button.textContent = RR.postLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = RR.postFailed ?? "";
      return;
    }
    el("post").reset();
    message.textContent = RR.posted ?? "";
    activeList = "mine";
    signature = "";
    await load(false, true);
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } = await supabase.auth
        .getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.placementReferralRequestsLive
        || "placement-referral-requests-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.placementReferralRequests },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.placementReferralOffers },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.placementReferralPrivateNotes },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(RR.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
