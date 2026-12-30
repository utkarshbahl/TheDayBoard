// People mentors (v611 BIG): signed-in People panel
// labelled Mentors. Opt-in mentor listing (central
// areas, year/branch text, availability, note, active
// or paused, central capacity); mentee requests to a
// specific mentor by @username (goal area, note,
// preferred cadence); mentor accepts or declines,
// either side ends, session log entries are
// participant-only and private notes are own-only.
// Browse/search active mentors by area or @username,
// ranked by shared goal area and shared availability
// words with plain reasons; capacity enforced
// server-side on accept. Blocked excluded, no public
// aggregate counts, no ratings, no reminders, no
// money. Copy and limits central in PEOPLE.mentors.
// Signed-out hides the panel; text rendered with
// textContent only.
import { RPCS, TABLES, CHANNELS, SITE_SETTING_KEYS, PEOPLE }
  from "./config.js";
import { supabase } from "./supabase.js";

const MT = PEOPLE.mentors ?? {};
const panel = document.querySelector("#peopleMentors");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction): match
  // ranking with reasons, search, list membership and
  // capacity.
  function mentorWords(text, stopWords) {
    const stop = new Set(stopWords ?? []);
    return [...new Set(String(text ?? "").toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2
        && !stop.has(word)))];
  }
  function mentorHasSpace(mentor) {
    return mentor?.accepting !== false;
  }
  function mentorMatch(mentor, goalArea, myAvailability,
      cfg) {
    const sharedArea = goalArea
      && (mentor?.areas ?? []).includes(goalArea)
      ? goalArea : "";
    const mine = mentorWords(myAvailability,
      cfg?.matchStopWords);
    const theirs = new Set(mentorWords(
      mentor?.availability, cfg?.matchStopWords));
    const sharedAvailability = mine.filter(
      (word) => theirs.has(word));
    let score = 0;
    if (sharedArea) score += 10;
    score += Math.min(3, sharedAvailability.length) * 2;
    if (mentorHasSpace(mentor)) score += 1;
    return { score, sharedArea, sharedAvailability };
  }
  function mentorMatchesSearch(mentor, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [mentor?.username, ...(mentor?.areas ?? []),
      mentor?.yearBranch, mentor?.availability,
      mentor?.note]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Area filter (v612 SMALL) pure helpers (unit-tested
  // by extraction): central areas present in active
  // mentors, in central order, and area membership.
  function mentorAreasPresent(mentors, areas) {
    const present = new Set((mentors ?? [])
      .flatMap((mentor) => mentor?.areas ?? []));
    return (areas ?? []).filter(
      (area) => present.has(area));
  }
  function mentorMatchesArea(mentor, area) {
    if (!area || area === "all") return true;
    return (mentor?.areas ?? []).includes(area);
  }
  function rankMentors(mentors, goalArea, myAvailability,
      query, cfg, area) {
    return (mentors ?? [])
      .filter((mentor) => mentorMatchesArea(mentor, area)
        && mentorMatchesSearch(mentor, query))
      .map((mentor) => ({ ...mentor,
        match: mentorMatch(mentor, goalArea,
          myAvailability, cfg) }))
      .sort((a, b) => b.match.score - a.match.score
        || String(a.username ?? "")
          .localeCompare(String(b.username ?? "")));
  }
  function mentorRequestInList(request, list) {
    if (!request) return false;
    if (list === "mine") {
      return Boolean(request.mine)
        && ["requested", "accepted"]
          .includes(request.status);
    }
    if (list === "toMe") {
      return Boolean(request.toMe)
        && ["requested", "accepted"]
          .includes(request.status);
    }
    if (list === "completed") {
      return Boolean(request.mine || request.toMe)
        && ["declined", "ended"].includes(request.status);
    }
    return false;
  }
  function mentorRequestMatchesSearch(request, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    return [request?.mentorUsername,
      request?.menteeUsername, request?.goalArea]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }

  let own = null;
  let mentors = [];
  let requests = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let statusText = "";
  let signature = "";
  let activeList = "mentors";
  let searchQuery = "";
  let goalArea = "";
  let areaFilter = "all";
  let areaFilterEnabled = true;
  let myAvailability = "";
  let draft = null;
  const requestDrafts = new Map();
  const sessionDrafts = new Map();
  const noteDrafts = new Map();
  const busy = new Set();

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
    for (const [optionValue, optionText] of options) {
      const option = document.createElement("option");
      option.value = optionValue;
      option.textContent = optionText;
      option.selected = String(optionValue) === String(value);
      select.append(option);
    }
    select.addEventListener("change",
      () => onChange(select.value));
    return select;
  };
  const cadenceLabel = (value) =>
    (MT.cadences ?? []).find(([key]) => key === value)?.[1]
    ?? value ?? "";

  async function runRpc(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || !data || data.ok === false) {
      statusText = failText ?? MT.actionFailed ?? "";
      render();
      return false;
    }
    statusText = doneText ?? "";
    signature = "";
    await load(false, true);
    statusText = doneText ?? "";
    render();
    return true;
  }
  function saveListing(next, doneText) {
    return runRpc("save", RPCS.savePeopleMentorListing, {
      p_areas: next.areas,
      p_year_branch: next.yearBranch.trim(),
      p_availability: next.availability.trim(),
      p_note: next.note.trim(),
      p_capacity: Number(next.capacity),
      p_active: next.active,
    }, doneText, MT.saveFailed).then((ok) => {
      if (ok) draft = null;
      return ok;
    });
  }

  function renderOwnForm() {
    if (!draft) {
      draft = {
        areas: [...(own?.areas ?? [])],
        yearBranch: own?.yearBranch ?? "",
        availability: own?.availability ?? "",
        note: own?.note ?? "",
        capacity: own?.capacity ?? MT.defaultCapacity ?? 2,
        active: own ? own.active !== false : true,
      };
    }
    const wrap = document.createElement("div");
    wrap.append(line(MT.ownTitle, "people-profile-title"));
    wrap.append(line(own
      ? (own.active ? MT.ownActiveLine : MT.ownPausedLine)
      : MT.noOwn));
    if (!enabled) {
      wrap.append(line(MT.featureOff));
      if (own?.active) {
        wrap.append(btn(MT.pauseLabel, () => void saveListing(
          { areas: own.areas ?? [],
            yearBranch: own.yearBranch ?? "",
            availability: own.availability ?? "",
            note: own.note ?? "",
            capacity: own.capacity ?? MT.defaultCapacity,
            active: false }, MT.paused), busy.has("save")));
      }
      if (own) {
        wrap.append(btn(MT.deleteLabel, () => void runRpc(
          "delete", RPCS.deletePeopleMentorListing, {},
          MT.deleted, MT.deleteFailed), busy.has("delete")));
      }
      return wrap;
    }
    wrap.append(line(MT.areasLabel,
      "people-profile-title"));
    const areaRow = document.createElement("div");
    for (const area of MT.areas ?? []) {
      const picked = draft.areas.includes(area);
      const chip = btn(picked ? `${area} ✓` : area, () => {
        draft.areas = picked
          ? draft.areas.filter((item) => item !== area)
          : [...draft.areas, area];
        render();
      });
      chip.setAttribute("aria-pressed", String(picked));
      areaRow.append(chip);
    }
    wrap.append(areaRow,
      field(MT.yearBranchLabel, textInput(draft.yearBranch,
        MT.yearBranchPlaceholder, MT.yearBranchMax,
        MT.yearBranchLabel,
        (value) => { draft.yearBranch = value; })),
      field(MT.availabilityLabel, textInput(
        draft.availability, MT.availabilityPlaceholder,
        MT.availabilityMax, MT.availabilityLabel,
        (value) => { draft.availability = value; })),
      field(MT.noteLabel, textInput(draft.note,
        MT.notePlaceholder, MT.noteMax, MT.noteLabel,
        (value) => { draft.note = value; })),
      field(MT.capacityLabel, selectInput(
        (MT.capacities ?? []).map((n) => [n, String(n)]),
        draft.capacity, MT.capacityLabel,
        (value) => { draft.capacity = Number(value); })));
    const activeToggle = btn(
      `${MT.activeLabel ?? ""}: ${draft.active ? "on" : "off"}`,
      () => { draft.active = !draft.active; render(); });
    activeToggle.setAttribute("aria-pressed",
      String(draft.active));
    wrap.append(activeToggle, btn(
      busy.has("save") ? MT.savingLabel : MT.saveLabel,
      () => {
        const valid = draft.areas.length >= 1
          && draft.areas.length <= (MT.maxAreas ?? 4)
          && draft.yearBranch.trim().length >= 1
          && draft.yearBranch.length
            <= (MT.yearBranchMax ?? 60)
          && draft.availability.length
            <= (MT.availabilityMax ?? 80)
          && draft.note.length <= (MT.noteMax ?? 200);
        if (!valid) {
          statusText = MT.saveFailed ?? "";
          render();
          return;
        }
        void saveListing(draft, MT.saved);
      }, busy.has("save")));
    if (own?.active) {
      wrap.append(btn(MT.pauseLabel, () => void saveListing(
        { areas: own.areas ?? [],
          yearBranch: own.yearBranch ?? "",
          availability: own.availability ?? "",
          note: own.note ?? "",
          capacity: own.capacity ?? MT.defaultCapacity,
          active: false }, MT.paused), busy.has("save")));
    }
    if (own && !own.active) {
      wrap.append(btn(MT.resumeLabel, () => void saveListing(
        { areas: own.areas ?? [],
          yearBranch: own.yearBranch ?? "",
          availability: own.availability ?? "",
          note: own.note ?? "",
          capacity: own.capacity ?? MT.defaultCapacity,
          active: true }, MT.resumed), busy.has("save")));
    }
    if (own) {
      wrap.append(btn(MT.deleteLabel, () => void runRpc(
        "delete", RPCS.deletePeopleMentorListing, {},
        MT.deleted, MT.deleteFailed), busy.has("delete")));
    }
    return wrap;
  }

  function renderMentor(mentor) {
    const wrap = document.createElement("div");
    const head = line("");
    const title = document.createElement("strong");
    title.textContent = `@${mentor.username ?? ""}`;
    head.append(title);
    wrap.append(head);
    if (mentor.areas?.length) {
      wrap.append(line(fill(MT.areasLine, {
        areas: mentor.areas.join(MT.areasJoiner ?? ", "),
      })));
    }
    if (mentor.yearBranch) {
      wrap.append(line(fill(MT.yearBranchLine, mentor)));
    }
    if (mentor.availability) {
      wrap.append(line(fill(MT.availabilityLine, mentor)));
    }
    if (mentor.note) wrap.append(line(mentor.note));
    wrap.append(line(mentorHasSpace(mentor)
      ? MT.acceptingLine : MT.fullLine));
    if (mentor.match?.sharedArea) {
      wrap.append(line(fill(MT.areaReason,
        { area: mentor.match.sharedArea })));
    }
    if (mentor.match?.sharedAvailability?.length) {
      wrap.append(line(fill(MT.availabilityReason, {
        words: mentor.match.sharedAvailability
          .join(MT.wordsJoiner ?? ", "),
      })));
    }
    const existing = requests.some((request) =>
      request.mine
      && request.mentorUsername === mentor.username
      && ["requested", "accepted"].includes(request.status));
    if (existing) {
      wrap.append(line(fill(MT.alreadyLine,
        { username: mentor.username ?? "" })));
      return wrap;
    }
    if (!mentorHasSpace(mentor)) return wrap;
    let req = requestDrafts.get(mentor.username);
    if (!req) {
      req = {
        area: (goalArea
          && (mentor.areas ?? []).includes(goalArea))
          ? goalArea : (mentor.areas ?? [])[0] ?? "",
        note: "",
        cadence: (MT.cadences ?? [])[0]?.[0] ?? "weekly",
      };
      requestDrafts.set(mentor.username, req);
    }
    wrap.append(
      line(fill(MT.requestTitle,
        { username: mentor.username ?? "" }),
        "people-profile-title"),
      field(MT.requestGoalLabel, selectInput(
        (mentor.areas ?? []).map((area) => [area, area]),
        req.area, MT.requestGoalLabel,
        (value) => { req.area = value; })),
      field(MT.cadenceLabel, selectInput(
        MT.cadences ?? [], req.cadence, MT.cadenceLabel,
        (value) => { req.cadence = value; })),
      field(MT.requestNoteLabel, textInput(req.note,
        MT.requestNotePlaceholder, MT.requestNoteMax,
        MT.requestNoteLabel,
        (value) => { req.note = value; })),
      btn(busy.has(`request:${mentor.username}`)
        ? MT.requestingLabel : MT.requestLabel,
      () => void runRpc(`request:${mentor.username}`,
        RPCS.requestPeopleMentor, {
          p_mentor_username: mentor.username,
          p_goal_area: req.area,
          p_note: req.note.trim(),
          p_cadence: req.cadence,
        }, MT.requested, MT.requestFailed).then((ok) => {
          if (ok) {
            requestDrafts.delete(mentor.username);
            activeList = "mine";
            render();
          }
        }),
      busy.has(`request:${mentor.username}`)));
    return wrap;
  }

  function renderRequest(request) {
    const wrap = document.createElement("div");
    wrap.append(line(fill(MT.pairLine, {
      mentor: request.mentorUsername ?? "",
      mentee: request.menteeUsername ?? "",
      area: request.goalArea ?? "",
      cadence: cadenceLabel(request.cadence),
    })));
    wrap.append(line(MT.statusLabels?.[request.status]
      ?? request.status));
    if (request.note) {
      wrap.append(line(fill(MT.requestNoteLine,
        { note: request.note })));
    }
    const actions = document.createElement("div");
    const respond = (action, label, doneText) =>
      btn(label, () => void runRpc(
        `${action}:${request.id}`,
        RPCS.respondPeopleMentorRequest,
        { p_request_id: request.id, p_action: action },
        doneText, MT.actionFailed),
      busy.has(`${action}:${request.id}`));
    if (request.toMe && request.status === "requested") {
      if (enabled) {
        actions.append(respond("accept", MT.acceptLabel,
          MT.accepted));
      }
      actions.append(respond("decline", MT.declineLabel,
        MT.declined));
    }
    if (request.mine && request.status === "requested") {
      actions.append(respond("end", MT.withdrawLabel,
        MT.ended));
    }
    if (request.status === "accepted") {
      actions.append(respond("end", MT.endLabel, MT.ended));
    }
    if (actions.children.length) wrap.append(actions);
    if (["accepted", "ended"].includes(request.status)) {
      wrap.append(line(MT.sessionsTitle,
        "people-profile-title"));
      const sessions = Array.isArray(request.sessions)
        ? request.sessions : [];
      if (!sessions.length) wrap.append(line(MT.noSessions));
      for (const session of sessions) {
        wrap.append(line(fill(MT.sessionLine, session)));
      }
      if (enabled && request.status === "accepted") {
        wrap.append(field(MT.sessionLabel, textInput(
          sessionDrafts.get(request.id) ?? "",
          MT.sessionPlaceholder, MT.sessionMax,
          MT.sessionLabel,
          (value) => sessionDrafts.set(request.id, value))),
        btn(MT.sessionAddLabel, () => {
          const body = (sessionDrafts.get(request.id) ?? "")
            .trim();
          if (!body) {
            statusText = MT.sessionFailed ?? "";
            render();
            return;
          }
          void runRpc(`session:${request.id}`,
            RPCS.addPeopleMentorSession,
            { p_request_id: request.id, p_body: body },
            MT.sessionAdded, MT.sessionFailed)
            .then((ok) => {
              if (ok) sessionDrafts.delete(request.id);
            });
        }, busy.has(`session:${request.id}`)));
      }
      wrap.append(line(MT.privateNoteTitle,
        "people-profile-title"));
      const noteValue = noteDrafts.has(request.id)
        ? noteDrafts.get(request.id)
        : (request.myPrivateNote ?? "");
      wrap.append(field(MT.privateNoteTitle, textInput(
        noteValue, MT.privateNotePlaceholder,
        MT.privateNoteMax, MT.privateNoteTitle,
        (value) => noteDrafts.set(request.id, value))));
      if (enabled) {
        wrap.append(btn(MT.privateNoteSaveLabel,
          () => void runRpc(`note:${request.id}`,
            RPCS.savePeopleMentorPrivateNote, {
              p_request_id: request.id,
              p_body: (noteDrafts.get(request.id)
                ?? request.myPrivateNote ?? "").trim(),
            }, MT.privateNoteSaved, MT.privateNoteFailed)
            .then((ok) => {
              if (ok) noteDrafts.delete(request.id);
            }),
          busy.has(`note:${request.id}`)));
      }
    }
    return wrap;
  }

  function render() {
    panel.hidden = false;
    panel.replaceChildren();
    panel.append(line(MT.title, "people-profile-title"),
      line(MT.intro));
    if (!loaded) {
      panel.append(line(MT.loading));
      return;
    }
    if (failed && !own && !mentors.length
        && !requests.length) {
      panel.append(line(MT.unavailable));
      return;
    }
    if (statusText) panel.append(line(statusText));
    panel.append(renderOwnForm());
    if (!enabled && activeList === "mentors") {
      activeList = "mine";
    }
    const listsRow = document.createElement("div");
    for (const [value, label] of MT.lists ?? []) {
      if (!enabled && value === "mentors") continue;
      const chip = btn(value === activeList
        ? `${label} ✓` : label, () => {
        activeList = value;
        render();
      });
      chip.setAttribute("aria-pressed",
        String(value === activeList));
      listsRow.append(chip);
    }
    panel.append(listsRow);
    const searchLabel = document.createElement("label");
    searchLabel.textContent = MT.searchLabel ?? "";
    const search = document.createElement("input");
    search.type = "search";
    search.autocomplete = "off";
    search.value = searchQuery;
    search.maxLength = MT.searchMax ?? 80;
    search.placeholder = MT.searchPlaceholder ?? "";
    search.setAttribute("aria-label", MT.searchLabel ?? "");
    search.dataset.mtSearch = "1";
    search.addEventListener("input", () => {
      searchQuery = search.value;
      render();
      const again = panel.querySelector("[data-mt-search]");
      if (again) {
        again.focus();
        again.setSelectionRange(again.value.length,
          again.value.length);
      }
    });
    searchLabel.append(search);
    panel.append(searchLabel);
    if (activeList === "mentors" && enabled) {
      panel.append(
        field(MT.goalAreaLabel, selectInput(
          [["", MT.anyAreaLabel ?? ""],
            ...(MT.areas ?? []).map((area) => [area, area])],
          goalArea, MT.goalAreaLabel, (value) => {
            goalArea = value;
            render();
          })),
        field(MT.myAvailabilityLabel, textInput(
          myAvailability, MT.myAvailabilityPlaceholder,
          MT.availabilityMax, MT.myAvailabilityLabel,
          (value) => { myAvailability = value; })));
      const AF = MT.areaFilter ?? {};
      const presentAreas = mentorAreasPresent(
        mentors, MT.areas);
      if (areaFilter !== "all"
          && !presentAreas.includes(areaFilter)) {
        areaFilter = "all";
      }
      if (areaFilterEnabled && presentAreas.length) {
        const filterRow = document.createElement("div");
        filterRow.append(line(AF.label));
        for (const value of ["all", ...presentAreas]) {
          const text = value === "all"
            ? (AF.allLabel ?? "All") : value;
          const chip = btn(value === areaFilter
            ? `${text} \u2713` : text, () => {
            if (areaFilter === value) return;
            areaFilter = value;
            render();
            if (RPCS.recordPeopleMentorAreaFilter) {
              void supabase.rpc(
                RPCS.recordPeopleMentorAreaFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === areaFilter));
          filterRow.append(chip);
        }
        panel.append(filterRow);
      }
      const ranked = rankMentors(mentors, goalArea,
        myAvailability,
        searchQuery, MT,
        areaFilterEnabled ? areaFilter : "all");
      if (!ranked.length) {
        panel.append(line(areaFilterEnabled
          && areaFilter !== "all"
          ? (AF.empty ?? MT.emptySearch)
          : searchQuery.trim()
            ? MT.emptySearch : MT.empty?.mentors));
        return;
      }
      for (const mentor of ranked) {
        panel.append(renderMentor(mentor));
      }
      return;
    }
    const visible = requests.filter((request) =>
      mentorRequestInList(request, activeList)
      && mentorRequestMatchesSearch(request, searchQuery));
    if (!visible.length) {
      panel.append(line(searchQuery.trim()
        ? MT.emptySearch : MT.empty?.[activeList]));
      return;
    }
    for (const request of visible) {
      panel.append(renderRequest(request));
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
      const [{ data: result, error }, filterSetting] =
        await Promise.all([
          supabase.rpc(RPCS.myPeopleMentors,
            { p_count_view: countView }),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS
              .peopleMentorsAreaFilterEnabled)
            .maybeSingle(),
        ]);
      if (error) throw error;
      areaFilterEnabled =
        filterSetting?.data?.value !== "false";
      const nextOwn = result?.own ?? null;
      const nextMentors = Array.isArray(result?.mentors)
        ? result.mentors : [];
      const nextRequests = Array.isArray(result?.requests)
        ? result.requests : [];
      const nextEnabled = result?.enabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, areaFilterEnabled, nextOwn,
          nextMentors, nextRequests]);
      enabled = nextEnabled;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        own = nextOwn;
        mentors = nextMentors;
        requests = nextRequests;
        render();
      }
    } catch (error) {
      console.warn("Mentors could not load.", error);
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
      const base = CHANNELS?.peopleMentorsLive
        || "people-mentors-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [TABLES.peopleMentorListings,
          TABLES.peopleMentorRequests,
          TABLES.peopleMentorSessions,
          TABLES.peopleMentorPrivateNotes]) {
        channel.on("postgres_changes",
          { event: "*", schema: "public", table },
          () => void load());
      }
      channel.subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(MT.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
