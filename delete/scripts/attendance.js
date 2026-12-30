// Academics attendance tracker: own subjects, present/absent counts
// and percentage, plain text and private. Copy central in
// ACADEMICS.attendance. Signed-out / feature off shows nothing (no
// sign-in prompt, no public counts); the tab hides with the panel.
import { RPCS, ACADEMICS, TABLES, SITE_SETTING_KEYS } from "./config.js";
import { supabase } from "./supabase.js";

const ATT = ACADEMICS.attendance ?? {};
const panel = document.querySelector("#attendanceView");
const tab = document.querySelector("#attendanceTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text ?? "");
  const percent = (present, absent) => {
    const total = present + absent;
    return total ? Math.round((present / total) * 1000) / 10 : null;
  };

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker">MY ATTENDANCE</p><h2></h2></div><p data-att-hint></p></div>
    <form class="timetable-form" data-att-form>
      <label><span data-att-subject-label></span><input name="subject" maxlength="80" required data-att-subject></label>
      <label><span data-att-present-label></span><input name="present" type="number" min="0" step="1" value="0" inputmode="numeric"></label>
      <label><span data-att-absent-label></span><input name="absent" type="number" min="0" step="1" value="0" inputmode="numeric"></label>
      <button type="submit" class="timetable-add" data-att-add></button>
    </form>
    <p class="timetable-status" data-att-status role="status"></p>
    <p class="timetable-class" data-att-overall hidden></p>
    <div class="timetable-form" data-att-search-row hidden>
      <label><span data-att-search-label></span><input type="search" autocomplete="off" data-att-search></label>
      <button type="button" class="timetable-add" data-att-search-clear hidden></button>
    </div>
    <div class="timetable-week" data-att-list></div>
    <div data-att-forecast hidden>
      <div class="academic-help-heading"><div><p class="section-kicker">FORECAST</p><h2 data-att-forecast-title></h2></div><p data-att-forecast-hint></p></div>
      <form class="timetable-form" data-att-forecast-form>
        <label><span data-att-forecast-target-label></span><input name="target" type="number" step="1" inputmode="numeric" data-att-forecast-target></label>
        <label><span data-att-forecast-remaining-label></span><input name="remaining" type="number" step="1" inputmode="numeric" data-att-forecast-remaining></label>
        <button type="submit" class="timetable-add" data-att-forecast-save></button>
        <button type="button" class="timetable-add" data-att-forecast-clear hidden></button>
        <button type="button" class="timetable-add" data-att-forecast-copy hidden></button>
      </form>
      <div class="timetable-week" data-att-forecast-list></div>
    </div>`;
  panel.querySelector("h2").textContent = ATT.title ?? "";
  panel.querySelector("[data-att-hint]").textContent = ATT.hint ?? "";
  panel.querySelector("[data-att-subject-label]").textContent = ATT.subjectLabel ?? "";
  panel.querySelector("[data-att-subject]").placeholder = ATT.subjectPlaceholder ?? "";
  panel.querySelector("[data-att-present-label]").textContent = ATT.presentLabel ?? "";
  panel.querySelector("[data-att-absent-label]").textContent = ATT.absentLabel ?? "";
  const addButton = panel.querySelector("[data-att-add]");
  addButton.textContent = ATT.addLabel ?? "";
  if (tab && ATT.tabLabel) tab.textContent = ATT.tabLabel;
  const status = panel.querySelector("[data-att-status]");
  const overall = panel.querySelector("[data-att-overall]");
  const list = panel.querySelector("[data-att-list]");
  const SEARCH = ATT.search ?? {};
  const searchRow = panel.querySelector("[data-att-search-row]");
  const searchInput = panel.querySelector("[data-att-search]");
  const searchClear = panel.querySelector("[data-att-search-clear]");
  panel.querySelector("[data-att-search-label]").textContent = SEARCH.label ?? "";
  searchInput.placeholder = SEARCH.placeholder ?? "";
  searchClear.textContent = SEARCH.clearLabel ?? "";
  const FORECAST = ATT.forecast ?? {};
  const forecastWrap = panel.querySelector("[data-att-forecast]");
  const forecastList = panel.querySelector("[data-att-forecast-list]");
  const forecastTarget = panel.querySelector("[data-att-forecast-target]");
  const forecastRemaining = panel.querySelector("[data-att-forecast-remaining]");
  const forecastSave = panel.querySelector("[data-att-forecast-save]");
  const forecastClear = panel.querySelector("[data-att-forecast-clear]");
  const forecastCopy = panel.querySelector("[data-att-forecast-copy]");
  const FORECAST_COPY = FORECAST.copy ?? {};
  panel.querySelector("[data-att-forecast-title]").textContent = FORECAST.title ?? "";
  panel.querySelector("[data-att-forecast-hint]").textContent = FORECAST.hint ?? "";
  panel.querySelector("[data-att-forecast-target-label]").textContent = FORECAST.targetLabel ?? "";
  panel.querySelector("[data-att-forecast-remaining-label]").textContent = FORECAST.remainingLabel ?? "";
  forecastTarget.min = FORECAST.minTarget ?? 50;
  forecastTarget.max = FORECAST.maxTarget ?? 100;
  forecastTarget.value = FORECAST.defaultTarget ?? 75;
  forecastRemaining.min = 0;
  forecastRemaining.max = FORECAST.maxRemaining ?? 500;
  forecastRemaining.value = FORECAST.defaultRemaining ?? 20;
  forecastSave.textContent = FORECAST.saveLabel ?? "";
  forecastClear.textContent = FORECAST.clearLabel ?? "";
  forecastCopy.textContent = FORECAST_COPY.label ?? "";
  let forecastEnabled = true;
  let forecastCopyEnabled = true;
  let forecastSaved = false;
  let subjects = [];
  let bunkEnabled = true;
  let bunkCounted = false;
  let searchEnabled = true;
  let searchQuery = "";
  let searchTimer = null, searchCountedKey = "";
  // Bunk math (pure): can miss floor(present/target - total) more
  // and stay >= target; below target, attend ceil((target*total -
  // present) / (1 - target)) in a row to get back.
  const bunkLine = (present, absent) => {
    const BUNK = ATT.bunk ?? {};
    const target = (BUNK.targetPercent ?? 75) / 100;
    const total = present + absent;
    if (!total || !bunkEnabled) return "";
    const fillBunk = (text, count) => (text ?? "")
      .replace("{count}", count)
      .replace("{target}", BUNK.targetPercent ?? 75);
    if (present / total >= target) {
      const canMiss = Math.floor(present / target - total + 1e-9);
      return canMiss <= 0 ? fillBunk(BUNK.canMissNone, 0)
        : canMiss === 1 ? fillBunk(BUNK.canMissOne, 1)
        : fillBunk(BUNK.canMiss, canMiss);
    }
    const must = Math.ceil((target * total - present) / (1 - target) - 1e-9);
    return must <= 1 ? fillBunk(BUNK.mustAttendOne, 1)
      : fillBunk(BUNK.mustAttend, must);
  };
  let lastMark = null; // { id, kind } for one-tap Undo of a mistap

  function hideAll() {
    panel.dataset.attHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  // Forecast math (pure): of the next `remaining` classes in a
  // subject, how many must be attended to finish at or above
  // target%, plus final percent attending all / missing all.
  function buildAttendanceForecast(present, absent, targetPercent, remaining) {
    const total = present + absent;
    const finalTotal = total + remaining;
    const pct = (attended) => finalTotal
      ? Math.round((attended / finalTotal) * 1000) / 10 : 0;
    const best = pct(present + remaining);
    const worst = pct(present);
    if (!remaining) {
      return { state: best >= targetPercent ? "doneMet" : "doneMissed",
        need: 0, canMiss: 0, best, worst };
    }
    const need = Math.ceil((targetPercent / 100) * finalTotal - present - 1e-9);
    if (need <= 0) return { state: "safe", need: 0, canMiss: remaining, best, worst };
    if (need > remaining) {
      return { state: "impossible", need, canMiss: 0, best, worst };
    }
    return { state: "need", need, canMiss: remaining - need, best, worst };
  }
  function forecastValues() {
    const clamp = (value, min, max, fallback) => {
      const number = Math.trunc(Number(value));
      return Number.isFinite(number)
        ? Math.min(max, Math.max(min, number)) : fallback;
    };
    return {
      target: clamp(forecastTarget.value, FORECAST.minTarget ?? 50,
        FORECAST.maxTarget ?? 100, FORECAST.defaultTarget ?? 75),
      remaining: clamp(forecastRemaining.value, 0,
        FORECAST.maxRemaining ?? 500, FORECAST.defaultRemaining ?? 20),
    };
  }
  // Plain-text forecast lines, shared by the page and the
  // clipboard copy (FORECAST.copy) so they always match.
  function forecastLines() {
    const { target, remaining } = forecastValues();
    const lines = { need: FORECAST.needLine, safe: FORECAST.safeLine,
      impossible: FORECAST.impossibleLine, doneMet: FORECAST.doneMetLine,
      doneMissed: FORECAST.doneMissedLine };
    return subjects.map((row) => {
      const result = buildAttendanceForecast(
        row.present, row.absent, target, remaining);
      return fill(lines[result.state], {
        subject: row.subject, target, remaining,
        need: result.need, canMiss: result.canMiss,
        best: result.best, worst: result.worst,
      });
    });
  }
  function renderForecast() {
    forecastWrap.hidden = !forecastEnabled;
    if (!forecastEnabled) return;
    forecastClear.hidden = !forecastSaved;
    forecastCopy.hidden = !forecastCopyEnabled || !subjects.length;
    if (!forecastCopy.dataset.feedback) {
      forecastCopy.textContent = FORECAST_COPY.label ?? "";
    }
    forecastList.replaceChildren();
    if (!subjects.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = FORECAST.empty ?? "";
      forecastList.append(empty);
      return;
    }
    forecastLines().forEach((text) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      line.textContent = text;
      forecastList.append(line);
    });
  }

  function render() {
    const totalPresent = subjects.reduce((sum, row) => sum + row.present, 0);
    const totalAbsent = subjects.reduce((sum, row) => sum + row.absent, 0);
    const overallPercent = percent(totalPresent, totalAbsent);
    overall.hidden = overallPercent === null || subjects.length < 2;
    if (!overall.hidden) {
      overall.textContent = fill(ATT.overallLine, {
        percent: overallPercent, present: totalPresent, absent: totalAbsent,
      });
      const overallBunk = bunkLine(totalPresent, totalAbsent);
      if (overallBunk) overall.textContent += ` \u00b7 ${overallBunk}`;
    }
    // Subject search filters the list only; overall above always
    // covers every subject. No result count is shown.
    searchRow.hidden = !searchEnabled || subjects.length < 2;
    searchClear.hidden = !searchQuery;
    const query = searchEnabled ? searchQuery.trim().toLowerCase() : "";
    const shown = query
      ? subjects.filter((row) => row.subject.toLowerCase().includes(query))
      : subjects;
    list.replaceChildren();
    if (!subjects.length) {
      renderForecast();
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = ATT.empty ?? "";
      list.append(empty);
      return;
    }
    if (!shown.length) {
      renderForecast();
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = SEARCH.noMatch ?? "";
      list.append(empty);
      return;
    }
    renderForecast();
    shown.forEach((row) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      const pct = percent(row.present, row.absent);
      text.textContent = pct === null
        ? fill(ATT.lineNoClasses, { subject: row.subject })
        : fill(ATT.line, {
          subject: row.subject, percent: pct,
          present: row.present, absent: row.absent,
        });
      const bunk = bunkLine(row.present, row.absent);
      if (bunk) text.textContent += ` \u00b7 ${bunk}`;
      line.append(text);
      const mark = async (kind, delta) => {
        const { data: result, error } = await supabase.rpc(RPCS.markAttendance, {
          p_subject_id: row.id, p_kind: kind, p_delta: delta,
        });
        if (error || !result?.subject) {
          status.textContent = ATT.failedLabel ?? "";
          return;
        }
        subjects = subjects.map((item) =>
          item.id === row.id ? result.subject : item);
        lastMark = delta > 0 ? { id: row.id, kind } : null;
        status.textContent = delta < 0 ? (ATT.undone ?? "")
          : fill(kind === "present" ? ATT.markedPresent : ATT.markedAbsent,
            { subject: row.subject });
        render();
      };
      [["present", ATT.presentButton], ["absent", ATT.absentButton]]
        .forEach(([kind, label]) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "timetable-add";
          button.textContent = label ?? "";
          button.addEventListener("click", () => void mark(kind, 1));
          line.append(button);
        });
      if (lastMark?.id === row.id) {
        const undo = document.createElement("button");
        undo.type = "button";
        undo.className = "timetable-add";
        undo.textContent = ATT.undoLabel ?? "";
        undo.addEventListener("click", () => void mark(lastMark.kind, -1));
        line.append(undo);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = ATT.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteAttendanceSubject,
          { p_subject_id: row.id });
        if (error) {
          status.textContent = ATT.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        subjects = subjects.filter((item) => item.id !== row.id);
        if (lastMark?.id === row.id) lastMark = null;
        status.textContent = "";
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
      const [bunkSetting, searchSetting, forecastSetting, forecastCopySetting, forecastPlan,
        { data: result, error }] = await Promise.all([
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.attendanceBunkEnabled).maybeSingle(),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.attendanceSubjectSearchEnabled)
          .maybeSingle(),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.attendanceForecastEnabled)
          .maybeSingle(),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.attendanceForecastCopyEnabled)
          .maybeSingle(),
        supabase.rpc(RPCS.myAttendanceForecast)
          .then((res) => res, () => ({ data: null })),
        supabase.rpc(RPCS.myAttendance),
      ]);
      bunkEnabled = bunkSetting.data?.value !== "false";
      searchEnabled = searchSetting.data?.value !== "false";
      forecastEnabled = forecastSetting.data?.value !== "false";
      forecastCopyEnabled = forecastCopySetting.data?.value !== "false";
      const plan = Array.isArray(forecastPlan.data)
        ? forecastPlan.data[0] : forecastPlan.data;
      if (plan && Number.isFinite(Number(plan.target_percent))) {
        forecastTarget.value = plan.target_percent;
        forecastRemaining.value = plan.remaining_classes;
        forecastSaved = true;
      }
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      subjects = Array.isArray(result?.subjects) ? result.subjects : [];
      render();
      if (bunkEnabled && subjects.length && !bunkCounted) {
        bunkCounted = true;
        void supabase.rpc(RPCS.recordAttendanceBunkUse)
          .then(() => {}, () => {});
      }
    } catch (error) {
      console.warn("Attendance could not load.", error);
      status.textContent = ATT.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-att-form]").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const subject = form.subject.value.trim();
    if (subjects.some((row) =>
      row.subject.toLowerCase() === subject.toLowerCase())) {
      status.textContent = ATT.alreadyAdded ?? "";
      return;
    }
    addButton.disabled = true;
    addButton.textContent = ATT.addingLabel ?? "";
    const { data: result, error } = await supabase.rpc(
      RPCS.addAttendanceSubject, {
        p_subject: subject,
        p_present: Math.max(0, Math.trunc(Number(form.present.value) || 0)),
        p_absent: Math.max(0, Math.trunc(Number(form.absent.value) || 0)),
      });
    addButton.disabled = false;
    addButton.textContent = ATT.addLabel ?? "";
    if (error || !result?.subject) {
      status.textContent = ATT.failedLabel ?? "";
      return;
    }
    subjects = [...subjects, result.subject].sort((a, b) =>
      a.subject.localeCompare(b.subject));
    form.reset();
    form.present.value = "0";
    form.absent.value = "0";
    status.textContent = "";
    render();
  });

  // Count a settled search once, count-only (never the text).
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
    clearTimeout(searchTimer);
    if (!searchEnabled || !searchQuery.trim()) return;
    searchTimer = setTimeout(() => {
      const key = searchQuery.trim().toLowerCase();
      if (!key || key === searchCountedKey) return;
      searchCountedKey = key;
      void supabase.rpc(RPCS.recordAttendanceSubjectSearch)
        .then(() => {}, () => {});
    }, SEARCH.debounceMs ?? 900);
  });
  searchClear.addEventListener("click", () => {
    searchQuery = "";
    searchCountedKey = "";
    searchInput.value = "";
    searchInput.focus();
    render();
  });

  // Live preview as the target / classes left change; Save keeps
  // the plan on the account, Clear removes it.
  [forecastTarget, forecastRemaining].forEach((input) =>
    input.addEventListener("input", renderForecast));
  panel.querySelector("[data-att-forecast-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!forecastEnabled) return;
      const { target, remaining } = forecastValues();
      forecastTarget.value = target;
      forecastRemaining.value = remaining;
      forecastSave.disabled = true;
      forecastSave.textContent = FORECAST.savingLabel ?? "";
      const { error } = await supabase.rpc(RPCS.saveAttendanceForecast, {
        p_target_percent: target, p_remaining_classes: remaining,
      });
      forecastSave.disabled = false;
      forecastSave.textContent = FORECAST.saveLabel ?? "";
      if (error) { status.textContent = FORECAST.failedLabel ?? ""; return; }
      forecastSaved = true;
      status.textContent = FORECAST.savedLabel ?? "";
      renderForecast();
    });
  forecastClear.addEventListener("click", async () => {
    forecastClear.disabled = true;
    const { error } = await supabase.rpc(RPCS.deleteAttendanceForecast);
    forecastClear.disabled = false;
    if (error) { status.textContent = FORECAST.failedLabel ?? ""; return; }
    forecastSaved = false;
    status.textContent = FORECAST.clearedLabel ?? "";
    renderForecast();
  });

  // Copy forecast (FORECAST.copy): own forecast as plain text,
  // clipboard only; only a count of real copies is recorded.
  forecastCopy.addEventListener("click", async () => {
    if (!forecastEnabled || !forecastCopyEnabled || !subjects.length) return;
    const { target, remaining } = forecastValues();
    const text = [fill(FORECAST_COPY.heading, { target, remaining }),
      "", ...forecastLines()].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      forecastCopy.textContent = FORECAST_COPY.copiedLabel ?? "";
      void supabase.rpc(RPCS.recordAttendanceForecastCopy)
        .then(() => {}, () => {});
    } catch {
      forecastCopy.textContent = FORECAST_COPY.failedLabel ?? "";
    }
    forecastCopy.dataset.feedback = "true";
    setTimeout(() => {
      delete forecastCopy.dataset.feedback;
      forecastCopy.textContent = FORECAST_COPY.label ?? "";
    }, FORECAST_COPY.feedbackMs ?? 2500);
  });

  void load();
}
