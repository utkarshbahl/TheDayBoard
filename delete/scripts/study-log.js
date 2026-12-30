// Academics study log: own study sessions (subject + minutes),
// plain text and private. Copy central in ACADEMICS.studyLog.
// Signed-out / feature off shows nothing (no sign-in prompt, no
// public counts); the tab hides with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const SL = ACADEMICS.studyLog ?? {};
const WEEKLY = SL.weekly ?? {};
const STREAK = SL.streak ?? {};
const STREAKCOPY = STREAK.copy ?? {};
const panel = document.querySelector("#studyLogView");
const tab = document.querySelector("#studyLogTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const istToday = () => new Intl.DateTimeFormat("en-CA",
    { timeZone: "Asia/Kolkata" }).format(new Date());
  // Pure totals (unit-tested by extraction): today's minutes,
  // all-time minutes and session count from own entries only.
  function studyTotals(entries, today) {
    return {
      todayMinutes: entries
        .filter((entry) => entry.studiedOn === today)
        .reduce((sum, entry) => sum + entry.minutes, 0),
      totalMinutes: entries
        .reduce((sum, entry) => sum + entry.minutes, 0),
      sessions: entries.length,
    };
  }
  // Pure weekly total (unit-tested by extraction): minutes and
  // sessions in the Mon-Sun week containing today (IST date).
  function studyWeekTotals(entries, today) {
    const day = new Date(`${today}T00:00:00Z`);
    const monday = new Date(day);
    monday.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    const from = monday.toISOString().slice(0, 10);
    const to = sunday.toISOString().slice(0, 10);
    const week = entries.filter(
      (entry) => entry.studiedOn >= from && entry.studiedOn <= to);
    return {
      weekMinutes: week.reduce((sum, entry) => sum + entry.minutes, 0),
      weekSessions: week.length,
    };
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-study-kicker></p><h2></h2></div><p data-study-hint></p></div>
    <form class="timetable-form" data-study-form>
      <label><span data-study-subject-label></span><input name="subject" required data-study-subject></label>
      <label><span data-study-minutes-label></span><input name="minutes" type="number" min="1" step="1" required inputmode="numeric" data-study-minutes></label>
      <button type="submit" class="timetable-add" data-study-add></button>
    </form>
    <p class="timetable-status" data-study-status role="status"></p>
    <p class="timetable-class" data-study-summary hidden></p>
    <p class="timetable-class" data-study-weekly hidden></p>
    <div data-study-streak hidden></div>
    <div class="timetable-week" data-study-list></div>`;
  panel.querySelector("[data-study-kicker]").textContent = SL.kicker ?? "";
  panel.querySelector("h2").textContent = SL.title ?? "";
  panel.querySelector("[data-study-hint]").textContent = SL.hint ?? "";
  panel.querySelector("[data-study-subject-label]").textContent =
    SL.subjectLabel ?? "";
  const subjectInput = panel.querySelector("[data-study-subject]");
  subjectInput.placeholder = SL.subjectPlaceholder ?? "";
  subjectInput.maxLength = SL.subjectMaxLength ?? 80;
  panel.querySelector("[data-study-minutes-label]").textContent =
    SL.minutesLabel ?? "";
  panel.querySelector("[data-study-minutes]").max = SL.maxMinutes ?? 1440;
  const addButton = panel.querySelector("[data-study-add]");
  addButton.textContent = SL.addLabel ?? "";
  if (tab && SL.tabLabel) tab.textContent = SL.tabLabel;
  const status = panel.querySelector("[data-study-status]");
  const summary = panel.querySelector("[data-study-summary]");
  const weekly = panel.querySelector("[data-study-weekly]");
  let weeklyEnabled = true, weeklyCounted = false;
  let streakEnabled = true, streakCounted = false, streakCopyEnabled = true;
  const streakBox = panel.querySelector("[data-study-streak]");
  const list = panel.querySelector("[data-study-list]");
  let entries = [];

  function hideAll() {
    panel.dataset.studyHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  // Pure streak calendar (unit-tested by extraction): heat
  // cells for the last weeks (Mon-Sun columns, ending today)
  // plus current/longest streak from own entries only. A
  // streak counts back from today, or yesterday if today is
  // not logged yet, so it does not break during the day.
  function buildStudyStreak(entries, today, weeks, thresholds) {
    const byDay = new Map();
    entries.forEach((entry) => byDay.set(entry.studiedOn,
      (byDay.get(entry.studiedOn) || 0) + entry.minutes));
    const iso = (date) => date.toISOString().slice(0, 10);
    const todayDate = new Date(`${today}T00:00:00Z`);
    const monday = new Date(todayDate);
    monday.setUTCDate(todayDate.getUTCDate()
      - ((todayDate.getUTCDay() + 6) % 7) - (weeks - 1) * 7);
    const cells = [];
    for (let offset = 0; offset < weeks * 7; offset += 1) {
      const date = new Date(monday);
      date.setUTCDate(monday.getUTCDate() + offset);
      const key = iso(date);
      const minutes = key <= today ? (byDay.get(key) || 0) : 0;
      cells.push({ date: key, minutes, future: key > today,
        level: thresholds.filter((limit) => minutes >= limit).length });
    }
    const active = [...byDay.keys()].filter((key) => key <= today).sort();
    let longest = 0, run = 0, previous = null;
    active.forEach((key) => {
      const gap = previous
        ? (Date.parse(`${key}T00:00:00Z`)
          - Date.parse(`${previous}T00:00:00Z`)) / 86400000 : 0;
      run = gap === 1 ? run + 1 : 1;
      longest = Math.max(longest, run);
      previous = key;
    });
    let current = 0;
    const cursor = new Date(todayDate);
    if (!byDay.has(today)) cursor.setUTCDate(cursor.getUTCDate() - 1);
    while (byDay.has(iso(cursor))) {
      current += 1;
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    const shown = cells.filter((cell) => !cell.future);
    return { cells, current, longest,
      activeDays: shown.filter((cell) => cell.minutes > 0).length,
      days: shown.length,
      bestMinutes: Math.max(0, ...shown.map((cell) => cell.minutes)) };
  }
  function renderStreak() {
    streakBox.hidden = !streakEnabled;
    if (!streakEnabled) { streakBox.replaceChildren(); return; }
    const weeks = Math.max(1, Number(STREAK.weeks) || 12);
    const data = buildStudyStreak(entries, istToday(), weeks,
      Array.isArray(STREAK.heatThresholds) ? STREAK.heatThresholds : []);
    const title = document.createElement("p");
    title.className = "timetable-class";
    title.textContent = STREAK.title ?? "";
    const summary = document.createElement("p");
    summary.className = "timetable-class";
    summary.textContent = entries.length
      ? fill(STREAK.summary, data) : (STREAK.empty ?? "");
    const grid = document.createElement("div");
    grid.className = "study-streak-grid";
    grid.style.setProperty("--study-streak-weeks", String(weeks));
    data.cells.forEach((cell) => {
      const node = document.createElement("span");
      node.className = "study-streak-cell";
      node.dataset.level = String(cell.future ? 0 : cell.level);
      const when = new Date(`${cell.date}T00:00:00Z`)
        .toLocaleDateString(undefined,
          { day: "numeric", month: "short", timeZone: "UTC" });
      node.title = fill(cell.minutes > 0
        ? STREAK.dayLine : STREAK.emptyDayLine,
        { date: when, minutes: cell.minutes });
      grid.append(node);
    });
    const legend = document.createElement("p");
    legend.className = "timetable-class";
    legend.textContent = `${STREAK.legendLess ?? ""} \u00b7 ${STREAK.legendMore ?? ""}`;
    const parts = [title, summary, grid, legend];
    // Copy study streak (STREAK.copy): summary as plain text,
    // clipboard only; only a count of real copies is recorded.
    if (streakCopyEnabled && entries.length) {
      const copyButton = document.createElement("button");
      copyButton.type = "button";
      copyButton.className = "timetable-delete";
      copyButton.textContent = STREAKCOPY.label ?? "";
      copyButton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(
            `${STREAKCOPY.heading ?? ""}\n${summary.textContent}`);
          copyButton.textContent = STREAKCOPY.copiedLabel ?? "";
          void supabase.rpc(RPCS.recordStudyStreakCopy);
        } catch {
          copyButton.textContent = STREAKCOPY.failedLabel ?? "";
        }
        setTimeout(() => {
          copyButton.textContent = STREAKCOPY.label ?? "";
        }, Number(STREAKCOPY.feedbackMs) || 2500);
      });
      parts.push(copyButton);
    }
    streakBox.replaceChildren(...parts);
    if (!streakCounted) {
      streakCounted = true;
      void supabase.rpc(RPCS.recordStudyStreakCalendarView);
    }
  }
  function render() {
    summary.hidden = !entries.length;
    if (entries.length) {
      summary.textContent = fill(SL.summaryLine,
        studyTotals(entries, istToday()));
    }
    weekly.hidden = !weeklyEnabled;
    if (weeklyEnabled) {
      weekly.textContent = fill(WEEKLY.line,
        studyWeekTotals(entries, istToday()));
      if (!weeklyCounted) {
        weeklyCounted = true;
        void supabase.rpc(RPCS.recordStudyLogWeeklyView);
      }
    }
    renderStreak();
    list.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = SL.empty ?? "";
      list.append(empty);
      return;
    }
    entries.forEach((entry) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      const when = new Date(`${entry.studiedOn}T00:00:00Z`)
        .toLocaleDateString(undefined,
          { day: "numeric", month: "short", timeZone: "UTC" });
      text.textContent = fill(SL.line, {
        date: when, subject: entry.subject, minutes: entry.minutes,
      });
      line.append(text);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = SL.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteStudySession,
          { p_id: entry.id });
        if (error) {
          status.textContent = SL.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        entries = entries.filter((item) => item.id !== entry.id);
        status.textContent = SL.deletedLabel ?? "";
        render();
      });
      line.append(remove);
      list.append(line);
    });
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(RPCS.myStudyLog);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      weeklyEnabled = result?.weeklyEnabled !== false;
      streakEnabled = result?.streakEnabled !== false;
      streakCopyEnabled = result?.streakCopyEnabled !== false;
      entries = Array.isArray(result?.entries) ? result.entries : [];
      render();
    } catch (error) {
      console.warn("Study log could not load.", error);
      status.textContent = SL.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-study-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const subject = form.subject.value.trim();
      const minutes = Math.trunc(Number(form.minutes.value) || 0);
      if (!subject || minutes < 1 || minutes > (SL.maxMinutes ?? 1440)) {
        status.textContent = SL.failedLabel ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = SL.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addStudySession, { p_subject: subject, p_minutes: minutes });
      addButton.disabled = false;
      addButton.textContent = SL.addLabel ?? "";
      if (error || !result?.entry) {
        status.textContent = SL.failedLabel ?? "";
        return;
      }
      entries = [result.entry, ...entries];
      form.reset();
      status.textContent = SL.addedLabel ?? "";
      render();
    });

  void load();
}
