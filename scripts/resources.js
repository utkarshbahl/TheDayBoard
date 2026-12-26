// Academics resources: own subject links (subject, title, link),
// plain text and private. Copy central in ACADEMICS.resources.
// Signed-out / feature off shows nothing (no sign-in prompt, no
// public counts); the tab hides with the panel.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const RS = ACADEMICS.resources ?? {};
const SEARCH = RS.search ?? {};
const READING = RS.reading ?? {};
const READING_COPY = READING.copy ?? {};
const panel = document.querySelector("#resourcesView");
const tab = document.querySelector("#resourcesTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): group by subject,
  // accept only http(s) links.
  function groupResourceLinks(entries) {
    const groups = new Map();
    [...entries].sort((a, b) =>
      String(a.subject).localeCompare(String(b.subject))
      || String(a.title).localeCompare(String(b.title)))
      .forEach((entry) => {
        if (!groups.has(entry.subject)) groups.set(entry.subject, []);
        groups.get(entry.subject).push(entry);
      });
    return [...groups.entries()].map(([subject, links]) => ({
      subject, links,
    }));
  }
  // Search (v458 SMALL): match subject, title or link on device.
  function filterResourceLinks(entries, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return [...entries];
    return entries.filter((entry) =>
      [entry.subject, entry.title, entry.url]
        .some((value) => String(value ?? "").toLowerCase().includes(key)));
  }
  function resourceTotals(entries) {
    return {
      subjects: new Set(entries.map((e) => e.subject)).size,
      count: entries.length,
    };
  }
  // Reading list (v522 BIG): own to-read/reading/done
  // progress over saved links, pure for extraction tests.
  function readingStatusOf(entry) {
    return (READING.statuses ?? []).includes(entry?.readingStatus)
      ? entry.readingStatus : "to_read";
  }
  function readingProgress(entries) {
    const total = entries.length;
    const done = entries.filter(
      (e) => readingStatusOf(e) === "done").length;
    const reading = entries.filter(
      (e) => readingStatusOf(e) === "reading").length;
    return { total, done, reading, toRead: total - done - reading,
      pct: total ? Math.round((done / total) * 100) : 0 };
  }
  function nextUpResource(entries) {
    const sorted = [...entries].sort((a, b) =>
      String(a.subject).localeCompare(String(b.subject))
      || String(a.title).localeCompare(String(b.title)));
    return sorted.find((e) => readingStatusOf(e) === "reading")
      ?? sorted.find((e) => readingStatusOf(e) === "to_read")
      ?? null;
  }
  // Copy reading list (v523 SMALL): whole own list grouped
  // by status as plain text; pure for extraction tests.
  function readingListCopyText(entries) {
    const lines = [READING_COPY.heading ?? "",
      fill(READING_COPY.summaryLine, readingProgress(entries))];
    for (const status of READING.statuses ?? []) {
      const group = filterByReadingStatus(entries, status)
        .sort((a, b) => String(a.subject).localeCompare(String(b.subject))
          || String(a.title).localeCompare(String(b.title)));
      if (!group.length) continue;
      lines.push("", fill(READING_COPY.statusHeading, {
        status: READING.statusLabels?.[status] ?? status,
        count: group.length,
      }));
      for (const entry of group) {
        lines.push(fill(READING_COPY.entryLine, {
          title: entry.title, subject: entry.subject, url: entry.url,
        }));
      }
    }
    return lines.join("\n");
  }
  function filterByReadingStatus(entries, status) {
    if (!status || status === "all") return [...entries];
    return entries.filter((e) => readingStatusOf(e) === status);
  }
  function validResourceUrl(value) {
    try {
      const url = new URL(String(value ?? "").trim());
      return url.protocol === "https:" || url.protocol === "http:";
    } catch { return false; }
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-rs-kicker></p><h2></h2></div><p data-rs-hint></p></div>
    <form class="timetable-form" data-rs-form>
      <label><span data-rs-subject-label></span><input name="subject" required data-rs-subject></label>
      <label><span data-rs-title-label></span><input name="title" required data-rs-title></label>
      <label><span data-rs-url-label></span><input name="url" type="url" required data-rs-url></label>
      <button type="submit" class="timetable-add" data-rs-add></button>
    </form>
    <p class="timetable-status" data-rs-message role="status"></p>
    <p class="timetable-class" data-rs-summary hidden></p>
    <p class="timetable-class" data-rs-progress hidden></p>
    <p class="timetable-class" data-rs-next hidden></p>
    <p class="timetable-class" data-rs-filter-row hidden></p>
    <p class="timetable-class" data-rs-copy-row hidden>
      <button type="button" class="timetable-delete" data-rs-copy></button>
    </p>
    <p class="timetable-class" data-rs-search-row hidden>
      <label><span data-rs-search-label></span>
      <input type="search" data-rs-search></label>
      <button type="button" class="timetable-delete" data-rs-search-clear></button>
    </p>
    <div class="timetable-week" data-rs-list></div>`;
  panel.querySelector("[data-rs-kicker]").textContent = RS.kicker ?? "";
  panel.querySelector("h2").textContent = RS.title ?? "";
  panel.querySelector("[data-rs-hint]").textContent = RS.hint ?? "";
  panel.querySelector("[data-rs-subject-label]").textContent =
    RS.subjectLabel ?? "";
  const subjectInput = panel.querySelector("[data-rs-subject]");
  subjectInput.placeholder = RS.subjectPlaceholder ?? "";
  subjectInput.maxLength = RS.subjectMaxLength ?? 80;
  panel.querySelector("[data-rs-title-label]").textContent =
    RS.titleLabel ?? "";
  const titleInput = panel.querySelector("[data-rs-title]");
  titleInput.placeholder = RS.titlePlaceholder ?? "";
  titleInput.maxLength = RS.titleMaxLength ?? 120;
  panel.querySelector("[data-rs-url-label]").textContent =
    RS.urlLabel ?? "";
  const urlInput = panel.querySelector("[data-rs-url]");
  urlInput.placeholder = RS.urlPlaceholder ?? "";
  urlInput.maxLength = RS.urlMaxLength ?? 500;
  const addButton = panel.querySelector("[data-rs-add]");
  addButton.textContent = RS.addLabel ?? "";
  if (tab && RS.tabLabel) tab.textContent = RS.tabLabel;
  const message = panel.querySelector("[data-rs-message]");
  const summary = panel.querySelector("[data-rs-summary]");
  const list = panel.querySelector("[data-rs-list]");
  const searchRow = panel.querySelector("[data-rs-search-row]");
  const searchInput = panel.querySelector("[data-rs-search]");
  const searchClear = panel.querySelector("[data-rs-search-clear]");
  const progressLine = panel.querySelector("[data-rs-progress]");
  const nextLine = panel.querySelector("[data-rs-next]");
  const filterRow = panel.querySelector("[data-rs-filter-row]");
  const copyRow = panel.querySelector("[data-rs-copy-row]");
  const copyButton = panel.querySelector("[data-rs-copy]");
  copyButton.textContent = READING_COPY.label ?? "";
  panel.querySelector("[data-rs-search-label]").textContent =
    SEARCH.label ?? "";
  searchInput.placeholder = SEARCH.placeholder ?? "";
  searchInput.setAttribute("aria-label", SEARCH.label ?? "");
  searchClear.textContent = SEARCH.clearLabel ?? "";
  let entries = [];
  let searchEnabled = true;
  let readingEnabled = true;
  let readingCopyEnabled = true;
  let copyTimer = null;
  let readingFilter = "all";
  let searchQuery = "";
  let searchTimer = null, searchCountedKey = "";

  function hideAll() {
    panel.dataset.resourcesHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  function render() {
    searchRow.hidden = !searchEnabled || entries.length < 2;
    const searched = searchEnabled
      ? filterResourceLinks(entries, searchQuery) : entries;
    const visible = readingEnabled
      ? filterByReadingStatus(searched, readingFilter) : searched;
    const totals = resourceTotals(entries);
    summary.hidden = !entries.length;
    if (entries.length) {
      summary.textContent = fill(RS.overallLine, totals);
    }
    copyRow.hidden = !(readingEnabled && readingCopyEnabled
      && entries.length > 0);
    const showReading = readingEnabled && entries.length > 0;
    progressLine.hidden = !showReading;
    nextLine.hidden = !showReading;
    filterRow.hidden = !showReading;
    if (showReading) {
      progressLine.textContent = fill(
        READING.progressLine, readingProgress(entries));
      const next = nextUpResource(entries);
      nextLine.textContent = next
        ? fill(READING.nextUpLine,
            { title: next.title, subject: next.subject })
        : (READING.allDoneLine ?? "");
      filterRow.replaceChildren();
      const label = document.createElement("span");
      label.textContent = `${READING.filterLabel ?? ""} `;
      filterRow.append(label);
      [["all", READING.filterAll],
        ...(READING.statuses ?? []).map(
          (st) => [st, READING.statusLabels?.[st]])]
        .forEach(([value, text]) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "timetable-delete";
          btn.textContent = value === readingFilter
            ? `${text} \u2713` : text;
          btn.setAttribute("aria-pressed",
            String(value === readingFilter));
          btn.addEventListener("click", () => {
            readingFilter = value;
            render();
          });
          filterRow.append(btn);
        });
    }
    list.replaceChildren();
    if (!entries.length || !visible.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = !entries.length
        ? (RS.empty ?? "")
        : (readingEnabled && readingFilter !== "all"
            && searched.length
            ? (READING.noMatch ?? "") : (SEARCH.noMatch ?? ""));
      list.append(empty);
      return;
    }
    groupResourceLinks(visible).forEach((group) => {
      const head = document.createElement("p");
      head.className = "timetable-class";
      head.textContent = readingEnabled
        ? fill(READING.subjectProgress, {
            subject: group.subject, count: group.links.length,
            done: group.links.filter(
              (e) => readingStatusOf(e) === "done").length,
          })
        : fill(RS.subjectLine, {
            subject: group.subject, count: group.links.length,
          });
      list.append(head);
      group.links.forEach((entry) => {
        const line = document.createElement("p");
        line.className = "timetable-class";
        const text = document.createElement("span");
        text.textContent = entry.title;
        line.append(text);
        if (validResourceUrl(entry.url)) {
          const open = document.createElement("a");
          open.href = entry.url;
          open.target = "_blank";
          open.rel = "noopener noreferrer";
          open.textContent = RS.openLabel ?? "";
          line.append(open);
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "timetable-delete";
        remove.textContent = RS.deleteLabel ?? "";
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          const { error } = await supabase.rpc(
            RPCS.deleteResourceLink, { p_id: entry.id });
          if (error) {
            message.textContent = RS.deleteFailedLabel ?? "";
            remove.disabled = false;
            return;
          }
          entries = entries.filter((item) => item.id !== entry.id);
          message.textContent = RS.deletedLabel ?? "";
          render();
        });
        if (readingEnabled) {
          const status = readingStatusOf(entry);
          const badge = document.createElement("span");
          badge.textContent = READING.statusLabels?.[status] ?? "";
          line.append(badge);
          const cycle = document.createElement("button");
          cycle.type = "button";
          cycle.className = "timetable-delete";
          cycle.textContent = READING.nextLabels?.[status] ?? "";
          cycle.addEventListener("click", async () => {
            cycle.disabled = true;
            const { data: result, error } = await supabase.rpc(
              RPCS.setResourceReadingStatus, {
                p_id: entry.id,
                p_status: READING.nextStatus?.[status],
              });
            if (error || !result?.entry) {
              message.textContent = READING.failedLabel ?? "";
              cycle.disabled = false;
              return;
            }
            entries = entries.map((item) =>
              item.id === entry.id ? result.entry : item);
            message.textContent = READING.updatedLabel ?? "";
            render();
          });
          line.append(cycle);
        }
        line.append(remove);
        list.append(line);
      });
    });
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } =
        await supabase.rpc(RPCS.myResourceLinks);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      searchEnabled = result?.searchEnabled !== false;
      readingEnabled = result?.readingEnabled !== false;
      readingCopyEnabled = result?.readingCopyEnabled !== false;
      entries = Array.isArray(result?.entries) ? result.entries : [];
      render();
    } catch (error) {
      console.warn("Resources could not load.", error);
      message.textContent = RS.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-rs-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const subject = form.subject.value.trim();
      const title = form.title.value.trim();
      const url = form.url.value.trim();
      if (!subject || !title || !validResourceUrl(url)
          || subject.length > (RS.subjectMaxLength ?? 80)
          || title.length > (RS.titleMaxLength ?? 120)
          || url.length > (RS.urlMaxLength ?? 500)) {
        message.textContent = RS.failedLabel ?? "";
        return;
      }
      if (entries.some((entry) =>
        String(entry.subject).toLowerCase() === subject.toLowerCase()
        && String(entry.url) === url)) {
        message.textContent = RS.alreadyAdded ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = RS.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addResourceLink, {
          p_subject: subject, p_title: title, p_url: url,
        });
      addButton.disabled = false;
      addButton.textContent = RS.addLabel ?? "";
      if (error || !result?.entry) {
        message.textContent = RS.failedLabel ?? "";
        return;
      }
      entries = [result.entry, ...entries];
      form.reset();
      message.textContent = RS.addedLabel ?? "";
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
      void supabase.rpc(RPCS.recordResourcesSearch)
        .then(({ error }) => {
          if (error) console.warn("Search count failed.", error);
        });
    }, SEARCH.debounceMs ?? 900);
  });
  searchClear.addEventListener("click", () => {
    searchQuery = "";
    searchCountedKey = "";
    searchInput.value = "";
    searchInput.focus();
    render();
  });

  // Clipboard only; only counts of copies/links are recorded.
  copyButton.addEventListener("click", async () => {
    if (!entries.length) return;
    try {
      await navigator.clipboard.writeText(readingListCopyText(entries));
    } catch {
      message.textContent = READING_COPY.failedLabel ?? "";
      return;
    }
    copyButton.textContent = READING_COPY.copiedLabel ?? "";
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyButton.textContent = READING_COPY.label ?? "";
    }, READING_COPY.feedbackMs ?? 2500);
    void supabase.rpc(RPCS.recordResourcesReadingCopy,
      { p_count: entries.length })
      .then(({ error }) => {
        if (error) console.warn("Reading copy count failed.", error);
      });
  });

  void load();
}
