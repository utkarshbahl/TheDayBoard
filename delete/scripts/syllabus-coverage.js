// Academics syllabus coverage tracker: own subjects with total
// syllabus units/topics and how many are covered, each subject
// and overall as a percentage, lowest first. Plain text and
// private. Copy central in ACADEMICS.syllabusCoverage.
// Signed-out / feature off shows nothing (no sign-in prompt, no
// public counts); the tab hides with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const SC = ACADEMICS.syllabusCoverage ?? {};
const COPY = SC.copy ?? {};
const panel = document.querySelector("#syllabusCoverageView");
const tab = document.querySelector("#syllabusCoverageTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): percentage per
  // subject, lowest coverage first, overall totals and focus.
  function coveragePct(covered, total) {
    return total > 0 ? Math.round((covered / total) * 100) : 0;
  }
  function sortCoverage(entries) {
    return [...entries].sort((a, b) =>
      coveragePct(a.covered_units, a.total_units)
        - coveragePct(b.covered_units, b.total_units)
      || String(a.subject).localeCompare(String(b.subject)));
  }
  function coverageSummary(entries) {
    const total = entries.reduce((sum, e) => sum + e.total_units, 0);
    const covered = entries.reduce((sum, e) => sum + e.covered_units, 0);
    const sorted = sortCoverage(entries);
    return {
      subjects: entries.length, total, covered,
      pct: coveragePct(covered, total),
      complete: entries.filter(
        (e) => e.covered_units >= e.total_units).length,
      focus: sorted.find((e) => e.covered_units < e.total_units) ?? null,
    };
  }
  function coverageStatus(entry) {
    if (entry.covered_units >= entry.total_units) return SC.complete;
    return entry.covered_units > 0 ? SC.inProgress : SC.notStarted;
  }
  // Pure builder (unit-tested by extraction): heading, overall
  // line, then each subject lowest-coverage first.
  function buildSyllabusCoverageCopyText(rows) {
    const totals = coverageSummary(rows);
    const lines = sortCoverage(rows).map((entry) =>
      fill(SC.subjectLine, {
        subject: entry.subject,
        covered: entry.covered_units, total: entry.total_units,
        pct: coveragePct(entry.covered_units, entry.total_units),
        left: entry.total_units - entry.covered_units,
        status: coverageStatus(entry) ?? "",
      }));
    return [COPY.heading, fill(SC.overallLine, totals), "",
      ...lines].join("\n");
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-sc-kicker></p><h2></h2></div><p data-sc-hint></p></div>
    <form class="timetable-form" data-sc-form>
      <label><span data-sc-subject-label></span><input name="subject" required data-sc-subject></label>
      <label><span data-sc-total-label></span><input name="total" type="number" min="1" required data-sc-total></label>
      <label><span data-sc-covered-label></span><input name="covered" type="number" min="0" value="0" required data-sc-covered></label>
      <button type="submit" class="timetable-add" data-sc-add></button>
    </form>
    <p class="timetable-status" data-sc-message role="status"></p>
    <p class="timetable-class" data-sc-summary hidden></p>
    <p class="timetable-class" data-sc-focus hidden></p>
    <button type="button" class="timetable-add" data-sc-copy hidden></button>
    <div class="timetable-week" data-sc-list></div>`;
  panel.querySelector("[data-sc-kicker]").textContent = SC.kicker ?? "";
  panel.querySelector("h2").textContent = SC.title ?? "";
  panel.querySelector("[data-sc-hint]").textContent = SC.hint ?? "";
  panel.querySelector("[data-sc-subject-label]").textContent =
    SC.subjectLabel ?? "";
  const subjectInput = panel.querySelector("[data-sc-subject]");
  subjectInput.placeholder = SC.subjectPlaceholder ?? "";
  subjectInput.maxLength = SC.subjectMaxLength ?? 80;
  panel.querySelector("[data-sc-total-label]").textContent =
    SC.totalLabel ?? "";
  const totalInput = panel.querySelector("[data-sc-total]");
  totalInput.max = SC.maxUnits ?? 500;
  panel.querySelector("[data-sc-covered-label]").textContent =
    SC.coveredLabel ?? "";
  const coveredInput = panel.querySelector("[data-sc-covered]");
  coveredInput.max = SC.maxUnits ?? 500;
  const addButton = panel.querySelector("[data-sc-add]");
  addButton.textContent = SC.addLabel ?? "";
  if (tab && SC.tabLabel) tab.textContent = SC.tabLabel;
  const message = panel.querySelector("[data-sc-message]");
  const summary = panel.querySelector("[data-sc-summary]");
  const focus = panel.querySelector("[data-sc-focus]");
  const list = panel.querySelector("[data-sc-list]");
  const copyButton = panel.querySelector("[data-sc-copy]");
  copyButton.textContent = COPY.label ?? "";
  let entries = [];
  let copyEnabled = true;

  function hideAll() {
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  async function save(subject, total, covered) {
    const { data: result, error } = await supabase.rpc(
      RPCS.saveSyllabusCoverage, {
        p_subject: subject, p_total_units: total,
        p_covered_units: covered,
      });
    if (error || !result?.entry) return null;
    const entry = result.entry;
    entries = [...entries.filter((item) =>
      String(item.subject).toLowerCase()
        !== String(entry.subject).toLowerCase()), entry];
    return entry;
  }

  function render() {
    const totals = coverageSummary(entries);
    copyButton.hidden = !copyEnabled || !entries.length;
    if (!copyButton.dataset.feedback)
      copyButton.textContent = COPY.label ?? "";
    summary.hidden = !entries.length;
    focus.hidden = !entries.length;
    if (entries.length) {
      summary.textContent = fill(SC.overallLine, totals);
      focus.textContent = totals.focus
        ? fill(SC.focusLine, {
          subject: totals.focus.subject,
          pct: coveragePct(totals.focus.covered_units,
            totals.focus.total_units),
          left: totals.focus.total_units - totals.focus.covered_units,
        })
        : (SC.allDoneLine ?? "");
    }
    list.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = SC.empty ?? "";
      list.append(empty);
      return;
    }
    sortCoverage(entries).forEach((entry) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      text.textContent = fill(SC.subjectLine, {
        subject: entry.subject,
        covered: entry.covered_units, total: entry.total_units,
        pct: coveragePct(entry.covered_units, entry.total_units),
        left: entry.total_units - entry.covered_units,
        status: coverageStatus(entry) ?? "",
      });
      line.append(text);
      const step = async (button, covered) => {
        button.disabled = true;
        const saved = await save(
          entry.subject, entry.total_units, covered);
        message.textContent = saved
          ? (SC.savedLabel ?? "") : (SC.failedLabel ?? "");
        render();
      };
      if (entry.covered_units < entry.total_units) {
        const plus = document.createElement("button");
        plus.type = "button";
        plus.className = "timetable-delete";
        plus.textContent = SC.plusLabel ?? "";
        plus.addEventListener("click", () =>
          void step(plus, entry.covered_units + 1));
        line.append(plus);
      }
      if (entry.covered_units > 0) {
        const minus = document.createElement("button");
        minus.type = "button";
        minus.className = "timetable-delete";
        minus.textContent = SC.minusLabel ?? "";
        minus.addEventListener("click", () =>
          void step(minus, entry.covered_units - 1));
        line.append(minus);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = SC.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(
          RPCS.deleteSyllabusCoverage, { p_id: entry.id });
        if (error) {
          message.textContent = SC.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        entries = entries.filter((item) => item.id !== entry.id);
        message.textContent = SC.deletedLabel ?? "";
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
      const { data: result, error } =
        await supabase.rpc(RPCS.mySyllabusCoverage);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      copyEnabled = result?.copyEnabled !== false;
      entries = Array.isArray(result?.entries) ? result.entries : [];
      render();
    } catch (error) {
      console.warn("Syllabus coverage could not load.", error);
      message.textContent = SC.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-sc-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const subject = subjectInput.value.trim();
      const total = Number(totalInput.value);
      const covered = Number(coveredInput.value);
      if (!subject || subject.length > (SC.subjectMaxLength ?? 80)
          || !Number.isInteger(total) || total < 1
          || total > (SC.maxUnits ?? 500)
          || !Number.isInteger(covered) || covered < 0
          || covered > total) {
        message.textContent = SC.failedLabel ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = SC.addingLabel ?? "";
      const saved = await save(subject, total, covered);
      addButton.disabled = false;
      addButton.textContent = SC.addLabel ?? "";
      if (!saved) {
        message.textContent = SC.failedLabel ?? "";
        return;
      }
      event.target.reset();
      coveredInput.value = "0";
      message.textContent = SC.savedLabel ?? "";
      render();
    });

  copyButton.addEventListener("click", async () => {
    if (!copyEnabled || !entries.length) return;
    try {
      await navigator.clipboard.writeText(
        buildSyllabusCoverageCopyText(entries));
      copyButton.textContent = COPY.copiedLabel ?? "";
      // Count only (never the subjects); fire-and-forget.
      void Promise.resolve(supabase.rpc(
        RPCS.recordSyllabusCoverageCopy,
        { p_subjects: entries.length })).catch(() => {});
    } catch {
      copyButton.textContent = COPY.failedLabel ?? "";
    }
    copyButton.dataset.feedback = "true";
    setTimeout(() => {
      delete copyButton.dataset.feedback;
      copyButton.textContent = COPY.label ?? "";
    }, COPY.feedbackMs ?? 2500);
  });

  void load();
}
