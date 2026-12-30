// People language exchange (v607 BIG): signed-in People
// panel labelled Language exchange, distinct from the
// skill swap board. Opt-in listing of languages I speak
// and languages I want to practise, each with a level
// from the central lists, plus availability and a note,
// active or paused. Browse/search active listings by
// language or @username; matches ranked where their
// speak meets my want and/or my speak meets their want,
// with level fit and shared availability words and plain
// reason lines. Message opens the existing private chat.
// Signed-in visibility only, own-only writes, blocked
// excluded server-side, paused hidden from others, no
// public aggregate counts, no ratings, no reminders.
// Copy and limits central in PEOPLE.languageExchange.
// Language filter (v608 SMALL): plain All plus the
// central languages present in active listings,
// composing with browse, match ranking and search.
// Signed-out hides the panel; text rendered with
// textContent only.
import { RPCS, TABLES, CHANNELS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const LE = PEOPLE.languageExchange ?? {};
const panel = document.querySelector("#peopleLanguageExchange");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): level fit,
  // match ranking with reasons, and search.
  function languageWords(text, stopWords) {
    const stop = new Set(stopWords ?? []);
    return [...new Set(String(text ?? "").toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2
        && !stop.has(word)))];
  }
  function languageLevelFit(speakerLevel, learnerLevel,
      levels) {
    const speaker = (levels ?? []).indexOf(speakerLevel);
    const learner = (levels ?? []).indexOf(learnerLevel);
    if (speaker < 0 || learner < 0) return 0;
    if (speaker > learner) return 2;
    if (speaker === learner) return 1;
    return 0;
  }
  function languageExchangeMatch(listing, own, cfg) {
    const levels = cfg?.levels ?? [];
    const mySpeak = new Map((own?.speak ?? []).map(
      (entry) => [entry.language, entry]));
    const myWant = new Map((own?.want ?? []).map(
      (entry) => [entry.language, entry]));
    const theySpeak = [];
    const iSpeak = [];
    let score = 0;
    for (const entry of listing?.speak ?? []) {
      const mine = myWant.get(entry.language);
      if (!mine) continue;
      theySpeak.push({ language: entry.language,
        theirLevel: entry.level, myLevel: mine.level });
      score += 3 + languageLevelFit(entry.level,
        mine.level, levels);
    }
    for (const entry of listing?.want ?? []) {
      const mine = mySpeak.get(entry.language);
      if (!mine) continue;
      iSpeak.push({ language: entry.language,
        myLevel: mine.level, theirLevel: entry.level });
      score += 3 + languageLevelFit(mine.level,
        entry.level, levels);
    }
    if (theySpeak.length && iSpeak.length) score += 2;
    const myWords = languageWords(own?.availability,
      cfg?.matchStopWords);
    const theirWords = new Set(languageWords(
      listing?.availability, cfg?.matchStopWords));
    const sharedAvailability = myWords.filter(
      (word) => theirWords.has(word));
    if (theySpeak.length || iSpeak.length) {
      score += Math.min(2, sharedAvailability.length);
    }
    return { score, theySpeak, iSpeak,
      sharedAvailability };
  }
  function languageExchangeMatchesSearch(listing, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [listing?.username,
      ...(listing?.speak ?? []).map((e) => e.language),
      ...(listing?.want ?? []).map((e) => e.language),
      listing?.availability, listing?.note]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Language filter (v608 SMALL): a listing matches
  // when the language is spoken or wanted there;
  // options are the central languages present in
  // active listings, in central order.
  function languageExchangeMatchesLanguage(listing,
      language) {
    if (!language) return true;
    return [...(listing?.speak ?? []),
      ...(listing?.want ?? [])]
      .some((entry) => entry?.language === language);
  }
  function languageExchangePresentLanguages(listings,
      languages) {
    const present = new Set();
    for (const listing of listings ?? []) {
      for (const entry of [...(listing?.speak ?? []),
          ...(listing?.want ?? [])]) {
        if (entry?.language) present.add(entry.language);
      }
    }
    return (languages ?? [])
      .filter((language) => present.has(language));
  }
  function rankLanguageExchangeListings(listings, own,
      query, cfg, language = "") {
    return (listings ?? [])
      .filter((listing) =>
        languageExchangeMatchesSearch(listing, query)
        && languageExchangeMatchesLanguage(listing,
          language))
      .map((listing) => ({ ...listing,
        match: languageExchangeMatch(listing, own, cfg) }))
      .sort((a, b) => b.match.score - a.match.score
        || String(a.username ?? "")
          .localeCompare(String(b.username ?? "")));
  }

  let own = null;
  let listings = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let statusText = "";
  let signature = "";
  let searchQuery = "";
  let languageFilter = "";
  let languageFilterEnabled = true;
  let languageFilterCounted = false;
  let shown = 0;
  let draft = null;
  const busy = new Set();
  const pick = { speak: { language: "", level: "" },
    want: { language: "", level: "" } };

  const line = (text, cls = "people-profile-line") => {
    const el = document.createElement("p");
    el.className = cls;
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "people-profile-close";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.textContent = labelText ?? "";
    label.append(control);
    return label;
  };
  const textInput = (value, placeholder, max, labelText,
      onInput) => {
    const input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.value = value ?? "";
    input.placeholder = placeholder ?? "";
    if (max) input.maxLength = max;
    input.setAttribute("aria-label", labelText ?? "");
    input.addEventListener("input",
      () => onInput(input.value));
    return input;
  };
  const selectInput = (options, value, labelText,
      onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", labelText ?? "");
    for (const optionText of options) {
      const option = document.createElement("option");
      option.value = optionText;
      option.textContent = optionText;
      option.selected = optionText === value;
      select.append(option);
    }
    select.addEventListener("change",
      () => onChange(select.value));
    return select;
  };
  const entriesLine = (entries) => (entries ?? []).map(
    (entry) => fill(LE.entryLine, entry))
    .join(LE.entriesJoiner ?? ", ");

  async function ensureConversation(peerId) {
    const { data: sessionData } =
      await supabase.auth.getSession();
    const me = sessionData?.session?.user?.id;
    if (!me || !peerId) throw new Error("no session");
    const ids = [me, peerId].sort();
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

  async function saveListing(next, doneText) {
    if (busy.has("save")) return;
    busy.add("save");
    render();
    const { data, error } = await supabase.rpc(
      RPCS.savePeopleLanguageExchange, {
        p_speak: next.speak, p_want: next.want,
        p_availability: next.availability.trim(),
        p_note: next.note.trim(), p_active: next.active,
      });
    busy.delete("save");
    if (error || !data || data.ok === false) {
      statusText = data?.enabled === false
        ? (LE.featureOff ?? "")
        : fill(LE.saveFailed, { max: LE.maxLanguages ?? 6 });
      if (data?.enabled === false) enabled = false;
      render();
      return;
    }
    draft = null;
    signature = "";
    statusText = doneText ?? (LE.saved ?? "");
    await load(false, true);
    statusText = doneText ?? (LE.saved ?? "");
    render();
  }
  async function deleteListing() {
    if (busy.has("delete")) return;
    busy.add("delete");
    render();
    const { data, error } = await supabase.rpc(
      RPCS.deletePeopleLanguageExchange);
    busy.delete("delete");
    if (error || !data || data.ok === false) {
      statusText = LE.deleteFailed ?? "";
      render();
      return;
    }
    draft = null;
    signature = "";
    statusText = LE.deleted ?? "";
    await load(false, true);
    statusText = LE.deleted ?? "";
    render();
  }

  function renderLanguagePicker(kind, title, levelLabel,
      addLabel) {
    const wrap = document.createElement("div");
    wrap.append(line(title, "people-profile-title"));
    const entries = draft[kind];
    if (!entries.length) wrap.append(line(LE.noneYet));
    for (const entry of entries) {
      const row = line(fill(LE.entryLine, entry));
      row.append(btn(fill(LE.removeLabel, entry), () => {
        draft[kind] = draft[kind].filter(
          (item) => item.language !== entry.language);
        render();
      }));
      wrap.append(row);
    }
    if (!pick[kind].language) {
      pick[kind].language = (LE.languages ?? [])[0] ?? "";
    }
    if (!pick[kind].level) {
      pick[kind].level = (LE.levels ?? [])[0] ?? "";
    }
    const available = (LE.languages ?? []).filter(
      (language) => !entries.some(
        (entry) => entry.language === language));
    if (available.length
        && entries.length < (LE.maxLanguages ?? 6)) {
      if (!available.includes(pick[kind].language)) {
        pick[kind].language = available[0];
      }
      wrap.append(
        field(LE.languageLabel, selectInput(available,
          pick[kind].language, LE.languageLabel,
          (value) => { pick[kind].language = value; })),
        field(levelLabel, selectInput(LE.levels ?? [],
          pick[kind].level, levelLabel,
          (value) => { pick[kind].level = value; })),
        btn(addLabel, () => {
          draft[kind] = [...draft[kind], {
            language: pick[kind].language,
            level: pick[kind].level,
          }];
          render();
        }));
    }
    return wrap;
  }

  function renderOwnForm() {
    if (!draft) {
      draft = {
        speak: [...(own?.speak ?? [])],
        want: [...(own?.want ?? [])],
        availability: own?.availability ?? "",
        note: own?.note ?? "",
        active: own ? own.active !== false : true,
      };
    }
    const wrap = document.createElement("div");
    wrap.append(line(LE.ownTitle, "people-profile-title"));
    wrap.append(line(own
      ? (own.active ? LE.ownActiveLine : LE.ownPausedLine)
      : LE.noOwn));
    if (!enabled) {
      wrap.append(line(LE.featureOff));
      if (own?.active) {
        wrap.append(btn(LE.pauseLabel, () => void saveListing(
          { speak: own.speak ?? [], want: own.want ?? [],
            availability: own.availability ?? "",
            note: own.note ?? "", active: false },
          LE.paused), busy.has("save")));
      }
      if (own) {
        wrap.append(btn(LE.deleteLabel,
          () => void deleteListing(), busy.has("delete")));
      }
      return wrap;
    }
    wrap.append(
      renderLanguagePicker("speak", LE.speakTitle,
        LE.speakLevelLabel, LE.addSpeakLabel),
      renderLanguagePicker("want", LE.wantTitle,
        LE.wantLevelLabel, LE.addWantLabel),
      field(LE.availabilityLabel, textInput(
        draft.availability, LE.availabilityPlaceholder,
        LE.availabilityMax, LE.availabilityLabel,
        (value) => { draft.availability = value; })),
      field(LE.noteLabel, textInput(draft.note,
        LE.notePlaceholder, LE.noteMax, LE.noteLabel,
        (value) => { draft.note = value; })));
    const activeToggle = btn(
      `${LE.activeLabel ?? ""}: ${draft.active ? "on" : "off"}`,
      () => { draft.active = !draft.active; render(); });
    activeToggle.setAttribute("aria-pressed",
      String(draft.active));
    wrap.append(activeToggle, btn(
      busy.has("save") ? LE.savingLabel : LE.saveLabel,
      () => {
        const valid = (draft.speak.length
            + draft.want.length) > 0
          && draft.speak.length <= (LE.maxLanguages ?? 6)
          && draft.want.length <= (LE.maxLanguages ?? 6)
          && draft.availability.length
            <= (LE.availabilityMax ?? 80)
          && draft.note.length <= (LE.noteMax ?? 200);
        if (!valid) {
          statusText = fill(LE.saveFailed,
            { max: LE.maxLanguages ?? 6 });
          render();
          return;
        }
        void saveListing(draft, LE.saved);
      }, busy.has("save")));
    if (own?.active) {
      wrap.append(btn(LE.pauseLabel, () => void saveListing(
        { speak: own.speak ?? [], want: own.want ?? [],
          availability: own.availability ?? "",
          note: own.note ?? "", active: false },
        LE.paused), busy.has("save")));
    }
    if (own && !own.active) {
      wrap.append(btn(LE.resumeLabel, () => void saveListing(
        { speak: own.speak ?? [], want: own.want ?? [],
          availability: own.availability ?? "",
          note: own.note ?? "", active: true },
        LE.resumed), busy.has("save")));
    }
    if (own) {
      wrap.append(btn(LE.deleteLabel,
        () => void deleteListing(), busy.has("delete")));
    }
    return wrap;
  }

  function renderListing(listing) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = `@${listing.username ?? ""}`;
    const message = btn(LE.messageLabel, async () => {
      message.disabled = true;
      try {
        const conversationId =
          await ensureConversation(listing.userId);
        location.href =
          `/people?c=${encodeURIComponent(conversationId)}`;
      } catch {
        statusText = LE.messageFailed ?? "";
        message.disabled = false;
        render();
      }
    });
    head.append(title, message);
    wrap.append(head);
    if (listing.speak?.length) {
      wrap.append(line(fill(LE.speaksLine,
        { languages: entriesLine(listing.speak) })));
    }
    if (listing.want?.length) {
      wrap.append(line(fill(LE.wantsLine,
        { languages: entriesLine(listing.want) })));
    }
    if (listing.availability) {
      wrap.append(line(fill(LE.availabilityLine,
        { availability: listing.availability })));
    }
    if (listing.note) wrap.append(line(listing.note));
    for (const reason of listing.match?.theySpeak ?? []) {
      wrap.append(line(fill(LE.theySpeakReason, reason)));
    }
    for (const reason of listing.match?.iSpeak ?? []) {
      wrap.append(line(fill(LE.iSpeakReason, reason)));
    }
    if ((listing.match?.theySpeak?.length
        || listing.match?.iSpeak?.length)
        && listing.match.sharedAvailability?.length) {
      wrap.append(line(fill(LE.availabilityReason, {
        words: listing.match.sharedAvailability
          .join(LE.wordsJoiner ?? ", "),
      })));
    }
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    panel.append(line(LE.title, "people-profile-title"),
      line(LE.intro));
    if (!loaded) {
      panel.append(line(LE.loading));
      return;
    }
    if (failed && !own && !listings.length) {
      panel.append(line(LE.unavailable));
      return;
    }
    if (statusText) panel.append(line(statusText));
    panel.append(renderOwnForm());
    if (!enabled) return;
    panel.append(line(LE.browseTitle,
      "people-profile-title"));
    const searchLabel = document.createElement("label");
    searchLabel.textContent = LE.searchLabel ?? "";
    const search = document.createElement("input");
    search.type = "search";
    search.autocomplete = "off";
    search.value = searchQuery;
    search.maxLength = LE.searchMax ?? 80;
    search.placeholder = LE.searchPlaceholder ?? "";
    search.setAttribute("aria-label", LE.searchLabel ?? "");
    search.dataset.leSearch = "1";
    search.addEventListener("input", () => {
      searchQuery = search.value;
      shown = 0;
      render();
      const again = panel.querySelector("[data-le-search]");
      if (again) {
        again.focus();
        again.setSelectionRange(again.value.length,
          again.value.length);
      }
    });
    searchLabel.append(search);
    panel.append(searchLabel);
    const presentLanguages =
      languageExchangePresentLanguages(listings,
        LE.languages);
    if (!presentLanguages.includes(languageFilter)) {
      languageFilter = "";
    }
    const activeLanguage = languageFilterEnabled
      ? languageFilter : "";
    if (languageFilterEnabled && presentLanguages.length) {
      const filterRow = document.createElement("div");
      filterRow.append(line(LE.languageFilter?.label,
        "people-profile-title"));
      for (const language of ["", ...presentLanguages]) {
        const option = btn(language
          || (LE.languageFilter?.allLabel ?? ""), () => {
          languageFilter = language;
          shown = 0;
          render();
          if (language && !languageFilterCounted) {
            languageFilterCounted = true;
            void supabase.rpc(
              RPCS.recordPeopleLanguageExchangeLanguageFilter)
              .catch(() => {});
          }
        });
        option.setAttribute("aria-pressed",
          String(language === languageFilter));
        filterRow.append(option);
      }
      panel.append(filterRow);
    }
    const ranked = rankLanguageExchangeListings(
      listings, own, searchQuery, LE, activeLanguage);
    if (!ranked.length) {
      panel.append(line(activeLanguage
        ? LE.languageFilter?.empty
        : searchQuery.trim() ? LE.emptySearch : LE.empty));
      return;
    }
    shown = Math.min(ranked.length,
      Math.max(shown, LE.pageSize ?? 10));
    for (const listing of ranked.slice(0, shown)) {
      panel.append(renderListing(listing));
    }
    if (ranked.length > (LE.pageSize ?? 10)) {
      panel.append(line(fill(LE.showing,
        { shown, total: ranked.length })));
    }
    if (shown < ranked.length) {
      panel.append(btn(LE.loadMore, () => {
        shown += LE.pageSize ?? 10;
        render();
      }));
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myPeopleLanguageExchange,
        { p_count_view: countView });
      if (error) throw error;
      const nextOwn = result?.own ?? null;
      const nextListings = Array.isArray(result?.listings)
        ? result.listings : [];
      const nextEnabled = result?.enabled !== false;
      const nextFilterEnabled =
        result?.languageFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextFilterEnabled, nextOwn,
          nextListings]);
      enabled = nextEnabled;
      languageFilterEnabled = nextFilterEnabled;
      if (!languageFilterEnabled) languageFilter = "";
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        own = nextOwn;
        listings = nextListings;
        render();
      }
    } catch (error) {
      console.warn("Language exchange could not load.",
        error);
      loaded = true;
      failed = true;
      render();
    }
  }

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.peopleLanguageExchangeLive
        || "people-language-exchange-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.peopleLanguageExchangeListings },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(LE.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
