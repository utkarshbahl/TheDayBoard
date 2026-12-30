// Academics lab partner finder (v593 BIG): signed-in
// panel to opt in with one listing (central lab
// subjects, section/batch, preferred partner trait tags,
// availability, note, active/paused), browse and search
// active listings by lab subject, section/batch or
// @username, see matches ranked by same lab subject,
// same section/batch and shared availability/traits with
// plain reasons, and message through the existing direct
// conversation. Distinct from study partner matching.
// Copy and limits central in ACADEMICS.labPartners.
// Signed-out hides the tab (no sign-in prompt, no public
// counts); text is rendered with textContent only.
import { RPCS, TABLES, CHANNELS, ACADEMICS, SITE_SETTING_KEYS } from "./config.js";
import { supabase } from "./supabase.js";

const LP = ACADEMICS.labPartners ?? {};
const panel = document.querySelector("#labPartnersView");
const tab = document.querySelector("#labPartnersTab");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): search
  // matching and match ranking with plain reasons.
  function labPartnerMatchesSearch(listing, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [...(listing?.subjects ?? []), listing?.section,
      listing?.username]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Subject filter (v594 SMALL): central subjects present
  // in active listings, in central order.
  function labPartnerSubjectsPresent(listings, mine) {
    const present = new Set();
    for (const listing of listings ?? []) {
      for (const subject of listing?.subjects ?? []) {
        present.add(subject);
      }
    }
    if (mine?.status === "active") {
      for (const subject of mine.subjects ?? []) {
        present.add(subject);
      }
    }
    return (LP.subjects ?? [])
      .filter((subject) => present.has(subject));
  }
  function labPartnerMatchesSubject(listing, subject) {
    if (!subject || subject === "all") return true;
    return (listing?.subjects ?? []).includes(subject);
  }
  function labAvailabilityWords(text) {
    const stop = new Set(LP.availabilityStopWords ?? []);
    const min = LP.availabilityMinWordLength ?? 3;
    return [...new Set(String(text ?? "").toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= min
        && !stop.has(word)))];
  }
  function rankLabPartners(listings, mine) {
    const weights = LP.matchWeights ?? {};
    const ranked = (listings ?? []).map((listing) => {
      const reasons = [];
      let score = 0;
      if (mine) {
        const subjects = (listing.subjects ?? []).filter(
          (subject) => (mine.subjects ?? [])
            .includes(subject));
        if (subjects.length) {
          score += (weights.subject ?? 40) * subjects.length;
          reasons.push({ kind: "subject", values: subjects });
        }
        const section = String(listing.section ?? "")
          .trim().toLowerCase();
        if (section && section === String(mine.section ?? "")
            .trim().toLowerCase()) {
          score += weights.section ?? 25;
          reasons.push({ kind: "section",
            values: [listing.section] });
        }
        const mineWords = new Set(
          labAvailabilityWords(mine.availability));
        const words = labAvailabilityWords(
          listing.availability)
          .filter((word) => mineWords.has(word));
        if (words.length) {
          score += (weights.availabilityWord ?? 5)
            * words.length;
          reasons.push({ kind: "availability",
            values: words });
        }
        const traits = (listing.traits ?? []).filter(
          (trait) => (mine.traits ?? []).includes(trait));
        if (traits.length) {
          score += (weights.trait ?? 5) * traits.length;
          reasons.push({ kind: "traits", values: traits });
        }
      }
      return { listing, score, reasons };
    });
    return ranked.sort((a, b) => b.score - a.score
      || String(b.listing.updatedAt ?? "")
        .localeCompare(String(a.listing.updatedAt ?? ""))
      || String(a.listing.username ?? "")
        .localeCompare(String(b.listing.username ?? "")));
  }

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker" data-lp-kicker></p><h2></h2></div><p data-lp-hint></p></div>
    <p class="timetable-class"><strong data-lp-own-title></strong></p>
    <p class="timetable-class" data-lp-own-hint></p>
    <p class="timetable-class" data-lp-own-line></p>
    <p class="timetable-class" data-lp-own-actions></p>
    <form class="timetable-form" data-lp-form>
      <label><span data-lp-section-label></span><input name="section" required data-lp-section></label>
      <label><span data-lp-availability-label></span><input name="availability" required data-lp-availability></label>
      <label><span data-lp-note-label></span><input name="note" data-lp-note></label>
      <label><span data-lp-status-label></span><select name="status" data-lp-status></select></label>
      <button type="submit" class="timetable-add" data-lp-save></button>
    </form>
    <p class="timetable-class" data-lp-subjects-label></p>
    <p class="timetable-class" data-lp-subjects></p>
    <p class="timetable-class" data-lp-traits-label></p>
    <p class="timetable-class" data-lp-traits></p>
    <p class="timetable-status" data-lp-message role="status"></p>
    <p class="timetable-class" data-lp-search-row>
      <label><span data-lp-search-label></span>
      <input type="search" data-lp-search></label>
    </p>
    <p class="timetable-class" data-lp-subject-filter></p>
    <p class="timetable-class" data-lp-lists></p>
    <div class="timetable-week" data-lp-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-lp-kicker]").textContent = LP.kicker ?? "";
  panel.querySelector("h2").textContent = LP.title ?? "";
  q("[data-lp-hint]").textContent = LP.hint ?? "";
  if (tab && LP.tabLabel) tab.textContent = LP.tabLabel;
  q("[data-lp-own-title]").textContent = LP.ownTitle ?? "";
  q("[data-lp-own-hint]").textContent = LP.ownHint ?? "";
  const ownLine = q("[data-lp-own-line]");
  const ownActions = q("[data-lp-own-actions]");
  const form = q("[data-lp-form]");
  const fields = [
    ["section", LP.sectionLabel, LP.sectionPlaceholder,
      LP.sectionMaxLength],
    ["availability", LP.availabilityLabel,
      LP.availabilityPlaceholder, LP.availabilityMaxLength],
    ["note", LP.noteLabel, LP.notePlaceholder,
      LP.noteMaxLength],
  ];
  for (const [name, label, placeholder, max] of fields) {
    q(`[data-lp-${name}-label]`).textContent = label ?? "";
    const input = q(`[data-lp-${name}]`);
    input.placeholder = placeholder ?? "";
    input.maxLength = max ?? 200;
  }
  q("[data-lp-status-label]").textContent = LP.statusLabel ?? "";
  const statusSelect = q("[data-lp-status]");
  for (const [value, label] of LP.statusOptions ?? []) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    statusSelect.append(option);
  }
  const saveButton = q("[data-lp-save]");
  saveButton.textContent = LP.saveLabel ?? "";
  q("[data-lp-subjects-label]").textContent =
    LP.subjectsLabel ?? "";
  q("[data-lp-traits-label]").textContent =
    LP.traitsLabel ?? "";
  const subjectsRow = q("[data-lp-subjects]");
  const traitsRow = q("[data-lp-traits]");
  const message = q("[data-lp-message]");
  const searchRow = q("[data-lp-search-row]");
  const searchInput = q("[data-lp-search]");
  q("[data-lp-search-label]").textContent = LP.searchLabel ?? "";
  searchInput.placeholder = LP.searchPlaceholder ?? "";
  searchInput.maxLength = LP.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", LP.searchLabel ?? "");
  const subjectFilterRow = q("[data-lp-subject-filter]");
  const listsRow = q("[data-lp-lists]");
  const list = q("[data-lp-list]");

  let listings = [];
  let mine = null;
  let enabled = true;
  let loaded = false;
  let failed = false;
  let activeList = "browse";
  let searchQuery = "";
  let subjectFilter = "all";
  let subjectFilterEnabled = true;
  let signature = "";
  let mineSignature = "";
  let dirty = false;
  let userId = "";
  const pickedSubjects = new Set();
  const pickedTraits = new Set();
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
  function actionButton(label, onClick, disabled = false,
      danger = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = danger
      ? "timetable-delete" : "timetable-add";
    button.textContent = label ?? "";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  // One conversation-ensure path for Message, same as
  // People: insert the direct conversation, or reuse the
  // existing one, then open it in People.
  async function ensureConversation(peerId) {
    const ids = [userId, peerId].sort();
    let { data: conversation, error } = await supabase
      .from(TABLES.directConversations)
      .insert({ user_one: ids[0], user_two: ids[1] })
      .select("id").maybeSingle();
    if (error?.code === "23505") {
      const existing = await supabase
        .from(TABLES.directConversations)
        .select("id").eq("user_one", ids[0])
        .eq("user_two", ids[1]).maybeSingle();
      conversation = existing.data;
      error = existing.error;
    }
    if (error || !conversation) {
      throw error || new Error("no conversation");
    }
    return conversation.id;
  }
  async function runManage(action, doneText) {
    const key = `manage:${action}`;
    if (busy.has(key)) return;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(
      RPCS.manageAcademicsLabPartner, { p_action: action });
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = LP.actionFailed ?? "";
      render();
      return;
    }
    message.textContent = doneText ?? "";
    dirty = false;
    await load(false, true);
    message.textContent = doneText ?? "";
  }
  function renderPicks(row, values, picked, max) {
    row.replaceChildren();
    row.hidden = !enabled;
    if (!enabled) return;
    for (const value of values ?? []) {
      const chip = actionButton(
        picked.has(value) ? `${value} ✓` : value, () => {
          if (picked.has(value)) picked.delete(value);
          else if (picked.size < (max ?? 6)) {
            picked.add(value);
          }
          dirty = true;
          renderPicks(row, values, picked, max);
        });
      chip.setAttribute("aria-pressed",
        String(picked.has(value)));
      row.append(chip);
    }
  }
  function populateForm() {
    pickedSubjects.clear();
    pickedTraits.clear();
    for (const subject of mine?.subjects ?? []) {
      pickedSubjects.add(subject);
    }
    for (const trait of mine?.traits ?? []) {
      pickedTraits.add(trait);
    }
    form.section.value = mine?.section ?? "";
    form.availability.value = mine?.availability ?? "";
    form.note.value = mine?.note ?? "";
    statusSelect.value = mine?.status ?? "active";
    dirty = false;
  }

  function renderListing(entry) {
    const { listing, reasons } = entry;
    const head = document.createElement("p");
    head.className = "timetable-class";
    const who = document.createElement("strong");
    who.textContent = fill(LP.byLine, {
      username: listing.username ?? "",
      section: listing.section ?? "",
    });
    head.append(who, actionButton(LP.messageLabel,
      async (event) => {
        event.currentTarget.disabled = true;
        try {
          const conversationId =
            await ensureConversation(listing.userId);
          location.href =
            `/people?c=${encodeURIComponent(conversationId)}`;
        } catch {
          message.textContent = LP.messageFailed ?? "";
          event.currentTarget.disabled = false;
        }
      }, busy.has(`message:${listing.id}`)));
    list.append(head);
    const lines = [
      fill(LP.subjectsLine, { subjects:
        (listing.subjects ?? []).join(LP.joiner ?? ", ") }),
      fill(LP.traitsLine, { traits:
        (listing.traits ?? []).join(LP.joiner ?? ", ") }),
      fill(LP.availabilityLine,
        { availability: listing.availability ?? "" }),
    ];
    if (listing.note) lines.push(listing.note);
    for (const text of lines) {
      const line = document.createElement("p");
      line.className = "timetable-class";
      line.textContent = text;
      list.append(line);
    }
    if (reasons.length) {
      const title = document.createElement("p");
      title.className = "timetable-class";
      title.textContent = LP.matchTitle ?? "";
      list.append(title);
      const templates = {
        subject: [LP.sameSubjectReason, "subjects"],
        section: [LP.sameSectionReason, "section"],
        availability: [LP.sharedAvailabilityReason, "words"],
        traits: [LP.sharedTraitsReason, "traits"],
      };
      for (const reason of reasons) {
        const [template, key] = templates[reason.kind] ?? [];
        if (!template) continue;
        const line = document.createElement("p");
        line.className = "timetable-class";
        line.textContent = fill(template,
          { [key]: reason.values.join(LP.joiner ?? ", ") });
        list.append(line);
      }
    }
  }

  function render() {
    form.hidden = !enabled;
    q("[data-lp-subjects-label]").hidden = !enabled;
    q("[data-lp-traits-label]").hidden = !enabled;
    renderPicks(subjectsRow, LP.subjects, pickedSubjects,
      LP.maxSubjects);
    renderPicks(traitsRow, LP.traits, pickedTraits,
      LP.maxTraits);
    searchRow.hidden = !enabled;
    ownLine.textContent = !loaded ? (LP.loading ?? "")
      : failed && !mine && !listings.length
        ? (LP.unavailable ?? "")
        : !enabled ? (LP.featureOff ?? "")
        : mine
          ? (mine.status === "paused"
            ? LP.ownPausedLine : LP.ownActiveLine) ?? ""
          : LP.ownNoneLine ?? "";
    ownActions.replaceChildren();
    if (loaded && mine) {
      if (mine.status === "active") {
        ownActions.append(actionButton(LP.pauseLabel,
          () => void runManage("pause", LP.paused),
          busy.has("manage:pause")));
      } else if (enabled) {
        ownActions.append(actionButton(LP.resumeLabel,
          () => void runManage("resume", LP.resumed),
          busy.has("manage:resume")));
      }
      ownActions.append(actionButton(LP.deleteLabel,
        () => void runManage("delete", LP.deleted),
        busy.has("manage:delete"), true));
    }
    subjectFilterRow.replaceChildren();
    const presentSubjects = labPartnerSubjectsPresent(
      listings, mine);
    if (subjectFilter !== "all"
        && !presentSubjects.includes(subjectFilter)) {
      subjectFilter = "all";
    }
    subjectFilterRow.hidden = !(enabled
      && subjectFilterEnabled && presentSubjects.length);
    if (enabled && subjectFilterEnabled
        && presentSubjects.length) {
      const SF = LP.subjectFilter ?? {};
      const label = document.createElement("span");
      label.textContent = SF.label ?? "";
      subjectFilterRow.append(label);
      for (const value of ["all", ...presentSubjects]) {
        const text = value === "all"
          ? (SF.allLabel ?? "All") : value;
        const chip = actionButton(
          value === subjectFilter ? `${text} \u2713` : text,
          () => {
            if (subjectFilter === value) return;
            subjectFilter = value;
            render();
            if (RPCS.recordAcademicsLabPartnerSubjectFilter) {
              void supabase.rpc(
                RPCS.recordAcademicsLabPartnerSubjectFilter)
                .catch(() => {});
            }
          });
        chip.setAttribute("aria-pressed",
          String(value === subjectFilter));
        subjectFilterRow.append(chip);
      }
    }
    listsRow.replaceChildren();
    listsRow.hidden = !enabled;
    if (enabled) {
      for (const [value, label] of LP.lists ?? []) {
        const chip = actionButton(
          value === activeList ? `${label} ✓` : label,
          () => { activeList = value; render(); });
        chip.setAttribute("aria-pressed",
          String(value === activeList));
        listsRow.append(chip);
      }
    }
    list.replaceChildren();
    if (!loaded) { note(LP.loading ?? ""); return; }
    if (failed && !listings.length && !mine) {
      note(LP.unavailable ?? "");
      return;
    }
    if (!enabled) return;
    const ranked = rankLabPartners(listings, mine)
      .filter((entry) =>
        labPartnerMatchesSearch(entry.listing, searchQuery)
        && labPartnerMatchesSubject(entry.listing,
          subjectFilterEnabled ? subjectFilter : "all")
        && (activeList !== "matches" || entry.score > 0));
    if (!ranked.length) {
      note(subjectFilterEnabled && subjectFilter !== "all"
        ? (LP.subjectFilter?.empty ?? LP.emptySearch ?? "")
        : searchQuery.trim() ? (LP.emptySearch ?? "")
        : (LP.empty?.[activeList] ?? ""));
      return;
    }
    for (const entry of ranked) renderListing(entry);
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      userId = sessionData?.session?.user?.id ?? "";
      if (!userId) { hideAll(); return; }
      const [{ data: result, error }, filterSetting] =
        await Promise.all([
          supabase.rpc(RPCS.myAcademicsLabPartners,
            { p_count_view: countView }),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS
              .academicsLabPartnersSubjectFilterEnabled)
            .maybeSingle(),
        ]);
      if (error) throw error;
      subjectFilterEnabled =
        filterSetting?.data?.value !== "false";
      const next = Array.isArray(result?.listings)
        ? result.listings : [];
      const nextMine = result?.mine ?? null;
      const nextEnabled = result?.enabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, subjectFilterEnabled, nextMine, next]);
      enabled = nextEnabled;
      listings = next;
      mine = nextMine;
      loaded = true;
      failed = false;
      const nextMineSignature = JSON.stringify(nextMine);
      if (nextMineSignature !== mineSignature && !dirty) {
        mineSignature = nextMineSignature;
        populateForm();
      } else if (!dirty) {
        mineSignature = nextMineSignature;
      }
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Lab partners could not load.", error);
      loaded = true;
      failed = true;
      render();
    }
  }

  form.addEventListener("input", () => { dirty = true; });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const section = form.section.value.trim();
    const availability = form.availability.value.trim();
    const noteValue = form.note.value.trim();
    const subjects = [...pickedSubjects];
    const traits = [...pickedTraits];
    if (!subjects.length
        || subjects.length > (LP.maxSubjects ?? 6)
        || !traits.length
        || traits.length > (LP.maxTraits ?? 6)
        || !section || !availability
        || section.length > (LP.sectionMaxLength ?? 40)
        || availability.length
          > (LP.availabilityMaxLength ?? 160)
        || noteValue.length > (LP.noteMaxLength ?? 240)) {
      message.textContent = LP.saveFailed ?? "";
      return;
    }
    saveButton.disabled = true;
    saveButton.textContent = LP.savingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.saveAcademicsLabPartner, {
        p_subjects: subjects, p_section: section,
        p_traits: traits, p_availability: availability,
        p_note: noteValue, p_status: statusSelect.value,
      });
    saveButton.disabled = false;
    saveButton.textContent = LP.saveLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = LP.saveFailed ?? "";
      return;
    }
    dirty = false;
    message.textContent = statusSelect.value === "paused"
      ? LP.savedPaused ?? "" : LP.saved ?? "";
    await load(false, true);
    message.textContent = statusSelect.value === "paused"
      ? LP.savedPaused ?? "" : LP.saved ?? "";
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const id = sessionData?.session?.user?.id;
      if (!id) return;
      const base = CHANNELS?.academicsLabPartnersLive
        || "academics-lab-partners-live";
      supabase.channel(`${base}:${id}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsLabPartnerListings },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(LP.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
