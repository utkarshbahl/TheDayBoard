// Academics doubt sessions (v585 BIG): signed-in panel
// where helpers opt in with subjects/topics and
// availability, and a learner requests a session from a
// specific helper by @username. Distinct from study
// partner matching and resource requests. Copy and
// limits central in ACADEMICS.doubtSessions. Signed-out
// hides the tab (no sign-in prompt, no public counts);
// all text is rendered with textContent only, and each
// side's private notes come back only to their author.
import { RPCS, TABLES, CHANNELS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const DS = ACADEMICS.doubtSessions ?? {};
const panel = document.querySelector("#doubtSessionsView");
const tab = document.querySelector("#doubtSessionsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value ?? "")),
    text ?? "");
  // Pure helpers (unit-tested by extraction): which list a
  // session belongs to, search matching, future-time check.
  function doubtSessionInList(session, list) {
    if (!session) return false;
    if (list === "mine") {
      return Boolean(session.mine) && session.status !== "completed";
    }
    if (list === "tome") {
      return Boolean(session.helping) && session.status !== "completed";
    }
    if (list === "completed") return session.status === "completed";
    return false;
  }
  function doubtMatchesSearch(entry, query) {
    const key = String(query ?? "").trim().toLowerCase().replace(/^@+/, "");
    if (!key) return true;
    return [entry?.subject, entry?.topic, entry?.subjects, entry?.topics,
      entry?.availability, entry?.username, entry?.learnerUsername,
      entry?.helperUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Subject filter (v586 SMALL): subjects present in
  // helpers (comma-separated) and sessions, deduped
  // case-insensitively; an entry matches on its subject.
  function doubtSubjectsPresent(helpers, sessions) {
    const seen = new Map();
    const add = (value) => {
      const label = String(value ?? "").trim();
      if (label && !seen.has(label.toLowerCase())) {
        seen.set(label.toLowerCase(), label);
      }
    };
    for (const helper of helpers ?? []) {
      String(helper?.subjects ?? "").split(",").forEach(add);
    }
    for (const session of sessions ?? []) add(session?.subject);
    return [...seen.values()]
      .sort((a, b) => a.localeCompare(b));
  }
  function doubtMatchesSubject(entry, subject) {
    const key = String(subject ?? "").trim().toLowerCase();
    if (!key) return true;
    if (String(entry?.subject ?? "").trim().toLowerCase() === key) {
      return true;
    }
    return String(entry?.subjects ?? "").split(",")
      .some((value) => value.trim().toLowerCase() === key);
  }
  function doubtTimeValid(value, nowMs, maxDaysAhead) {
    const time = new Date(value ?? "").getTime();
    if (!Number.isFinite(time)) return false;
    const max = nowMs + (Number(maxDaysAhead) || 90) * 86400000;
    return time > nowMs && time <= max;
  }
  const when = (value) => {
    const date = new Date(value ?? "");
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined,
        { dateStyle: "medium", timeStyle: "short" }) : "";
  };

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-ds-kicker></p><h2></h2></div><p data-ds-hint></p></div>
    <p class="timetable-class"><strong data-ds-helper-title></strong></p>
    <p class="timetable-class" data-ds-helper-hint></p>
    <form class="timetable-form" data-ds-helper-form>
      <label><span data-ds-helper-subjects-label></span><input name="subjects" data-ds-helper-subjects></label>
      <label><span data-ds-helper-topics-label></span><input name="topics" data-ds-helper-topics></label>
      <label><span data-ds-availability-label></span><input name="availability" data-ds-availability></label>
      <button type="submit" class="timetable-add" data-ds-opt-in></button>
      <button type="button" class="timetable-delete" data-ds-opt-out hidden></button>
    </form>
    <p class="timetable-class"><strong data-ds-request-title></strong></p>
    <form class="timetable-form" data-ds-request-form>
      <label><span data-ds-helper-username-label></span><input name="helper" required data-ds-helper-username></label>
      <label><span data-ds-subject-label></span><input name="subject" required data-ds-subject></label>
      <label><span data-ds-topic-label></span><input name="topic" required data-ds-topic></label>
      <label><span data-ds-question-label></span><input name="question" required data-ds-question></label>
      <label><span data-ds-preferred-label></span><input name="preferred" type="datetime-local" required data-ds-preferred></label>
      <button type="submit" class="timetable-add" data-ds-request></button>
    </form>
    <p class="timetable-status" data-ds-message role="status"></p>
    <p class="timetable-class" data-ds-search-row>
      <label><span data-ds-search-label></span>
      <input type="search" data-ds-search></label>
    </p>
    <p class="timetable-class" data-ds-subject-filter-row hidden>
      <label><span data-ds-subject-filter-label></span>
      <select data-ds-subject-filter></select></label>
    </p>
    <p class="timetable-class" data-ds-lists></p>
    <div class="timetable-week" data-ds-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-ds-kicker]").textContent = DS.kicker ?? "";
  panel.querySelector("h2").textContent = DS.title ?? "";
  q("[data-ds-hint]").textContent = DS.hint ?? "";
  if (tab && DS.tabLabel) tab.textContent = DS.tabLabel;
  q("[data-ds-helper-title]").textContent = DS.helperTitle ?? "";
  q("[data-ds-helper-hint]").textContent = DS.helperHint ?? "";
  q("[data-ds-request-title]").textContent = DS.requestTitle ?? "";
  const helperForm = q("[data-ds-helper-form]");
  const requestForm = q("[data-ds-request-form]");
  const fields = [
    ["helper-subjects", DS.helperSubjectsLabel,
      DS.helperSubjectsPlaceholder, DS.helperSubjectsMaxLength],
    ["helper-topics", DS.helperTopicsLabel,
      DS.helperTopicsPlaceholder, DS.helperTopicsMaxLength],
    ["availability", DS.availabilityLabel,
      DS.availabilityPlaceholder, DS.availabilityMaxLength],
    ["helper-username", DS.helperUsernameLabel,
      DS.helperUsernamePlaceholder, 41],
    ["subject", DS.subjectLabel, DS.subjectPlaceholder,
      DS.subjectMaxLength],
    ["topic", DS.topicLabel, DS.topicPlaceholder, DS.topicMaxLength],
    ["question", DS.questionLabel, DS.questionPlaceholder,
      DS.questionMaxLength],
  ];
  for (const [name, label, placeholder, max] of fields) {
    q(`[data-ds-${name}-label]`).textContent = label ?? "";
    const input = q(`[data-ds-${name}]`);
    input.placeholder = placeholder ?? "";
    input.maxLength = max ?? 200;
  }
  q("[data-ds-preferred-label]").textContent = DS.preferredLabel ?? "";
  const optInButton = q("[data-ds-opt-in]");
  optInButton.textContent = DS.optInLabel ?? "";
  const optOutButton = q("[data-ds-opt-out]");
  optOutButton.textContent = DS.optOutLabel ?? "";
  const requestButton = q("[data-ds-request]");
  requestButton.textContent = DS.requestLabel ?? "";
  const message = q("[data-ds-message]");
  const searchRow = q("[data-ds-search-row]");
  const searchInput = q("[data-ds-search]");
  q("[data-ds-search-label]").textContent = DS.searchLabel ?? "";
  searchInput.placeholder = DS.searchPlaceholder ?? "";
  searchInput.maxLength = DS.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", DS.searchLabel ?? "");
  const subjectFilterRow = q("[data-ds-subject-filter-row]");
  const subjectFilterSelect = q("[data-ds-subject-filter]");
  q("[data-ds-subject-filter-label]").textContent =
    DS.subjectFilter?.label ?? "";
  subjectFilterSelect.setAttribute("aria-label",
    DS.subjectFilter?.label ?? "");
  const listsRow = q("[data-ds-lists]");
  const list = q("[data-ds-list]");

  let helpers = [];
  let sessions = [];
  let myHelper = null;
  let enabled = true;
  let loaded = false;
  let failed = false;
  let activeList = "helpers";
  let searchQuery = "";
  let subjectFilter = "";
  let subjectFilterEnabled = true;
  let subjectFilterCounted = false;
  let signature = "";
  const noteDrafts = new Map();
  const rescheduleDrafts = new Map();
  const busy = new Set();

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }
  function note(text) {
    const empty = document.createElement("p");
    empty.className = "timetable-empty";
    empty.textContent = text;
    list.append(empty);
  }
  function line(text, strong = false) {
    const el = document.createElement("p");
    el.className = "timetable-class";
    if (strong) {
      const bold = document.createElement("strong");
      bold.textContent = text;
      el.append(bold);
    } else el.textContent = text;
    return el;
  }
  function actionButton(label, onClick, disabled = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "timetable-delete";
    button.textContent = label ?? "";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function runAction(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? DS.actionFailed ?? "";
      render();
      return false;
    }
    message.textContent = doneText ?? "";
    await load(false, true);
    return true;
  }

  function renderHelper(helper) {
    list.append(line(fill(DS.helperLine,
      { username: helper.username ?? "" }), true));
    list.append(line(fill(DS.canHelpLine, {
      subjects: helper.subjects ?? "", topics: helper.topics ?? "",
    })));
    if (helper.availability) {
      list.append(line(fill(DS.availabilityLine,
        { availability: helper.availability })));
    }
    if (enabled) {
      const actions = document.createElement("p");
      actions.className = "timetable-class";
      actions.append(actionButton(DS.requestFromLabel, () => {
        requestForm.helper.value = `@${helper.username ?? ""}`;
        message.textContent = DS.requestFromDone ?? "";
        requestForm.subject.focus();
      }));
      list.append(actions);
    }
  }

  function renderNoteForm(session) {
    const wrap = document.createElement("p");
    wrap.className = "timetable-class";
    const label = document.createElement("label");
    const text = document.createElement("span");
    text.textContent = session.mine
      ? (DS.learnerNoteLabel ?? "") : (DS.helperNoteLabel ?? "");
    const area = document.createElement("textarea");
    area.value = noteDrafts.get(session.id) ?? session.myNote ?? "";
    area.placeholder = DS.notePlaceholder ?? "";
    area.maxLength = DS.noteMaxLength ?? 1000;
    area.setAttribute("aria-label", text.textContent);
    area.addEventListener("input", () => {
      noteDrafts.set(session.id, area.value);
    });
    label.append(text, area);
    const save = actionButton(DS.saveNoteLabel, async () => {
      const ok = await runAction(`note:${session.id}`,
        RPCS.saveAcademicsDoubtSessionNote,
        { p_session_id: session.id, p_note: area.value.trim() },
        DS.noteSaved, DS.noteFailed);
      if (ok) noteDrafts.delete(session.id);
    }, busy.has(`note:${session.id}`));
    wrap.append(label, save);
    return wrap;
  }

  function renderSession(session) {
    const other = session.mine
      ? session.helperUsername : session.learnerUsername;
    list.append(line(fill(DS.sessionLine, {
      subject: session.subject ?? "", topic: session.topic ?? "",
    }), true));
    list.append(line(fill(DS.withLine, {
      username: other ?? "",
      status: DS.statusLabels?.[session.status] ?? session.status,
    })));
    if (session.question) {
      list.append(line(fill(DS.questionLine,
        { question: session.question })));
    }
    if (session.status === "rescheduled" && session.scheduledAt) {
      list.append(line(fill(DS.rescheduledLine,
        { when: when(session.scheduledAt) })));
    } else if (session.scheduledAt
        && ["accepted", "completed"].includes(session.status)) {
      list.append(line(fill(DS.scheduledLine,
        { when: when(session.scheduledAt) })));
    } else if (session.preferredAt) {
      list.append(line(fill(DS.preferredLine,
        { when: when(session.preferredAt) })));
    }
    const actions = document.createElement("p");
    actions.className = "timetable-class";
    const respond = (action, scheduledAt, doneText) => void runAction(
      `${action}:${session.id}`, RPCS.respondAcademicsDoubtSession,
      { p_session_id: session.id, p_action: action,
        p_scheduled_at: scheduledAt ?? null },
      doneText, DS.actionFailed);
    if (enabled && session.helping && session.status === "requested") {
      actions.append(actionButton(DS.acceptLabel,
        () => respond("accept", null, DS.accepted),
        busy.has(`accept:${session.id}`)));
    }
    if (enabled && session.mine && session.status === "rescheduled") {
      actions.append(actionButton(DS.acceptTimeLabel,
        () => respond("accept", null, DS.accepted),
        busy.has(`accept:${session.id}`)));
    }
    if (session.helping
        && ["requested", "rescheduled"].includes(session.status)) {
      actions.append(actionButton(DS.declineLabel,
        () => respond("decline", null, DS.declined),
        busy.has(`decline:${session.id}`)));
    }
    if (enabled && session.helping && session.status === "accepted") {
      actions.append(actionButton(DS.completeLabel,
        () => respond("complete", null, DS.completedDone),
        busy.has(`complete:${session.id}`)));
    }
    if (["requested", "accepted", "rescheduled"]
        .includes(session.status)) {
      actions.append(actionButton(DS.cancelLabel,
        () => respond("cancel", null, DS.cancelled),
        busy.has(`cancel:${session.id}`)));
    }
    if (actions.childElementCount) list.append(actions);
    if (enabled && session.helping
        && ["requested", "accepted"].includes(session.status)) {
      const wrap = document.createElement("p");
      wrap.className = "timetable-class";
      const label = document.createElement("label");
      const text = document.createElement("span");
      text.textContent = DS.rescheduleTimeLabel ?? "";
      const input = document.createElement("input");
      input.type = "datetime-local";
      input.value = rescheduleDrafts.get(session.id) ?? "";
      input.setAttribute("aria-label", DS.rescheduleTimeLabel ?? "");
      input.addEventListener("input", () => {
        rescheduleDrafts.set(session.id, input.value);
      });
      label.append(text, input);
      wrap.append(label, actionButton(DS.rescheduleLabel, () => {
        if (!doubtTimeValid(input.value, Date.now(), DS.maxDaysAhead)) {
          message.textContent = DS.actionFailed ?? "";
          return;
        }
        respond("reschedule",
          new Date(input.value).toISOString(), DS.rescheduled);
      }, busy.has(`reschedule:${session.id}`)));
      list.append(wrap);
    }
    if (["accepted", "completed"].includes(session.status)) {
      list.append(renderNoteForm(session));
    }
  }

  function render() {
    helperForm.hidden = !enabled && !myHelper?.active;
    optInButton.hidden = !enabled;
    optOutButton.hidden = !myHelper?.active;
    requestForm.hidden = !enabled;
    searchRow.hidden = !enabled;
    const subjectsPresent = doubtSubjectsPresent(helpers, sessions);
    if (subjectFilter && !subjectsPresent.some((subject) =>
        subject.toLowerCase() === subjectFilter.toLowerCase())) {
      subjectFilter = "";
    }
    subjectFilterRow.hidden = !enabled || !subjectFilterEnabled
      || !subjectsPresent.length;
    subjectFilterSelect.replaceChildren();
    const allOption = document.createElement("option");
    allOption.value = "";
    allOption.textContent = DS.subjectFilter?.allLabel ?? "";
    subjectFilterSelect.append(allOption);
    for (const subject of subjectsPresent) {
      const option = document.createElement("option");
      option.value = subject;
      option.textContent = subject;
      subjectFilterSelect.append(option);
    }
    subjectFilterSelect.value = subjectFilter;
    const activeSubject = enabled && subjectFilterEnabled
      ? subjectFilter : "";
    if (!enabled && activeList === "helpers") activeList = "mine";
    listsRow.replaceChildren();
    for (const [value, label] of DS.lists ?? []) {
      if (!enabled && value === "helpers") continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "timetable-delete";
      button.textContent = value === activeList ? `${label} ✓` : label;
      button.setAttribute("aria-pressed", String(value === activeList));
      button.addEventListener("click", () => {
        activeList = value;
        render();
      });
      listsRow.append(button);
    }
    list.replaceChildren();
    if (!loaded) { note(DS.loading ?? ""); return; }
    if (failed && !helpers.length && !sessions.length) {
      note(DS.unavailable ?? "");
      return;
    }
    if (!enabled) note(DS.featureOff ?? "");
    if (myHelper?.active && activeList === "helpers") {
      note(DS.youHelpLine ?? "");
    }
    const searching = Boolean(searchQuery.trim());
    if (activeList === "helpers") {
      const visible = helpers.filter((helper) =>
        doubtMatchesSearch(helper, searchQuery)
        && doubtMatchesSubject(helper, activeSubject));
      if (!visible.length) {
        note(searching ? (DS.emptySearch ?? "")
          : activeSubject ? (DS.subjectFilter?.empty ?? "")
          : (DS.empty?.helpers ?? ""));
        return;
      }
      for (const helper of visible) renderHelper(helper);
      return;
    }
    const visible = sessions.filter((session) =>
      doubtSessionInList(session, activeList)
      && doubtMatchesSearch(session, searchQuery)
      && doubtMatchesSubject(session, activeSubject));
    if (!visible.length) {
      note(searching ? (DS.emptySearch ?? "")
        : activeSubject ? (DS.subjectFilter?.empty ?? "")
        : (DS.empty?.[activeList] ?? ""));
      return;
    }
    for (const session of visible) renderSession(session);
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(
        RPCS.myAcademicsDoubtSessions, { p_count_view: countView });
      if (error) throw error;
      const nextHelpers = Array.isArray(result?.helpers)
        ? result.helpers : [];
      const nextSessions = Array.isArray(result?.sessions)
        ? result.sessions : [];
      const nextMine = result?.myHelper ?? null;
      const nextEnabled = result?.enabled !== false;
      const nextSubjectFilter =
        result?.subjectFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextSubjectFilter, nextMine,
          nextHelpers, nextSessions]);
      enabled = nextEnabled;
      subjectFilterEnabled = nextSubjectFilter;
      if (!subjectFilterEnabled) subjectFilter = "";
      helpers = nextHelpers;
      sessions = nextSessions;
      myHelper = nextMine;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        if (myHelper && document.activeElement?.closest(
            "[data-ds-helper-form]") == null) {
          helperForm.subjects.value = myHelper.subjects ?? "";
          helperForm.topics.value = myHelper.topics ?? "";
          helperForm.availability.value = myHelper.availability ?? "";
        }
        render();
      }
    } catch (error) {
      console.warn("Doubt sessions could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  helperForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const subjects = helperForm.subjects.value.trim();
    const topics = helperForm.topics.value.trim();
    const availability = helperForm.availability.value.trim();
    if (!subjects || !topics || !availability
        || subjects.length > (DS.helperSubjectsMaxLength ?? 160)
        || topics.length > (DS.helperTopicsMaxLength ?? 240)
        || availability.length > (DS.availabilityMaxLength ?? 160)) {
      message.textContent = DS.helperFailed ?? "";
      return;
    }
    optInButton.disabled = true;
    const ok = await runAction("opt-in",
      RPCS.saveAcademicsDoubtHelper, {
        p_subjects: subjects, p_topics: topics,
        p_availability: availability, p_active: true,
      }, DS.optedIn, DS.helperFailed);
    optInButton.disabled = false;
    if (ok) activeList = "helpers";
  });
  optOutButton.addEventListener("click", async () => {
    optOutButton.disabled = true;
    await runAction("opt-out", RPCS.saveAcademicsDoubtHelper, {
      p_subjects: myHelper?.subjects ?? "",
      p_topics: myHelper?.topics ?? "",
      p_availability: myHelper?.availability ?? "",
      p_active: false,
    }, DS.optedOut, DS.helperFailed);
    optOutButton.disabled = false;
  });

  requestForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const helper = requestForm.helper.value.trim().replace(/^@+/, "");
    const subject = requestForm.subject.value.trim();
    const topic = requestForm.topic.value.trim();
    const question = requestForm.question.value.trim();
    const preferred = requestForm.preferred.value;
    if (!helper || !subject || !topic || !question
        || subject.length > (DS.subjectMaxLength ?? 80)
        || topic.length > (DS.topicMaxLength ?? 120)
        || question.length > (DS.questionMaxLength ?? 400)
        || !doubtTimeValid(preferred, Date.now(), DS.maxDaysAhead)) {
      message.textContent = DS.requestFailed ?? "";
      return;
    }
    requestButton.disabled = true;
    requestButton.textContent = DS.requestingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.requestAcademicsDoubtSession, {
        p_helper_username: helper, p_subject: subject, p_topic: topic,
        p_question: question,
        p_preferred_at: new Date(preferred).toISOString(),
      });
    requestButton.disabled = false;
    requestButton.textContent = DS.requestLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = DS.requestFailed ?? "";
      return;
    }
    requestForm.reset();
    message.textContent = DS.requested ?? "";
    activeList = "mine";
    await load(false, true);
  });

  subjectFilterSelect.addEventListener("change", () => {
    subjectFilter = subjectFilterSelect.value;
    render();
    if (subjectFilter && !subjectFilterCounted) {
      subjectFilterCounted = true;
      void supabase.rpc(
        RPCS.recordAcademicsDoubtSessionSubjectFilter)
        .catch(() => {});
    }
  });
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.academicsDoubtSessionsLive
        || "academics-doubt-sessions-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsDoubtHelpers },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsDoubtSessions },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsDoubtSessionNotes },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(DS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
