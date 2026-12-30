// Academics marks tracker: own marks (subject, test, scored,
// total), plain text and private. Copy central in ACADEMICS.marks.
// Signed-out / feature off shows nothing (no sign-in prompt, no
// public counts); the tab hides with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const MK = ACADEMICS.marks ?? {};
const MKF = MK.filter ?? {};
const MTF = MK.trendForecast ?? {};
const MTCOPY = MTF.copy ?? {};
const panel = document.querySelector("#marksView");
const tab = document.querySelector("#marksTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): trim trailing .0.
  function formatMark(value) {
    const number = Number(value) || 0;
    return Number.isInteger(number) ? String(number)
      : String(Math.round(number * 100) / 100);
  }
  function marksSummary(entries) {
    const scored = entries.reduce(
      (sum, entry) => sum + (Number(entry.scored) || 0), 0);
    const total = entries.reduce(
      (sum, entry) => sum + (Number(entry.total) || 0), 0);
    return { count: entries.length, scored, total,
      pct: total > 0 ? Math.round((scored / total) * 1000) / 10 : 0 };
  }
  function sortMarks(entries) {
    return [...entries].sort((a, b) =>
      String(a.subject).localeCompare(String(b.subject))
      || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
  }
  // Subject filter (ACADEMICS.marks.filter): own subjects only,
  // on this device; summary follows the shown entries.
  function marksSubjects(entries) {
    return [...new Set(entries.map((entry) => String(entry.subject)))].sort(
      (a, b) => a.localeCompare(b));
  }
  function filterMarks(entries, subject) {
    return subject
      ? entries.filter((entry) => String(entry.subject) === subject)
      : entries;
  }
  // Trend forecast (ACADEMICS.marks.trendForecast): per own
  // subject with enough tests, straight-line fit over test
  // percentages oldest to newest; forecast is the next point
  // on that line clamped 0-100. Dipping subjects first.
  function marksTrendForecast(entries, minTests, steadyBand) {
    const bySubject = new Map();
    for (const entry of entries) {
      const total = Number(entry.total) || 0;
      if (total <= 0) continue;
      const subject = String(entry.subject);
      if (!bySubject.has(subject)) bySubject.set(subject, []);
      bySubject.get(subject).push({
        pct: ((Number(entry.scored) || 0) / total) * 100,
        createdAt: String(entry.createdAt ?? ""),
      });
    }
    const round1 = (value) => Math.round(value * 10) / 10;
    const rows = [];
    for (const [subject, tests] of bySubject) {
      if (tests.length < minTests) continue;
      tests.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const n = tests.length;
      const meanX = (n - 1) / 2;
      const meanY = tests.reduce((sum, t) => sum + t.pct, 0) / n;
      let num = 0, den = 0;
      tests.forEach((t, i) => {
        num += (i - meanX) * (t.pct - meanY);
        den += (i - meanX) ** 2;
      });
      const slope = den > 0 ? num / den : 0;
      const forecast = Math.max(0, Math.min(100,
        meanY + slope * (n - meanX)));
      rows.push({
        subject, tests: n, slope: round1(slope),
        direction: slope > steadyBand ? "improving"
          : slope < -steadyBand ? "dipping" : "steady",
        latest: round1(tests[n - 1].pct),
        average: round1(meanY),
        best: round1(Math.max(...tests.map((t) => t.pct))),
        forecast: round1(forecast),
        change: round1(tests[n - 1].pct - tests[0].pct),
      });
    }
    rows.sort((a, b) => a.slope - b.slope
      || a.subject.localeCompare(b.subject));
    return {
      rows,
      improving: rows.filter((r) => r.direction === "improving").length,
      steady: rows.filter((r) => r.direction === "steady").length,
      dipping: rows.filter((r) => r.direction === "dipping").length,
    };
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-mk-kicker></p><h2></h2></div><p data-mk-hint></p></div>
    <form class="timetable-form" data-mk-form>
      <label><span data-mk-subject-label></span><input name="subject" required data-mk-subject></label>
      <label><span data-mk-title-label></span><input name="title" required data-mk-title></label>
      <label><span data-mk-scored-label></span><input name="scored" type="number" min="0" step="any" required data-mk-scored></label>
      <label><span data-mk-total-label></span><input name="total" type="number" min="0" step="any" required data-mk-total></label>
      <button type="submit" class="timetable-add" data-mk-add></button>
    </form>
    <p class="timetable-status" data-mk-message role="status"></p>
    <label data-mk-filter-row hidden><span data-mk-filter-label></span><select data-mk-filter></select></label>
    <p class="timetable-class" data-mk-summary hidden></p>
    <div data-mk-trend hidden></div>
    <div class="timetable-week" data-mk-list></div>`;
  panel.querySelector("[data-mk-kicker]").textContent = MK.kicker ?? "";
  panel.querySelector("h2").textContent = MK.title ?? "";
  panel.querySelector("[data-mk-hint]").textContent = MK.hint ?? "";
  panel.querySelector("[data-mk-subject-label]").textContent =
    MK.subjectLabel ?? "";
  const subjectInput = panel.querySelector("[data-mk-subject]");
  subjectInput.placeholder = MK.subjectPlaceholder ?? "";
  subjectInput.maxLength = MK.subjectMaxLength ?? 80;
  panel.querySelector("[data-mk-title-label]").textContent =
    MK.titleLabel ?? "";
  const titleInput = panel.querySelector("[data-mk-title]");
  titleInput.placeholder = MK.titlePlaceholder ?? "";
  titleInput.maxLength = MK.titleMaxLength ?? 80;
  panel.querySelector("[data-mk-scored-label]").textContent =
    MK.scoredLabel ?? "";
  panel.querySelector("[data-mk-total-label]").textContent =
    MK.totalLabel ?? "";
  const addButton = panel.querySelector("[data-mk-add]");
  addButton.textContent = MK.addLabel ?? "";
  if (tab && MK.tabLabel) tab.textContent = MK.tabLabel;
  const message = panel.querySelector("[data-mk-message]");
  const summary = panel.querySelector("[data-mk-summary]");
  const list = panel.querySelector("[data-mk-list]");
  const filterRow = panel.querySelector("[data-mk-filter-row]");
  const filterSelect = panel.querySelector("[data-mk-filter]");
  const trendBox = panel.querySelector("[data-mk-trend]");
  panel.querySelector("[data-mk-filter-label]").textContent = MKF.label ?? "";
  let entries = [];
  let filterEnabled = true;
  let trendEnabled = true;
  let trendCopyEnabled = true;
  let trendRecorded = false;
  let filterSubject = "";
  filterSelect.addEventListener("change", () => {
    filterSubject = filterSelect.value;
    if (filterSubject) {
      supabase.rpc(RPCS.recordMarksFilter).then(() => {}, () => {});
    }
    render();
  });

  function hideAll() {
    panel.dataset.marksHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  // Copy marks trend (MTF.copy): the panel above as plain text,
  // clipboard only; only a count of copies is recorded.
  function marksTrendRowLines(row) {
    const directionLabel = {
      improving: MTF.improvingLabel, steady: MTF.steadyLabel,
      dipping: MTF.dippingLabel,
    };
    return [
      fill(MTF.line, {
        subject: row.subject,
        direction: directionLabel[row.direction] ?? row.direction,
        latest: formatMark(row.latest),
        average: formatMark(row.average),
        best: formatMark(row.best),
        forecast: formatMark(row.forecast),
      }),
      fill(MTF.detailLine, {
        tests: row.tests,
        change: row.change > 0
          ? fill(MTF.changeUp, { points: formatMark(row.change) })
          : row.change < 0
            ? fill(MTF.changeDown,
                { points: formatMark(-row.change) })
            : (MTF.changeFlat ?? ""),
      }),
    ];
  }
  function buildMarksTrendCopyText(result) {
    const lines = [MTCOPY.heading ?? "",
      fill(MTF.summaryLine, {
        subjects: result.rows.length, improving: result.improving,
        steady: result.steady, dipping: result.dipping,
      }), ""];
    for (const row of result.rows) {
      lines.push(...marksTrendRowLines(row));
    }
    return lines.join("\n");
  }

  function renderTrend() {
    const result = trendEnabled
      ? marksTrendForecast(entries, MTF.minTests ?? 2,
          MTF.steadyBand ?? 1)
      : { rows: [] };
    trendBox.hidden = !trendEnabled || !entries.length;
    trendBox.replaceChildren();
    if (trendBox.hidden) return;
    const add = (text, cls = "timetable-class") => {
      const el = document.createElement("p");
      el.className = cls; el.textContent = text; trendBox.append(el);
    };
    add(MTF.title ?? "");
    add(MTF.hint ?? "");
    if (!result.rows.length) {
      add(fill(MTF.needMore, { min: MTF.minTests ?? 2 }));
      return;
    }
    add(fill(MTF.summaryLine, {
      subjects: result.rows.length, improving: result.improving,
      steady: result.steady, dipping: result.dipping,
    }));
    if (trendCopyEnabled) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "timetable-delete";
      copyBtn.textContent = MTCOPY.label ?? "";
      copyBtn.addEventListener("click", async () => {
        if (!trendEnabled || !trendCopyEnabled) return;
        try {
          await navigator.clipboard.writeText(
            buildMarksTrendCopyText(result));
          copyBtn.textContent = MTCOPY.copiedLabel ?? "";
          void supabase.rpc(RPCS.recordMarksTrendCopy,
            { p_subjects: result.rows.length }).then(() => {}, () => {});
        } catch {
          copyBtn.textContent = MTCOPY.failedLabel ?? "";
        }
        setTimeout(() => {
          copyBtn.textContent = MTCOPY.label ?? "";
        }, MTCOPY.feedbackMs ?? 2500);
      });
      const copyRow = document.createElement("p");
      copyRow.className = "timetable-class";
      copyRow.append(copyBtn);
      trendBox.append(copyRow);
    }
    for (const row of result.rows) {
      for (const line of marksTrendRowLines(row)) add(line);
    }
    if (!trendRecorded) {
      trendRecorded = true;
      supabase.rpc(RPCS.recordMarksTrendForecastView,
        { p_subjects: result.rows.length }).then(() => {}, () => {});
    }
  }

  function render() {
    entries = sortMarks(entries);
    renderTrend();
    const subjects = marksSubjects(entries);
    if (!subjects.includes(filterSubject)) filterSubject = "";
    filterRow.hidden = !(filterEnabled && subjects.length > 1);
    if (!filterRow.hidden) {
      filterSelect.replaceChildren();
      const all = document.createElement("option");
      all.value = "";
      all.textContent = MKF.allLabel ?? "";
      filterSelect.append(all);
      subjects.forEach((subject) => {
        const option = document.createElement("option");
        option.value = subject;
        option.textContent = subject;
        filterSelect.append(option);
      });
      filterSelect.value = filterSubject;
    }
    const shown = filterMarks(entries, filterRow.hidden ? "" : filterSubject);
    const totals = marksSummary(shown);
    summary.hidden = !shown.length;
    if (shown.length) {
      summary.textContent = fill(MK.summaryLine, {
        count: totals.count, pct: formatMark(totals.pct),
        scored: formatMark(totals.scored),
        total: formatMark(totals.total),
      });
    }
    list.replaceChildren();
    if (!shown.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = entries.length ? (MKF.empty ?? "") : (MK.empty ?? "");
      list.append(empty);
      return;
    }
    shown.forEach((entry) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      const pct = Number(entry.total) > 0
        ? Math.round((Number(entry.scored) / Number(entry.total)) * 1000) / 10
        : 0;
      text.textContent = fill(MK.line, {
        subject: entry.subject, title: entry.title,
        scored: formatMark(entry.scored), total: formatMark(entry.total),
        pct: formatMark(pct),
      });
      line.append(text);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = MK.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteMark,
          { p_id: entry.id });
        if (error) {
          message.textContent = MK.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        entries = entries.filter((item) => item.id !== entry.id);
        message.textContent = MK.deletedLabel ?? "";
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
      const { data: result, error } = await supabase.rpc(RPCS.myMarks);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      entries = Array.isArray(result?.entries) ? result.entries : [];
      filterEnabled = result?.filterEnabled !== false;
      trendEnabled = result?.trendEnabled !== false;
      trendCopyEnabled = result?.trendCopyEnabled !== false;
      render();
    } catch (error) {
      console.warn("Marks could not load.", error);
      message.textContent = MK.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-mk-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const subject = form.subject.value.trim();
      const title = form.title.value.trim();
      const scored = Number(form.scored.value);
      const total = Number(form.total.value);
      if (!subject || !title || !Number.isFinite(scored)
          || !Number.isFinite(total) || scored < 0 || total <= 0
          || scored > total || total > (MK.maxTotal ?? 10000)) {
        message.textContent = MK.failedLabel ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = MK.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addMark, {
          p_subject: subject, p_title: title,
          p_scored: scored, p_total: total,
        });
      addButton.disabled = false;
      addButton.textContent = MK.addLabel ?? "";
      if (error || !result?.entry) {
        message.textContent = MK.failedLabel ?? "";
        return;
      }
      entries = [result.entry, ...entries];
      form.reset();
      message.textContent = MK.addedLabel ?? "";
      render();
    });

  void load();
}
