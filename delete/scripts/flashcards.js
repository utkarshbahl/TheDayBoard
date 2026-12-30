// Academics revision flashcards: own plain-text cards (subject,
// question, answer), answers hidden until tapped. Study mode
// shuffles your own cards one at a time and saves your own
// Known / Don't know yet mark; the spaced due queue brings
// your own cards back oldest-due first and stretches the gap
// when you know one; subject search filters your own
// cards on this device. Copy central in ACADEMICS.flashcards
// (.study / .search). Signed-out / feature off shows nothing
// (no sign-in prompt, no public counts); the tab hides too.
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const FC = ACADEMICS.flashcards ?? {};
const STUDY = FC.study ?? {};
const SEARCH = FC.search ?? {};
const EXPORT = FC.export ?? {};
const SPACED = FC.spaced ?? {};
const DUE_COPY = SPACED.copy ?? {};
const panel = document.querySelector("#flashcardsView");
const tab = document.querySelector("#flashcardsTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): subject search over
  // your own cards, and a shuffled copy for study mode.
  function cardsForSearch(cards, query) {
    const needle = String(query ?? "").trim().toLowerCase();
    if (!needle) return cards;
    return cards.filter((card) =>
      String(card.subject ?? "").toLowerCase().includes(needle));
  }
  // Pure helper (unit-tested by extraction): your own cards as
  // plain text for the export file.
  function cardsToText(cards) {
    const blocks = cards.map((card) => [
      fill(EXPORT.subjectLine, { subject: card.subject }),
      fill(EXPORT.questionLine, { front: card.front }),
      fill(EXPORT.answerLine, { back: card.back }),
    ].join("\n"));
    return [EXPORT.heading ?? "", ...blocks].join("\n\n") + "\n";
  }
  // Pure helper (unit-tested by extraction): your own due
  // cards, oldest due first; a card with no due time is due.
  function dueQueue(cards, now = Date.now()) {
    return cards
      .filter((card) => !card.dueAt
        || Date.parse(card.dueAt) <= now)
      .sort((a, b) => Date.parse(a.dueAt ?? 0)
        - Date.parse(b.dueAt ?? 0));
  }
  // Pure helper (unit-tested by extraction): your due cards
  // as plain text, oldest due first.
  function dueCardsToText(cards, now = Date.now()) {
    const due = dueQueue(cards, now);
    const blocks = due.map((card) => [
      fill(EXPORT.subjectLine, { subject: card.subject }),
      fill(EXPORT.questionLine, { front: card.front }),
      fill(EXPORT.answerLine, { back: card.back }),
    ].join("\n"));
    return [fill(DUE_COPY.heading, { due: due.length }),
      ...blocks].join("\n\n") + "\n";
  }
  function shuffleCards(cards, random = Math.random) {
    const deck = [...cards];
    for (let i = deck.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-fc-kicker></p><h2></h2></div><p data-fc-hint></p></div>
    <form class="timetable-form" data-fc-form>
      <label><span data-fc-subject-label></span><input name="subject" required data-fc-subject></label>
      <label><span data-fc-front-label></span><input name="front" required data-fc-front></label>
      <label><span data-fc-back-label></span><input name="back" required data-fc-back></label>
      <button type="submit" class="timetable-add" data-fc-add></button>
    </form>
    <div class="timetable-form" data-fc-search-row hidden>
      <label><span data-fc-search-label></span><input type="search" autocomplete="off" data-fc-search></label>
      <button type="button" class="timetable-add" data-fc-search-clear hidden></button>
    </div>
    <p class="timetable-status" data-fc-status role="status"></p>
    <p class="timetable-class" data-fc-summary hidden></p>
    <p class="timetable-class" data-fc-due-line hidden></p>
    <p><button type="button" class="timetable-add" data-fc-due-start hidden></button>
    <button type="button" class="timetable-add" data-fc-study-start hidden></button>
    <button type="button" class="timetable-add" data-fc-due-copy hidden></button>
    <button type="button" class="timetable-add" data-fc-export hidden></button></p>
    <div class="timetable-week" data-fc-study hidden></div>
    <div class="timetable-week" data-fc-list></div>`;
  panel.querySelector("[data-fc-kicker]").textContent = FC.kicker ?? "";
  panel.querySelector("h2").textContent = FC.title ?? "";
  panel.querySelector("[data-fc-hint]").textContent = FC.hint ?? "";
  panel.querySelector("[data-fc-subject-label]").textContent =
    FC.subjectLabel ?? "";
  panel.querySelector("[data-fc-front-label]").textContent =
    FC.frontLabel ?? "";
  panel.querySelector("[data-fc-back-label]").textContent =
    FC.backLabel ?? "";
  const subjectInput = panel.querySelector("[data-fc-subject]");
  subjectInput.placeholder = FC.subjectPlaceholder ?? "";
  subjectInput.maxLength = FC.subjectMaxLength ?? 80;
  const frontInput = panel.querySelector("[data-fc-front]");
  frontInput.placeholder = FC.frontPlaceholder ?? "";
  frontInput.maxLength = FC.frontMaxLength ?? 300;
  const backInput = panel.querySelector("[data-fc-back]");
  backInput.placeholder = FC.backPlaceholder ?? "";
  backInput.maxLength = FC.backMaxLength ?? 1000;
  const addButton = panel.querySelector("[data-fc-add]");
  addButton.textContent = FC.addLabel ?? "";
  if (tab && FC.tabLabel) tab.textContent = FC.tabLabel;
  const status = panel.querySelector("[data-fc-status]");
  const summary = panel.querySelector("[data-fc-summary]");
  const list = panel.querySelector("[data-fc-list]");
  const searchRow = panel.querySelector("[data-fc-search-row]");
  const searchInput = panel.querySelector("[data-fc-search]");
  const searchClear = panel.querySelector("[data-fc-search-clear]");
  panel.querySelector("[data-fc-search-label]").textContent =
    SEARCH.label ?? "";
  searchInput.placeholder = SEARCH.placeholder ?? "";
  searchClear.textContent = SEARCH.clearLabel ?? "";
  const studyStart = panel.querySelector("[data-fc-study-start]");
  studyStart.textContent = STUDY.startLabel ?? "";
  const studyBox = panel.querySelector("[data-fc-study]");
  const dueLine = panel.querySelector("[data-fc-due-line]");
  const dueStart = panel.querySelector("[data-fc-due-start]");
  const exportButton = panel.querySelector("[data-fc-export]");
  const dueCopyButton = panel.querySelector("[data-fc-due-copy]");
  exportButton.textContent = EXPORT.label ?? "";
  let cards = [];
  let studyEnabled = true;
  let searchEnabled = true;
  let exportEnabled = true;
  let spacedEnabled = true;
  let spacedCopyEnabled = true;
  let searchQuery = "";
  let searchTimer = null, searchCountedKey = "";
  const revealed = new Set();
  // Active study deck: shuffled card ids plus this run's marks.
  let deck = null;

  function hideAll() {
    panel.dataset.flashcardsHidden = "true";
    if (tab) tab.hidden = true;
    if (tab?.classList.contains("is-active")) {
      document.querySelector("#curriculumTab")?.click();
    }
  }

  function shownCards() {
    return searchEnabled ? cardsForSearch(cards, searchQuery) : cards;
  }

  function plainButton(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "timetable-delete";
    button.textContent = label ?? "";
    button.addEventListener("click", onClick);
    return button;
  }

  function startStudy(source, mode = "study") {
    if (!source.length) return;
    deck = {
      mode,
      ids: (mode === "spaced" ? source : shuffleCards(source))
        .map((card) => card.id),
      index: 0, known: 0, unknown: 0, unknownIds: [],
      revealed: false, done: false,
    };
    render();
  }

  function renderStudy() {
    studyBox.replaceChildren();
    studyBox.hidden = !deck;
    list.hidden = Boolean(deck);
    if (!deck) return;
    const line = document.createElement("p");
    line.className = "timetable-class";
    if (deck.done || deck.index >= deck.ids.length) {
      deck.done = true;
      const text = document.createElement("span");
      text.textContent = fill(
        deck.mode === "spaced" ? SPACED.doneLine : STUDY.doneLine, {
          known: deck.known, unknown: deck.unknown,
        });
      line.append(text);
      const retryIds = deck.unknownIds.length
        ? deck.unknownIds : deck.ids;
      line.append(plainButton(
        deck.unknownIds.length ? STUDY.againUnknownLabel
          : STUDY.againLabel,
        () => startStudy(cards.filter(
          (card) => retryIds.includes(card.id)))));
      line.append(plainButton(STUDY.exitLabel, () => {
        deck = null;
        render();
      }));
      studyBox.append(line);
      return;
    }
    const card = cards.find((item) => item.id === deck.ids[deck.index]);
    if (!card) { deck.index += 1; renderStudy(); return; }
    const text = document.createElement("span");
    text.textContent = `${fill(
      deck.mode === "spaced" ? SPACED.progressLine
        : STUDY.progressLine, {
      current: deck.index + 1, total: deck.ids.length,
      known: deck.known, unknown: deck.unknown,
    })} · ${fill(FC.cardLine, {
      subject: card.subject, front: card.front,
    })}`;
    line.append(text);
    if (deck.revealed) {
      const answer = document.createElement("span");
      answer.textContent = card.back;
      line.append(answer);
      const mark = async (known) => {
        const spaced = deck.mode === "spaced";
        const { data: result, error } = await supabase.rpc(
          spaced ? RPCS.reviewFlashcard : RPCS.markFlashcardStudy,
          { p_id: card.id, p_known: known });
        if (error) {
          status.textContent = STUDY.markedFailedLabel ?? "";
          return;
        }
        card.known = known;
        if (spaced && result) {
          card.dueAt = result.dueAt ?? card.dueAt;
          card.level = result.level ?? card.level;
          status.textContent = fill(known
            ? SPACED.nextKnownLine : SPACED.nextUnknownLine,
            { days: result.intervalDays ?? 1 });
        }
        if (known) deck.known += 1;
        else { deck.unknown += 1; deck.unknownIds.push(card.id); }
        deck.index += 1;
        deck.revealed = false;
        render();
      };
      line.append(plainButton(STUDY.knownLabel, () => void mark(true)));
      line.append(plainButton(STUDY.unknownLabel,
        () => void mark(false)));
    } else {
      line.append(plainButton(FC.showLabel, () => {
        deck.revealed = true;
        render();
      }));
    }
    if (deck.mode !== "spaced") line.append(
      plainButton(STUDY.shuffleLabel, () => {
      const rest = shuffleCards(deck.ids.slice(deck.index));
      deck.ids = [...deck.ids.slice(0, deck.index), ...rest];
        deck.revealed = false;
        render();
      }));
    line.append(plainButton(STUDY.exitLabel, () => {
      deck = null;
      render();
    }));
    studyBox.append(line);
  }

  function render() {
    summary.hidden = !cards.length;
    if (cards.length) {
      summary.textContent = fill(FC.summaryLine, { cards: cards.length });
    }
    searchRow.hidden = !searchEnabled || cards.length < 2;
    searchClear.hidden = !searchQuery;
    const shown = shownCards();
    const due = spacedEnabled ? dueQueue(cards) : [];
    dueLine.hidden = !spacedEnabled || !cards.length || Boolean(deck);
    if (!dueLine.hidden) {
      dueLine.textContent = fill(due.length
        ? SPACED.dueLine : SPACED.noneDueLine,
        { due: due.length, scheduled: cards.length - due.length });
    }
    dueStart.hidden = !spacedEnabled || !due.length || Boolean(deck);
    dueStart.textContent = fill(SPACED.startLabel, { due: due.length });
    dueCopyButton.hidden = !spacedEnabled || !spacedCopyEnabled
      || !due.length || Boolean(deck);
    dueCopyButton.textContent = fill(DUE_COPY.label, { due: due.length });
    studyStart.hidden = !studyEnabled || !shown.length || Boolean(deck);
    exportButton.hidden = !exportEnabled || !shown.length || Boolean(deck);
    renderStudy();
    list.replaceChildren();
    if (!shown.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = cards.length
        ? (SEARCH.noMatch ?? "") : (FC.empty ?? "");
      list.append(empty);
      return;
    }
    shown.forEach((card) => {
      const line = document.createElement("p");
      line.className = "timetable-class";
      const text = document.createElement("span");
      const mark = studyEnabled && card.known === true
        ? ` · ${STUDY.knownMark ?? ""}`
        : studyEnabled && card.known === false
          ? ` · ${STUDY.unknownMark ?? ""}` : "";
      const dueMark = !spacedEnabled ? ""
        : !card.dueAt || Date.parse(card.dueAt) <= Date.now()
          ? ` · ${SPACED.dueMark ?? ""}`
          : ` · ${fill(SPACED.nextMark, { days: Math.max(1,
              Math.ceil((Date.parse(card.dueAt) - Date.now())
                / 86400000)) })}`;
      text.textContent = `${fill(FC.cardLine, {
        subject: card.subject, front: card.front,
      })}${mark}${dueMark}`;
      line.append(text);
      if (revealed.has(card.id)) {
        const answer = document.createElement("span");
        answer.textContent = card.back;
        line.append(answer);
      }
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "timetable-delete";
      toggle.textContent = revealed.has(card.id)
        ? (FC.hideLabel ?? "") : (FC.showLabel ?? "");
      toggle.addEventListener("click", () => {
        if (revealed.has(card.id)) revealed.delete(card.id);
        else revealed.add(card.id);
        render();
      });
      line.append(toggle);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "timetable-delete";
      remove.textContent = FC.deleteLabel ?? "";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteFlashcard,
          { p_id: card.id });
        if (error) {
          status.textContent = FC.deleteFailedLabel ?? "";
          remove.disabled = false;
          return;
        }
        cards = cards.filter((item) => item.id !== card.id);
        revealed.delete(card.id);
        status.textContent = FC.deletedLabel ?? "";
        render();
      });
      line.append(remove);
      list.append(line);
    });
  }

  studyStart.addEventListener("click", () => startStudy(shownCards()));
  dueStart.addEventListener("click",
    () => startStudy(dueQueue(cards), "spaced"));
  dueCopyButton.addEventListener("click", async () => {
    if (!spacedEnabled || !spacedCopyEnabled) return;
    try {
      await navigator.clipboard.writeText(dueCardsToText(cards));
      status.textContent = DUE_COPY.copiedLabel ?? "";
      void supabase.rpc(RPCS.recordFlashcardsDueCopy)
        .then(({ error }) => {
          if (error) console.warn("Due copy count failed.", error);
        });
    } catch (error) {
      console.warn("Due cards copy failed.", error);
      status.textContent = DUE_COPY.failedLabel ?? "";
    }
  });
  exportButton.addEventListener("click", () => {
    try {
      const blob = new Blob([cardsToText(shownCards())],
        { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = EXPORT.fileName ?? "flashcards.txt";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = EXPORT.doneLabel ?? "";
      void supabase.rpc(RPCS.recordFlashcardsExport)
        .then(({ error }) => {
          if (error) console.warn("Export count failed.", error);
        });
    } catch (error) {
      console.warn("Flashcards export failed.", error);
      status.textContent = EXPORT.failedLabel ?? "";
    }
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
      void supabase.rpc(RPCS.recordFlashcardsSearch)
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

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const { data: result, error } = await supabase.rpc(RPCS.myFlashcards);
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      studyEnabled = result?.studyEnabled !== false;
      searchEnabled = result?.searchEnabled !== false;
      exportEnabled = result?.exportEnabled !== false;
      spacedEnabled = result?.spacedEnabled !== false;
      spacedCopyEnabled = result?.spacedCopyEnabled !== false;
      cards = Array.isArray(result?.cards) ? result.cards : [];
      render();
    } catch (error) {
      console.warn("Flashcards could not load.", error);
      status.textContent = FC.failedLabel ?? "";
    }
  }

  panel.querySelector("[data-fc-form]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const subject = form.subject.value.trim();
      const front = form.front.value.trim();
      const back = form.back.value.trim();
      if (!subject || !front || !back) {
        status.textContent = FC.failedLabel ?? "";
        return;
      }
      addButton.disabled = true;
      addButton.textContent = FC.addingLabel ?? "";
      const { data: result, error } = await supabase.rpc(
        RPCS.addFlashcard,
        { p_subject: subject, p_front: front, p_back: back });
      addButton.disabled = false;
      addButton.textContent = FC.addLabel ?? "";
      if (error || !result?.card) {
        status.textContent = FC.failedLabel ?? "";
        return;
      }
      cards = [result.card, ...cards];
      form.reset();
      status.textContent = FC.addedLabel ?? "";
      render();
    });

  void load();
}
