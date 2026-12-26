import { supabase } from "./supabase.js";
import { TABLES, RPCS, SITE_SETTING_KEYS, STORAGE_KEYS, PEOPLE, CLUBS, GAMES, EXTERNAL_URLS } from "./config.js";
import { fetchProfileStatuses, isSafeAvatarUrl, profileStatusLabel } from "./profile-utils.js?v=20261226-groupmealsearchgrouptripstatus726";
import { ensureUsername } from "./username-gate.js?v=20261226-groupmealsearchgrouptripstatus726";
import { fetchPresence, isPresenceOnline } from "./presence.js?v=20261226-groupmealsearchgrouptripstatus726";
import { mountPortfolio, searchPortfolios,
  renderPortfolioSearch } from "./portfolio.js?v=20261226-groupmealsearchgrouptripstatus726";

const form = document.querySelector("#peopleSearchForm");
if (form) {
  const input = document.querySelector("#peopleUsername");
  const status = document.querySelector("#peopleStatus");
  const result = document.querySelector("#peopleResult");
  let session = null;
  const auth = await supabase.auth.getSession();
  session = auth.data?.session ?? null;
  if (!session) {
    // No sign-in prompt here: nav guard sends signed-out visitors
    // to /signin; this state is only a transient session check.
    status.textContent = "Loading…";
    form.querySelector("button").disabled = true;
  } else {
    const hasUsername = await ensureUsername({ supabase, user: session.user });

    // One conversation-ensure path for Message.
    const ensureConversation = async (peerId) => {
      const ids = [session.user.id, peerId].sort();
      let { data: conversation, error } = await supabase
        .from(TABLES.directConversations)
        .insert({ user_one: ids[0], user_two: ids[1] })
        .select("id").maybeSingle();
      if (error?.code === "23505") {
        const existing = await supabase.from(TABLES.directConversations)
          .select("id").eq("user_one", ids[0]).eq("user_two", ids[1])
          .maybeSingle();
        conversation = existing.data; error = existing.error;
      }
      if (error || !conversation) throw error || new Error("no conversation");
      return conversation.id;
    };

    // Plain profile page (PEOPLE.profilePages): tapping an
    // @username opens avatar/status/clubs-by-name/Coding handles;
    // Jam/Games bests arrive only when the owner made them public
    // (server omits them otherwise). No counts are ever shown.
    const PP = PEOPLE.profilePages;
    // Portfolio entry point: plain-text button opening
    // your own profile (where the portfolio editor
    // lives), plus search now accepts skill/project text.
    input.placeholder = PEOPLE.portfolio.searchPlaceholder;
    input.maxLength = PEOPLE.portfolio.searchMaxLength;
    supabase.from(TABLES.userProfiles).select("username")
      .eq("id", session.user.id).maybeSingle()
      .then(({ data: own }) => {
        if (!own?.username) return;
        const mine = document.createElement("button");
        mine.type = "button";
        mine.className = "people-profile-close";
        mine.textContent = PEOPLE.portfolio.myLabel;
        mine.addEventListener("click",
          () => void openProfile(own.username));
        status.after(mine);
      }).catch(() => {});
    // Copy username (PEOPLE.copyUsername): plain-text button on
    // the profile; count-only recording, never whose username.
    const CU = PEOPLE.copyUsername ?? {};
    let copyUsernameEnabled = true;
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.peopleCopyUsernameEnabled).maybeSingle()
      .then(({ data }) => { copyUsernameEnabled = data?.value !== "false"; })
      .catch(() => { copyUsernameEnabled = true; });
    // Recently viewed profiles (PEOPLE.recentlyViewed): own
    // private list, newest first, tap to reopen, Clear removes
    // it all. A saved list shows even when recording is off so
    // it can always be cleared.
    const RV = PEOPLE.recentlyViewed ?? {};
    const rvPanel = document.querySelector("#peopleRecentlyViewed");
    let rvProfiles = [], rvEnabled = true, rvShown = 0, rvStatus = "";
    const renderRecentlyViewed = () => {
      if (!rvPanel) return;
      if (!rvEnabled && !rvProfiles.length) { rvPanel.hidden = true; return; }
      rvPanel.hidden = false;
      rvPanel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p"); el.className = cls; el.textContent = text; return el;
      };
      rvPanel.append(line(RV.title ?? "", "people-profile-title"), line(RV.intro ?? ""));
      if (rvStatus) rvPanel.append(line(rvStatus));
      if (!rvProfiles.length) { rvPanel.append(line(RV.empty ?? "")); return; }
      rvShown = Math.min(rvProfiles.length,
        Math.max(rvShown, RV.pageSize ?? 10));
      for (const profile of rvProfiles.slice(0, rvShown)) {
        const row = line("");
        const open = document.createElement("button");
        open.type = "button"; open.className = "people-profile-close";
        open.textContent = (RV.line ?? "@{username}")
          .replace("{username}", profile.username);
        open.addEventListener("click", () => void openProfile(profile.username));
        row.append(open); rvPanel.append(row);
      }
      if (rvProfiles.length > (RV.pageSize ?? 10)) {
        rvPanel.append(line((RV.showing ?? "")
          .replace("{shown}", String(rvShown))
          .replace("{total}", String(rvProfiles.length))));
      }
      if (rvShown < rvProfiles.length) {
        const more = document.createElement("button");
        more.type = "button"; more.className = "people-profile-close";
        more.textContent = RV.loadMore ?? "";
        more.addEventListener("click", () => {
          rvShown += RV.pageSize ?? 10; renderRecentlyViewed();
        });
        rvPanel.append(more);
      }
      const clear = document.createElement("button");
      clear.type = "button"; clear.className = "people-profile-close";
      clear.textContent = RV.clearLabel ?? "";
      clear.addEventListener("click", async () => {
        clear.disabled = true;
        const { data, error } = await supabase
          .rpc(RPCS.clearPeopleRecentlyViewed);
        if (error || data?.ok === false) {
          rvStatus = RV.clearFailed ?? ""; renderRecentlyViewed(); return;
        }
        rvProfiles = []; rvShown = 0; rvStatus = RV.cleared ?? "";
        renderRecentlyViewed();
      });
      rvPanel.append(clear);
    };
    const refreshRecentlyViewed = async () => {
      if (!rvPanel || !RPCS.myRecentlyViewedProfiles) return;
      const { data, error } = await supabase
        .rpc(RPCS.myRecentlyViewedProfiles);
      if (error || !data || !Array.isArray(data.profiles)) return;
      rvEnabled = data.enabled !== false;
      rvProfiles = data.profiles;
      renderRecentlyViewed();
    };
    void refreshRecentlyViewed();

    // Mutual free slots (PEOPLE.mutualFree): own sharing toggle
    // (off by default) + @username lookup. The server only
    // returns shared free times when both share; subjects,
    // rooms and class times never leave it.
    const MF = PEOPLE.mutualFree ?? {};
    const SS = MF.studySlots ?? {};
    const SSC = SS.copy ?? {};
    const mfPanel = document.querySelector("#peopleMutualFree");
    let mfState = null, mfStatus = "", mfResult = null, mfBusy = false;
    let mfDraft = "", ssState = null, ssStatus = "";
    const mfFill = (tpl, vals) => Object.entries(vals).reduce(
      (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
    const mfTime = (value) => {
      const [h, m] = String(value).slice(0, 5).split(":").map(Number);
      const suffix = h >= 12 ? "PM" : "AM";
      return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${suffix}`;
    };
    const mfMinutes = (value) => {
      const [h, m] = String(value).slice(0, 5).split(":").map(Number);
      return h * 60 + m;
    };
    const mfFromMinutes = (total) =>
      `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    // Study slots (v523 BIG): a proposal covers the first
    // proposeMinutes of a shared free slot (or the whole slot
    // when it is shorter); pure for extraction tests.
    function studySlotProposalEnd(startsAt, endsAt, minutes) {
      return mfFromMinutes(Math.min(mfMinutes(endsAt),
        mfMinutes(startsAt) + (minutes || 60)));
    }
    const ssDayLabel = (weekday) =>
      (MF.days ?? []).find((d) => d.value === weekday)?.label ?? "";
    const ssRange = (slot) =>
      `${mfTime(slot.startsAt)} \u2013 ${mfTime(slot.endsAt)}`;
    // Copy study slots (v524 SMALL): own accepted and waiting
    // slots as plain text; pure apart from mfFill/day/range.
    function studySlotsCopyText(proposals) {
      const lineOf = (proposal) => mfFill(
        proposal.status === "accepted" ? SS.acceptedLine
          : proposal.incoming ? SS.incomingLine : SS.outgoingLine,
        { username: proposal.username ?? "",
          day: ssDayLabel(proposal.weekday),
          range: ssRange(proposal) });
      const accepted = proposals.filter(
        (proposal) => proposal.status === "accepted");
      const waiting = proposals.filter(
        (proposal) => proposal.status !== "accepted");
      return [
        SSC.heading ?? "",
        ...(accepted.length
          ? [SSC.acceptedTitle ?? "", ...accepted.map(lineOf)] : []),
        ...(waiting.length
          ? [SSC.waitingTitle ?? "", ...waiting.map(lineOf)] : []),
      ].filter(Boolean).join("\n");
    }
    const refreshStudySlots = async () => {
      if (!RPCS.myStudySlots) return;
      const { data, error } = await supabase.rpc(RPCS.myStudySlots);
      if (error || !data) return;
      ssState = data; renderMutualFree();
    };
    const proposeStudySlot = async (slot) => {
      const endsAt = studySlotProposalEnd(
        slot.startsAt, slot.endsAt, SS.proposeMinutes);
      mfBusy = true; renderMutualFree();
      const { data, error } = await supabase.rpc(RPCS.proposeStudySlot, {
        p_username: mfResult?.username ?? "", p_weekday: slot.weekday,
        p_starts_at: slot.startsAt, p_ends_at: endsAt,
      });
      mfBusy = false;
      if (error || !data) ssStatus = SS.proposeFailed ?? "";
      else if (data.ok) {
        ssStatus = mfFill(SS.proposed, { username: data.username ?? "" });
        await refreshStudySlots(); return;
      } else if (data.reason === "exists") {
        ssStatus = mfFill(SS.already, { username: mfResult?.username ?? "" });
      } else if (data.reason === "not_free") ssStatus = SS.notFree ?? "";
      else ssStatus = SS.proposeFailed ?? "";
      renderMutualFree();
    };
    const respondStudySlot = async (proposal, action) => {
      mfBusy = true; renderMutualFree();
      const { data, error } = await supabase.rpc(RPCS.respondStudySlot,
        { p_id: proposal.id, p_action: action });
      mfBusy = false;
      if (error || !data?.ok) ssStatus = SS.respondFailed ?? "";
      else ssStatus = action === "accept" ? (SS.accepted ?? "")
        : action === "decline" ? (SS.declined ?? "") : (SS.cancelled ?? "");
      await refreshStudySlots();
      renderMutualFree();
    };
    const mfDuration = (minutes) => {
      const hours = Math.floor(minutes / 60), rest = minutes % 60;
      if (!hours) return mfFill(MF.durationMinutes, { minutes: rest });
      return mfFill(hours === 1 ? MF.durationHour : MF.durationHours,
        { hours, minutes: rest });
    };
    const renderMutualFree = () => {
      if (!mfPanel) return;
      if (!mfState || mfState.enabled === false) { mfPanel.hidden = true; return; }
      mfPanel.hidden = false;
      mfPanel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p"); el.className = cls; el.textContent = text; return el;
      };
      mfPanel.append(line(MF.title ?? "", "people-profile-title"), line(MF.intro ?? ""));
      const toggle = document.createElement("button");
      toggle.type = "button"; toggle.className = "people-profile-close";
      toggle.setAttribute("aria-pressed", String(Boolean(mfState.sharing)));
      toggle.textContent = `${MF.ownToggleLabel ?? ""}: ${mfState.sharing ? "on" : "off"}`;
      toggle.disabled = mfBusy;
      toggle.addEventListener("click", async () => {
        mfBusy = true; renderMutualFree();
        const { data, error } = await supabase.rpc(RPCS.setTimetableSharing,
          { p_shared: !mfState.sharing });
        mfBusy = false;
        if (error || !data || data.ok === false) mfStatus = MF.ownSaveFailed ?? "";
        else {
          mfState = { ...mfState, sharing: data.sharing === true };
          mfStatus = mfState.sharing ? (MF.ownOn ?? "") : (MF.ownOff ?? "");
          if (!mfState.sharing) mfResult = null;
        }
        renderMutualFree();
      });
      mfPanel.append(toggle);
      if (!mfState.hasClasses) mfPanel.append(line(MF.noClasses ?? ""));
      if (mfStatus) mfPanel.append(line(mfStatus));
      const form2 = document.createElement("form");
      const label = document.createElement("label");
      label.textContent = MF.usernameLabel ?? "";
      const nameInput = document.createElement("input");
      nameInput.type = "text"; nameInput.autocomplete = "off";
      nameInput.placeholder = MF.usernamePlaceholder ?? "";
      nameInput.value = mfDraft;
      nameInput.addEventListener("input", () => { mfDraft = nameInput.value; });
      nameInput.setAttribute("aria-label", MF.usernameLabel ?? "");
      label.append(nameInput);
      const find = document.createElement("button");
      find.type = "submit"; find.className = "people-profile-close";
      find.textContent = MF.findLabel ?? ""; find.disabled = mfBusy;
      form2.append(label, find);
      form2.addEventListener("submit", async (event) => {
        event.preventDefault();
        const username = nameInput.value.trim().replace(/^@+/, "");
        if (!username) return;
        if (!mfState.sharing) {
          mfStatus = MF.needOwnOn ?? ""; mfResult = null; renderMutualFree(); return;
        }
        mfBusy = true; mfStatus = MF.finding ?? ""; mfResult = null;
        renderMutualFree();
        const { data, error } = await supabase.rpc(RPCS.mutualFreeSlots,
          { p_username: username });
        mfBusy = false;
        if (error || !data) mfStatus = MF.failed ?? "";
        else if (data.enabled === false) { mfState = { ...mfState, enabled: false }; }
        else if (data.found === false) mfStatus = mfFill(MF.notFound, { username });
        else if (data.sharing === false) mfStatus = mfFill(MF.notSharing, { username: data.username ?? username });
        else { mfStatus = ""; mfResult = data; }
        renderMutualFree();
      });
      mfPanel.append(form2);
      if (mfResult) {
        mfPanel.append(line(mfFill(MF.resultTitle,
          { username: mfResult.username ?? "" }), "people-profile-title"));
        const slots = Array.isArray(mfResult.slots) ? mfResult.slots : [];
        if (!slots.length) {
          mfPanel.append(line(mfFill(MF.none, {
            minutes: mfResult.minMinutes ?? 30,
            window: `${mfTime(mfResult.windowStart ?? "08:00")} \u2013 ${mfTime(mfResult.windowEnd ?? "18:00")}`,
          })));
        } else {
          for (const day of MF.days ?? []) {
            const daySlots = slots.filter((s) => s.weekday === day.value);
            if (!daySlots.length) continue;
            mfPanel.append(line(mfFill(MF.dayLine, {
              day: day.label,
              slots: daySlots.map((s) => mfFill(MF.slotLine, {
                range: `${mfTime(s.startsAt)} \u2013 ${mfTime(s.endsAt)}`,
                duration: mfDuration(s.minutes ?? 0),
              })).join(", "),
            })));
            if (ssState?.enabled) {
              for (const slot of daySlots) {
                const propose = document.createElement("button");
                propose.type = "button";
                propose.className = "people-profile-close";
                propose.disabled = mfBusy;
                propose.textContent = mfFill(SS.proposeLabel, {
                  day: day.label,
                  range: ssRange({ startsAt: slot.startsAt,
                    endsAt: studySlotProposalEnd(slot.startsAt,
                      slot.endsAt, SS.proposeMinutes) }),
                });
                propose.addEventListener("click",
                  () => void proposeStudySlot(slot));
                mfPanel.append(propose);
              }
            }
          }
        }
      }
      // Study slot proposals (v523 BIG): private to the pair;
      // incoming can accept/decline, either side can cancel.
      if (!ssState) mfPanel.append(line(SS.loading ?? ""));
      const proposals = Array.isArray(ssState?.proposals)
        ? ssState.proposals : [];
      if (ssState && (ssState.enabled || proposals.length)) {
        mfPanel.append(line(SS.title ?? "", "people-profile-title"),
          line(SS.intro ?? ""));
        if (ssStatus) mfPanel.append(line(ssStatus));
        if (!proposals.length) mfPanel.append(line(SS.empty ?? ""));
        if (ssState.copyEnabled && proposals.length) {
          const copySlots = document.createElement("button");
          copySlots.type = "button";
          copySlots.className = "people-profile-close";
          copySlots.textContent = SSC.label ?? "";
          copySlots.disabled = mfBusy;
          copySlots.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(
                studySlotsCopyText(proposals));
              ssStatus = SSC.copied ?? "";
              // Count only; who and when never leave this device.
              void supabase.rpc(RPCS.recordPeopleCopyStudySlots,
                { p_count: proposals.length })
                .then(() => {}, () => {});
            } catch { ssStatus = SSC.failed ?? ""; }
            renderMutualFree();
          });
          mfPanel.append(copySlots);
        }
        for (const proposal of proposals) {
          const vals = { username: proposal.username ?? "",
            day: ssDayLabel(proposal.weekday), range: ssRange(proposal) };
          mfPanel.append(line(mfFill(
            proposal.status === "accepted" ? SS.acceptedLine
              : proposal.incoming ? SS.incomingLine : SS.outgoingLine,
            vals)));
          const actions = proposal.status === "accepted"
            ? [["cancel", SS.cancelLabel]]
            : proposal.incoming
              ? [...(ssState.enabled ? [["accept", SS.acceptLabel]] : []),
                 ["decline", SS.declineLabel]]
              : [["cancel", SS.cancelLabel]];
          for (const [action, label] of actions) {
            const btn = document.createElement("button");
            btn.type = "button"; btn.className = "people-profile-close";
            btn.textContent = label ?? ""; btn.disabled = mfBusy;
            btn.addEventListener("click",
              () => void respondStudySlot(proposal, action));
            mfPanel.append(btn);
          }
        }
      }
    };
    if (mfPanel && RPCS.myMutualFreeState) {
      supabase.rpc(RPCS.myMutualFreeState).then(({ data, error }) => {
        if (error || !data) return;
        mfState = data; renderMutualFree();
        void refreshStudySlots();
      }).catch(() => {});
    }

    // Study group finder (PEOPLE.studyGroup): opt in with
    // subjects; matches are mutual only -- both opted in, at
    // least one shared subject, blocked excluded server-side.
    // Only @username + shared subjects show; no public counts.
    const SG = PEOPLE.studyGroup ?? {};
    const sgPanel = document.querySelector("#peopleStudyGroup");
    let sgState = null, sgStatus = "", sgBusy = false, sgShown = 0;
    let sgDraftOptIn = false, sgDraftSubjects = null;
    const SGC = SG.copy ?? {};
    const SGM = SG.matching ?? {};
    const SGMC = SGM.copy ?? {};
    let sgMatching = null;
    let sgPartnerCopyEnabled = true;
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.peopleStudyPartnerMatchingCopyEnabled)
      .maybeSingle()
      .then(({ data }) => {
        sgPartnerCopyEnabled = data?.value !== "false";
        renderStudyGroup();
      })
      .catch(() => { sgPartnerCopyEnabled = true; });
    // Pure builder (unit-tested by extraction): top matches
    // with score and reasons as plain text for the clipboard.
    function buildPartnerMatchesCopyText(entries, cfg, scoreLine) {
      const fill = (tpl, vals) => Object.entries(vals).reduce(
        (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)),
        tpl ?? "");
      const lines = [cfg?.heading ?? ""];
      for (const entry of (entries ?? []).slice(
          0, cfg?.topCount ?? 10)) {
        lines.push(fill(scoreLine, {
          username: entry.username ?? "",
          score: entry.score ?? 0 }));
        for (const reason of entry.reasons ?? []) {
          lines.push(`${cfg?.reasonPrefix ?? ""}${reason}`);
        }
      }
      return lines.join("\n");
    }
    // Pure helpers (unit-tested by extraction): plain-text
    // reasons for one scored match, and the score itself
    // from the central weights.
    const partnerScore = (match, cfg) => Math.min(cfg?.subjectMax ?? 40,
        (cfg?.subjectPoints ?? 10) * (match?.sharedSubjects?.length ?? 0))
      + Math.min(cfg?.freeSlotMax ?? 25,
        (cfg?.freeSlotPoints ?? 5) * (match?.freeSlots?.length ?? 0))
      + Math.min(cfg?.clubMax ?? 20,
        (cfg?.clubPoints ?? 10) * (match?.sharedClubs?.length ?? 0))
      + Math.min(cfg?.codingMax ?? 15,
        (cfg?.codingPoints ?? 5)
          * (match?.sharedCodingTopics?.length ?? 0));
    const partnerReasons = (match, cfg, joiner) => {
      const fill = (tpl, vals) => Object.entries(vals).reduce(
        (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
      const reasons = [];
      if (match?.sharedSubjects?.length) reasons.push(fill(
        cfg?.subjectsReason,
        { subjects: match.sharedSubjects.join(joiner ?? ", ") }));
      const slots = match?.freeSlots ?? [];
      if (slots.length) reasons.push(fill(cfg?.freeReason, {
        count: slots.length, plural: slots.length === 1 ? "" : "s",
        day: (cfg?.weekdays ?? [])[slots[0].weekday] ?? "",
        startsAt: slots[0].startsAt ?? "", endsAt: slots[0].endsAt ?? "",
      }));
      if (match?.sharedClubs?.length) reasons.push(fill(
        cfg?.clubsReason, { clubs: match.sharedClubs
          .map((slug) => String(slug).split("-")
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "))
          .join(cfg?.clubJoiner ?? ", ") }));
      if (match?.sharedCodingTopics?.length) reasons.push(fill(
        cfg?.codingReason,
        { topics: match.sharedCodingTopics.join(joiner ?? ", ") }));
      return reasons;
    };
    const refreshMatching = async () => {
      if (!RPCS.myStudyPartnerMatches) return;
      try {
        const { data, error } = await supabase.rpc(
          RPCS.myStudyPartnerMatches);
        if (!error && data) { sgMatching = data; renderStudyGroup(); }
      } catch {}
    };
    let sgCopyEnabled = true;
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.peopleCopyStudySubjectsEnabled).maybeSingle()
      .then(({ data }) => { sgCopyEnabled = data?.value !== "false"; renderStudyGroup(); })
      .catch(() => { sgCopyEnabled = true; });
    const sgFill = (tpl, vals) => Object.entries(vals).reduce(
      (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
    const renderStudyGroup = () => {
      if (!sgPanel || !sgState) return;
      if (sgState.enabled === false && !sgState.optIn) {
        sgPanel.hidden = true; return;
      }
      sgPanel.hidden = false;
      sgPanel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p"); el.className = cls; el.textContent = text; return el;
      };
      sgPanel.append(line(SG.title ?? "", "people-profile-title"), line(SG.intro ?? ""));
      if (sgState.enabled === false) {
        sgPanel.append(line(SG.featureOff ?? ""));
        if (sgStatus) sgPanel.append(line(sgStatus));
        const offBtn = document.createElement("button");
        offBtn.type = "button"; offBtn.className = "people-profile-close";
        offBtn.textContent = SG.turnOffLabel ?? ""; offBtn.disabled = sgBusy;
        offBtn.addEventListener("click", () => void saveStudyGroup(false, sgState.subjects ?? []));
        sgPanel.append(offBtn);
        return;
      }
      const label = document.createElement("label");
      label.textContent = SG.subjectsLabel ?? "";
      const input = document.createElement("input");
      input.type = "text"; input.autocomplete = "off";
      input.placeholder = SG.subjectsPlaceholder ?? "";
      input.setAttribute("aria-label", SG.subjectsLabel ?? "");
      input.value = sgDraftSubjects ?? (sgState.subjects ?? []).join(SG.subjectsJoiner ?? ", ");
      input.addEventListener("input", () => { sgDraftSubjects = input.value; });
      label.append(input);
      const toggle = document.createElement("button");
      toggle.type = "button"; toggle.className = "people-profile-close";
      toggle.setAttribute("aria-pressed", String(sgDraftOptIn));
      toggle.textContent = `${SG.optInLabel ?? ""}: ${sgDraftOptIn ? "on" : "off"}`;
      toggle.disabled = sgBusy;
      toggle.addEventListener("click", () => { sgDraftOptIn = !sgDraftOptIn; renderStudyGroup(); });
      const save = document.createElement("button");
      save.type = "button"; save.className = "people-profile-close";
      save.textContent = sgBusy ? (SG.savingLabel ?? "") : (SG.saveLabel ?? "");
      save.disabled = sgBusy;
      save.addEventListener("click", () => {
        const seen = new Set(); const subjects = [];
        for (const part of input.value.split(",")) {
          const subject = part.trim().replace(/\s+/g, " ");
          if (!subject || seen.has(subject.toLowerCase())) continue;
          seen.add(subject.toLowerCase()); subjects.push(subject);
        }
        if (subjects.length > (SG.maxSubjects ?? 8)
            || subjects.some((s) => s.length > (SG.subjectMaxLength ?? 40))) {
          sgStatus = sgFill(SG.saveFailed, { max: SG.maxSubjects ?? 8, chars: SG.subjectMaxLength ?? 40 });
          renderStudyGroup(); return;
        }
        if (sgDraftOptIn && !subjects.length) {
          sgStatus = SG.needSubjects ?? ""; renderStudyGroup(); return;
        }
        void saveStudyGroup(sgDraftOptIn, subjects);
      });
      sgPanel.append(label, toggle, save);
      if (sgCopyEnabled) {
        const copySubjects = document.createElement("button");
        copySubjects.type = "button"; copySubjects.className = "people-profile-close";
        copySubjects.textContent = SGC.label ?? "";
        copySubjects.addEventListener("click", async () => {
          const subjects = input.value.split(",").map((part) =>
            part.trim().replace(/\s+/g, " ")).filter(Boolean);
          if (!subjects.length) { sgStatus = SGC.emptyLabel ?? ""; renderStudyGroup(); return; }
          const text = `${SGC.heading ?? ""}\n${subjects.join(SG.subjectsJoiner ?? ", ")}`;
          try {
            await navigator.clipboard.writeText(text);
            copySubjects.textContent = SGC.copiedLabel ?? "";
            // Count only; subjects never leave this device.
            void supabase.rpc(RPCS.recordPeopleCopyStudySubjects).catch(() => {});
          } catch { copySubjects.textContent = SGC.failedLabel ?? ""; }
          setTimeout(() => { copySubjects.textContent = SGC.label ?? ""; },
            SGC.feedbackMs ?? 2500);
        });
        sgPanel.append(copySubjects);
      }
      if (sgStatus) sgPanel.append(line(sgStatus));
      if (!sgState.optIn) { sgPanel.append(line(SG.off ?? "")); return; }
      sgPanel.append(line(SG.on ?? ""), line(SG.matchesTitle ?? "", "people-profile-title"));
      // Copy partner matches (PEOPLE.studyGroup.matching.copy):
      // top ranked matches + reasons, clipboard only.
      const scoredForCopy = sgMatching?.enabled !== false
        && Array.isArray(sgMatching?.matches)
        && sgMatching.matches.length;
      if (scoredForCopy && sgPartnerCopyEnabled) {
        const copyMatches = document.createElement("button");
        copyMatches.type = "button";
        copyMatches.className = "people-profile-close";
        copyMatches.textContent = SGMC.label ?? "";
        copyMatches.addEventListener("click", async () => {
          const entries = sgMatching.matches
            .slice(0, SGMC.topCount ?? 10)
            .map((match) => ({
              username: match.username ?? "",
              score: match.score ?? partnerScore(match, SGM),
              reasons: partnerReasons(
                match, SGM, SG.subjectsJoiner),
            }));
          try {
            await navigator.clipboard.writeText(
              buildPartnerMatchesCopyText(
                entries, SGMC, SGM.scoreLine));
            copyMatches.textContent = SGMC.copiedLabel ?? "";
            // Count only; who matched never leaves this device.
            void supabase.rpc(
              RPCS.recordPeopleCopyPartnerMatches,
              { p_count: entries.length }).catch(() => {});
          } catch {
            copyMatches.textContent = SGMC.failedLabel ?? "";
          }
          setTimeout(() => {
            copyMatches.textContent = SGMC.label ?? "";
          }, SGMC.feedbackMs ?? 2500);
        });
        sgPanel.append(copyMatches);
      }
      const scored = sgMatching?.enabled !== false
        && Array.isArray(sgMatching?.matches) && sgMatching.matches.length;
      const matches = scored ? sgMatching.matches
        : (Array.isArray(sgState.matches) ? sgState.matches : []);
      if (!matches.length) { sgPanel.append(line(SG.empty ?? "")); return; }
      sgShown = Math.min(matches.length, Math.max(sgShown, SG.pageSize ?? 10));
      for (const match of matches.slice(0, sgShown)) {
        const row = line("");
        const open = document.createElement("button");
        open.type = "button"; open.className = "people-profile-close";
        open.textContent = scored
          ? sgFill(SGM.scoreLine, {
              username: match.username ?? "",
              score: match.score ?? partnerScore(match, SGM) })
          : sgFill(SG.matchLine, {
              username: match.username ?? "",
              subjects: (match.sharedSubjects ?? [])
                .join(SG.subjectsJoiner ?? ", ") });
        open.addEventListener("click", () => void openProfile(match.username));
        const message = document.createElement("button");
        message.type = "button"; message.className = "people-profile-close";
        message.textContent = SG.messageLabel ?? "";
        message.addEventListener("click", async () => {
          message.disabled = true;
          try {
            const conversationId = await ensureConversation(match.userId);
            location.href = `/people?c=${encodeURIComponent(conversationId)}`;
          } catch { sgStatus = SG.messageFailed ?? ""; message.disabled = false; renderStudyGroup(); }
        });
        row.append(open, message);
        if (scored) {
          const jam = document.createElement("button");
          jam.type = "button"; jam.className = "people-profile-close";
          jam.textContent = SGM.jamLabel ?? "";
          jam.addEventListener("click", async () => {
            jam.disabled = true;
            jam.textContent = SGM.jamSendingLabel ?? "";
            try {
              const conversationId = await ensureConversation(match.userId);
              const { data, error } = await supabase.rpc(
                RPCS.startJamInChat,
                { p_conversation_id: conversationId });
              if (error || !data || data.status === "disabled"
                  || data.status === "failed") throw new Error("jam");
              sgStatus = SGM.jamSentLabel ?? "";
            } catch { sgStatus = SGM.jamFailedLabel ?? ""; }
            renderStudyGroup();
          });
          row.append(jam);
        }
        sgPanel.append(row);
        if (scored) {
          for (const reason of partnerReasons(
              match, SGM, SG.subjectsJoiner)) {
            sgPanel.append(line(reason));
          }
        }
      }
      if (matches.length > (SG.pageSize ?? 10)) {
        sgPanel.append(line(sgFill(SG.showing, { shown: sgShown, total: matches.length })));
      }
      if (sgShown < matches.length) {
        const more = document.createElement("button");
        more.type = "button"; more.className = "people-profile-close";
        more.textContent = SG.loadMore ?? "";
        more.addEventListener("click", () => { sgShown += SG.pageSize ?? 10; renderStudyGroup(); });
        sgPanel.append(more);
      }
    };
    const saveStudyGroup = async (optIn, subjects) => {
      sgBusy = true; renderStudyGroup();
      const { data, error } = await supabase.rpc(RPCS.setStudyGroupFinder,
        { p_subjects: subjects, p_opt_in: optIn });
      sgBusy = false;
      if (error || !data || data.ok === false) {
        sgStatus = data?.enabled === false ? (SG.featureOff ?? "")
          : sgFill(SG.saveFailed, { max: SG.maxSubjects ?? 8, chars: SG.subjectMaxLength ?? 40 });
        if (data?.enabled === false && sgState) sgState = { ...sgState, enabled: false };
        renderStudyGroup(); return;
      }
      sgState = data; sgDraftOptIn = data.optIn === true;
      sgDraftSubjects = null; sgShown = 0;
      sgStatus = data.optIn ? (SG.on ?? "") : (SG.off ?? "");
      renderStudyGroup();
      void refreshMatching();
    };
    if (sgPanel && RPCS.myStudyGroupFinder) {
      supabase.rpc(RPCS.myStudyGroupFinder).then(({ data, error }) => {
        if (error || !data) return;
        sgState = data; sgDraftOptIn = data.optIn === true;
        renderStudyGroup();
        void refreshMatching();
      }).catch(() => {});
    }
    // Skill swap board (PEOPLE.skillSwap): opt-in listing of
    // skills I can help with + want to learn; browse/search
    // active listings, matches ranked offer<->want with plain
    // reasons, Message via ensureConversation. Text nodes
    // only (escaped by construction), @username single label.
    const SKW = PEOPLE.skillSwap ?? {};
    const SKWCF = SKW.categoryFilter ?? {};
    const skwPanel = document.querySelector("#peopleSkillSwap");
    let skwState = null, skwStatus = "", skwBusy = false, skwShown = 0;
    let skwFailed = false, skwSearch = "", skwDraft = null, skwSig = "";
    let skwCategory = "all", skwCategoryFilterEnabled = true;
    // Pure helpers (unit-tested by extraction): tag
    // normalising, match reasons and ranking.
    function normalizeSkillTags(value, cfg) {
      const seen = new Set(); const tags = [];
      for (const part of String(value ?? "").split(",")) {
        const tag = part.trim().replace(/\s+/g, " ");
        if (!tag || seen.has(tag.toLowerCase())) continue;
        seen.add(tag.toLowerCase()); tags.push(tag);
      }
      if (tags.length > (cfg?.maxTags ?? 8)
          || tags.some((t) => t.length > (cfg?.tagMaxLength ?? 40)))
        return null;
      return tags;
    }
    function skillOverlap(mine, theirs) {
      const theirKeys = new Map((theirs ?? []).map(
        (t) => [String(t).toLowerCase(), t]));
      const seen = new Set(); const out = [];
      for (const tag of mine ?? []) {
        const key = String(tag).toLowerCase();
        if (theirKeys.has(key) && !seen.has(key)) {
          seen.add(key); out.push(theirKeys.get(key));
        }
      }
      return out;
    }
    function rankSkillSwapListings(listings, own, query) {
      const needle = String(query ?? "").trim().toLowerCase()
        .replace(/^@+/, "");
      const myOffer = [...(own?.offerTags ?? []),
        ...(own?.offerCategories ?? [])];
      const myWant = [...(own?.wantTags ?? []),
        ...(own?.wantCategories ?? [])];
      return (listings ?? []).map((listing) => {
        const theyOffer = skillOverlap(myWant,
          [...(listing.offerTags ?? []),
           ...(listing.offerCategories ?? [])]);
        const theyWant = skillOverlap(myOffer,
          [...(listing.wantTags ?? []),
           ...(listing.wantCategories ?? [])]);
        return { ...listing, theyOffer, theyWant,
          score: theyOffer.length * 2 + theyWant.length * 2
            + (theyOffer.length && theyWant.length ? 1 : 0) };
      }).filter((listing) => !needle
        || [listing.username, ...(listing.offerTags ?? []),
            ...(listing.wantTags ?? []),
            ...(listing.offerCategories ?? []),
            ...(listing.wantCategories ?? [])]
          .some((v) => String(v ?? "").toLowerCase()
            .includes(needle)))
        .sort((a, b) => b.score - a.score
          || String(a.username).localeCompare(String(b.username)));
    }
    // Pure category filter (unit-tested by extraction):
    // All, or listings offering/wanting that central category.
    function filterSkillSwapByCategory(listings, category) {
      if (!category || category === "all") return listings ?? [];
      return (listings ?? []).filter((listing) =>
        [...(listing.offerCategories ?? []),
         ...(listing.wantCategories ?? [])].includes(category));
    }
    const skwFill = (tpl, vals) => Object.entries(vals).reduce(
      (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
    const skwDraftFrom = (own) => ({
      offer: (own?.offerTags ?? []).join(SKW.skillsJoiner ?? ", "),
      want: (own?.wantTags ?? []).join(SKW.skillsJoiner ?? ", "),
      offerCategories: [...(own?.offerCategories ?? [])],
      wantCategories: [...(own?.wantCategories ?? [])],
      availability: own?.availability ?? "",
      note: own?.note ?? "",
      active: own ? own.active !== false : true,
    });
    const renderSkillSwap = () => {
      if (!skwPanel) return;
      skwPanel.hidden = false;
      skwPanel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p");
        el.className = cls; el.textContent = text; return el;
      };
      const btn = (label, fn) => {
        const el = document.createElement("button");
        el.type = "button"; el.className = "people-profile-close";
        el.textContent = label; el.disabled = skwBusy;
        el.addEventListener("click", fn); return el;
      };
      skwPanel.append(line(SKW.title ?? "", "people-profile-title"),
        line(SKW.intro ?? ""));
      if (skwFailed) { skwPanel.append(line(SKW.unavailable ?? "")); return; }
      if (!skwState) { skwPanel.append(line(SKW.loading ?? "")); return; }
      const own = skwState.own ?? null;
      if (!skwDraft) skwDraft = skwDraftFrom(own);
      if (skwStatus) skwPanel.append(line(skwStatus));
      skwPanel.append(line(SKW.ownTitle ?? "", "people-profile-title"));
      if (own) skwPanel.append(line(own.active
        ? (SKW.ownActiveLine ?? "") : (SKW.ownPausedLine ?? "")));
      else skwPanel.append(line(SKW.noOwn ?? ""));
      if (skwState.enabled === false) {
        skwPanel.append(line(SKW.featureOff ?? ""));
        if (own?.active) skwPanel.append(btn(SKW.pauseLabel ?? "",
          () => void saveSkillSwap({ ...skwDraftFrom(own),
            active: false }, SKW.paused)));
        if (own) skwPanel.append(btn(SKW.deleteLabel ?? "",
          () => void deleteSkillSwap()));
        return;
      }
      const field = (labelText, value, placeholder, max, key) => {
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.type = "text"; input.autocomplete = "off";
        input.value = value; input.placeholder = placeholder;
        input.maxLength = max;
        input.setAttribute("aria-label", labelText);
        input.addEventListener("input", () => {
          skwDraft[key] = input.value; });
        label.append(input); return label;
      };
      const categoryRow = (labelText, key) => {
        const wrap = document.createElement("p");
        wrap.className = "people-profile-line";
        wrap.append(document.createTextNode(labelText));
        for (const category of SKW.categories ?? []) {
          const chip = btn(category, () => {
            const list = skwDraft[key];
            const at = list.indexOf(category);
            if (at >= 0) list.splice(at, 1);
            else if (list.length < (SKW.maxCategories ?? 4))
              list.push(category);
            renderSkillSwap();
          });
          chip.setAttribute("aria-pressed",
            String(skwDraft[key].includes(category)));
          wrap.append(chip);
        }
        return wrap;
      };
      skwPanel.append(
        field(SKW.offerLabel ?? "", skwDraft.offer,
          SKW.offerPlaceholder ?? "",
          ((SKW.maxTags ?? 8) * ((SKW.tagMaxLength ?? 40) + 2)), "offer"),
        categoryRow(SKW.offerCategoriesLabel ?? "", "offerCategories"),
        field(SKW.wantLabel ?? "", skwDraft.want,
          SKW.wantPlaceholder ?? "",
          ((SKW.maxTags ?? 8) * ((SKW.tagMaxLength ?? 40) + 2)), "want"),
        categoryRow(SKW.wantCategoriesLabel ?? "", "wantCategories"),
        field(SKW.availabilityLabel ?? "", skwDraft.availability,
          SKW.availabilityPlaceholder ?? "", SKW.availabilityMax ?? 80,
          "availability"),
        field(SKW.noteLabel ?? "", skwDraft.note,
          SKW.notePlaceholder ?? "", SKW.noteMax ?? 200, "note"));
      const activeToggle = btn(
        `${SKW.activeLabel ?? ""}: ${skwDraft.active ? "on" : "off"}`,
        () => { skwDraft.active = !skwDraft.active; renderSkillSwap(); });
      activeToggle.setAttribute("aria-pressed", String(skwDraft.active));
      skwPanel.append(activeToggle,
        btn(skwBusy ? (SKW.savingLabel ?? "") : (SKW.saveLabel ?? ""),
          () => void saveSkillSwap(skwDraft, SKW.saved)));
      if (own?.active) skwPanel.append(btn(SKW.pauseLabel ?? "",
        () => void saveSkillSwap({ ...skwDraftFrom(own),
          active: false }, SKW.paused)));
      if (own && !own.active) skwPanel.append(btn(SKW.resumeLabel ?? "",
        () => void saveSkillSwap({ ...skwDraftFrom(own),
          active: true }, SKW.resumed)));
      if (own) skwPanel.append(btn(SKW.deleteLabel ?? "",
        () => void deleteSkillSwap()));
      // Browse/search active listings, matches first.
      skwPanel.append(line(SKW.browseTitle ?? "", "people-profile-title"));
      const searchLabel = document.createElement("label");
      searchLabel.textContent = SKW.searchLabel ?? "";
      const search = document.createElement("input");
      search.type = "search"; search.autocomplete = "off";
      search.value = skwSearch; search.maxLength = SKW.searchMax ?? 80;
      search.placeholder = SKW.searchPlaceholder ?? "";
      search.setAttribute("aria-label", SKW.searchLabel ?? "");
      search.addEventListener("input", () => {
        skwSearch = search.value; skwShown = 0; renderSkillSwap();
        const again = skwPanel.querySelector("input[type=search]");
        if (again) { again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length); }
      });
      searchLabel.append(search); skwPanel.append(searchLabel);
      if (skwCategoryFilterEnabled) {
        const row = line("");
        row.setAttribute("aria-label", SKWCF.label ?? "");
        for (const category of [SKWCF.allLabel ?? "All",
            ...(SKW.categories ?? [])]) {
          const value = category === (SKWCF.allLabel ?? "All")
            ? "all" : category;
          const chip = btn(category, () => {
            if (skwCategory === value) return;
            skwCategory = value; skwShown = 0; renderSkillSwap();
            // Count only; never which category was picked.
            void Promise.resolve(supabase.rpc(
              RPCS.recordPeopleSkillSwapCategoryFilter)).catch(() => {});
          });
          chip.setAttribute("aria-pressed",
            String(skwCategory === value));
          row.append(chip);
        }
        skwPanel.append(row);
      }
      const ranked = filterSkillSwapByCategory(
        rankSkillSwapListings(skwState.listings ?? [], own, skwSearch),
        skwCategoryFilterEnabled ? skwCategory : "all");
      if (!ranked.length) {
        skwPanel.append(line(skwCategoryFilterEnabled
            && skwCategory !== "all" ? (SKWCF.empty ?? "")
          : skwSearch.trim()
            ? (SKW.emptySearch ?? "") : (SKW.empty ?? "")));
        return;
      }
      skwShown = Math.min(ranked.length,
        Math.max(skwShown, SKW.pageSize ?? 10));
      for (const listing of ranked.slice(0, skwShown)) {
        const row = line("");
        const open = btn(`@${listing.username ?? ""}`,
          () => void openProfile(listing.username));
        const message = btn(SKW.messageLabel ?? "", async () => {
          message.disabled = true;
          try {
            const conversationId =
              await ensureConversation(listing.userId);
            location.href =
              `/people?c=${encodeURIComponent(conversationId)}`;
          } catch {
            skwStatus = SKW.messageFailed ?? "";
            message.disabled = false; renderSkillSwap();
          }
        });
        row.append(open, message); skwPanel.append(row);
        const offers = [...(listing.offerTags ?? []),
          ...(listing.offerCategories ?? [])];
        const wants = [...(listing.wantTags ?? []),
          ...(listing.wantCategories ?? [])];
        if (offers.length) skwPanel.append(line(skwFill(SKW.offersLine,
          { skills: offers.join(SKW.skillsJoiner ?? ", ") })));
        if (wants.length) skwPanel.append(line(skwFill(SKW.wantsLine,
          { skills: wants.join(SKW.skillsJoiner ?? ", ") })));
        if (listing.availability) skwPanel.append(line(
          skwFill(SKW.availabilityLine,
            { availability: listing.availability })));
        if (listing.note) skwPanel.append(line(listing.note));
        if (listing.theyOffer?.length) skwPanel.append(line(
          skwFill(SKW.theyOfferReason, { skills:
            listing.theyOffer.join(SKW.skillsJoiner ?? ", ") })));
        if (listing.theyWant?.length) skwPanel.append(line(
          skwFill(SKW.theyWantReason, { skills:
            listing.theyWant.join(SKW.skillsJoiner ?? ", ") })));
      }
      if (ranked.length > (SKW.pageSize ?? 10)) {
        skwPanel.append(line(skwFill(SKW.showing,
          { shown: skwShown, total: ranked.length })));
      }
      if (skwShown < ranked.length) {
        skwPanel.append(btn(SKW.loadMore ?? "", () => {
          skwShown += SKW.pageSize ?? 10; renderSkillSwap(); }));
      }
    };
    const refreshSkillSwap = async (countView = false) => {
      if (!skwPanel || !RPCS.myPeopleSkillSwap) return;
      const { data, error } = await supabase.rpc(
        RPCS.myPeopleSkillSwap, { p_count_view: countView });
      if (error || !data) {
        if (!skwState) { skwFailed = true; renderSkillSwap(); }
        return;
      }
      const sig = JSON.stringify(data);
      if (sig === skwSig && skwState) return;
      skwSig = sig; skwState = data; skwFailed = false;
      if (!skwDraft) skwDraft = skwDraftFrom(data.own ?? null);
      renderSkillSwap();
    };
    const saveSkillSwap = async (draft, doneText) => {
      const offerTags = normalizeSkillTags(draft.offer, SKW);
      const wantTags = normalizeSkillTags(draft.want, SKW);
      const valid = offerTags && wantTags
        && (offerTags.length + draft.offerCategories.length
          + wantTags.length + draft.wantCategories.length) > 0
        && draft.availability.length <= (SKW.availabilityMax ?? 80)
        && draft.note.length <= (SKW.noteMax ?? 200);
      if (!valid) {
        skwStatus = skwFill(SKW.saveFailed,
          { max: SKW.maxTags ?? 8, chars: SKW.tagMaxLength ?? 40 });
        renderSkillSwap(); return;
      }
      skwBusy = true; renderSkillSwap();
      const { data, error } = await supabase.rpc(
        RPCS.savePeopleSkillSwap, {
          p_offer_tags: offerTags, p_want_tags: wantTags,
          p_offer_categories: draft.offerCategories,
          p_want_categories: draft.wantCategories,
          p_availability: draft.availability.trim(),
          p_note: draft.note.trim(), p_active: draft.active });
      skwBusy = false;
      if (error || !data || data.ok === false) {
        skwStatus = data?.enabled === false
          ? (SKW.featureOff ?? "")
          : skwFill(SKW.saveFailed,
              { max: SKW.maxTags ?? 8, chars: SKW.tagMaxLength ?? 40 });
        if (data?.enabled === false && skwState)
          skwState = { ...skwState, enabled: false };
        renderSkillSwap(); return;
      }
      skwDraft = null; skwSig = ""; skwStatus = doneText ?? (SKW.saved ?? "");
      await refreshSkillSwap();
      skwStatus = doneText ?? (SKW.saved ?? ""); renderSkillSwap();
    };
    const deleteSkillSwap = async () => {
      skwBusy = true; renderSkillSwap();
      const { data, error } = await supabase.rpc(
        RPCS.deletePeopleSkillSwap);
      skwBusy = false;
      if (error || !data || data.ok === false) {
        skwStatus = SKW.deleteFailed ?? ""; renderSkillSwap(); return;
      }
      skwDraft = null; skwSig = ""; skwStatus = SKW.deleted ?? "";
      await refreshSkillSwap();
      skwStatus = SKW.deleted ?? ""; renderSkillSwap();
    };
    if (skwPanel) {
      renderSkillSwap();
      void supabase.from(TABLES.siteSettings).select("value")
        .eq("key", SITE_SETTING_KEYS.peopleSkillSwapCategoryFilterEnabled)
        .maybeSingle().then(({ data, error }) => {
          if (error) return;
          skwCategoryFilterEnabled = data?.value !== "false";
          if (!skwCategoryFilterEnabled) skwCategory = "all";
          renderSkillSwap();
        }).catch(() => {});
      void refreshSkillSwap(true);
      window.setInterval(() => { void refreshSkillSwap(); },
        SKW.refreshMs ?? 30000);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void refreshSkillSwap();
      });
    }
    // Jam taste match (PEOPLE.tasteMatch): opt in to match
    // with others who also opted in, ranked by shared songs
    // from your own Jam history. Mutual only, blocked excluded
    // server-side; only @username, shared count/share and
    // shared artists from your own history show.
    const TM = PEOPLE.tasteMatch ?? {};
    const TMC = TM.copy ?? {};
    const tmPanel = document.querySelector("#peopleTasteMatch");
    let tmState = null, tmStatus = "", tmBusy = false, tmShown = 0;
    let tmCopyEnabled = true;
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.peopleTasteMatchCopyEnabled).maybeSingle()
      .then(({ data }) => { tmCopyEnabled = data?.value !== "false"; renderTasteMatch(); })
      .catch(() => { tmCopyEnabled = true; });
    const tmFill = (tpl, vals) => Object.entries(vals).reduce(
      (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
    // Pure copy text (unit-tested by extraction): heading,
    // match lines and shared-artist lines, plain text only.
    const tasteMatchCopyText = (matches, cfg, tm) => [
      cfg?.heading ?? "",
      ...(matches ?? []).flatMap((match) => {
        const lines = [tasteMatchLine(match, tm)];
        const artists = (match.sharedArtists ?? [])
          .slice(0, tm?.maxArtists ?? 3);
        if (artists.length) lines.push((tm?.artistsLine ?? "")
          .replace("{artists}",
            artists.join(tm?.artistsJoiner ?? ", ")));
        return lines;
      }),
    ].join("\n");
    // Pure match line (unit-tested by extraction).
    const tasteMatchLine = (match, cfg) => (cfg?.matchLine ?? "")
      .replace("{username}", match?.username ?? "")
      .replace("{shared}", String(match?.sharedSongs ?? 0))
      .replace("{pct}", String(match?.matchPct ?? 0));
    const renderTasteMatch = () => {
      if (!tmPanel || !tmState) return;
      if (tmState.enabled === false && !tmState.optIn) {
        tmPanel.hidden = true; return;
      }
      tmPanel.hidden = false;
      tmPanel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p"); el.className = cls; el.textContent = text; return el;
      };
      tmPanel.append(line(TM.title ?? "", "people-profile-title"), line(TM.intro ?? ""));
      if (tmState.enabled === false) {
        tmPanel.append(line(TM.featureOff ?? ""));
        if (tmStatus) tmPanel.append(line(tmStatus));
        const offBtn = document.createElement("button");
        offBtn.type = "button"; offBtn.className = "people-profile-close";
        offBtn.textContent = TM.turnOffLabel ?? ""; offBtn.disabled = tmBusy;
        offBtn.addEventListener("click", () => void saveTasteMatch(false));
        tmPanel.append(offBtn);
        return;
      }
      const toggle = document.createElement("button");
      toggle.type = "button"; toggle.className = "people-profile-close";
      toggle.setAttribute("aria-pressed", String(tmState.optIn === true));
      toggle.textContent = tmBusy ? (TM.savingLabel ?? "")
        : `${TM.optInLabel ?? ""}: ${tmState.optIn ? "on" : "off"}`;
      toggle.disabled = tmBusy;
      toggle.addEventListener("click", () => void saveTasteMatch(!tmState.optIn));
      tmPanel.append(toggle);
      if ((tmState.ownSongs ?? 0) > 0) {
        tmPanel.append(line(tmFill(TM.ownLine, {
          songs: tmState.ownSongs, artists: tmState.ownArtists ?? 0 })));
      } else {
        tmPanel.append(line(TM.noHistory ?? ""));
      }
      if (tmStatus) tmPanel.append(line(tmStatus));
      if (!tmState.optIn) { tmPanel.append(line(TM.off ?? "")); return; }
      tmPanel.append(line(TM.on ?? ""), line(TM.matchesTitle ?? "", "people-profile-title"));
      const matches = Array.isArray(tmState.matches) ? tmState.matches : [];
      if (!matches.length) { tmPanel.append(line(TM.empty ?? "")); return; }
      if (tmCopyEnabled) {
        const copyMatches = document.createElement("button");
        copyMatches.type = "button"; copyMatches.className = "people-profile-close";
        copyMatches.textContent = TMC.label ?? "";
        copyMatches.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(
              tasteMatchCopyText(matches, TMC, TM));
            copyMatches.textContent = TMC.copiedLabel ?? "";
            // Count only; matches never leave this device.
            void supabase.rpc(RPCS.recordPeopleTasteMatchCopy).catch(() => {});
          } catch { copyMatches.textContent = TMC.failedLabel ?? ""; }
          setTimeout(() => { copyMatches.textContent = TMC.label ?? ""; },
            TMC.feedbackMs ?? 2500);
        });
        tmPanel.append(copyMatches);
      }
      tmShown = Math.min(matches.length, Math.max(tmShown, TM.pageSize ?? 10));
      for (const match of matches.slice(0, tmShown)) {
        const row = line("");
        const open = document.createElement("button");
        open.type = "button"; open.className = "people-profile-close";
        open.textContent = tasteMatchLine(match, TM);
        open.addEventListener("click", () => void openProfile(match.username));
        const message = document.createElement("button");
        message.type = "button"; message.className = "people-profile-close";
        message.textContent = TM.messageLabel ?? "";
        message.addEventListener("click", async () => {
          message.disabled = true;
          try {
            const conversationId = await ensureConversation(match.userId);
            location.href = `/people?c=${encodeURIComponent(conversationId)}`;
          } catch { tmStatus = TM.messageFailed ?? ""; message.disabled = false; renderTasteMatch(); }
        });
        row.append(open, message);
        tmPanel.append(row);
        const artists = (match.sharedArtists ?? []).slice(0, TM.maxArtists ?? 3);
        if (artists.length) {
          tmPanel.append(line(tmFill(TM.artistsLine, {
            artists: artists.join(TM.artistsJoiner ?? ", ") })));
        }
      }
      if (matches.length > (TM.pageSize ?? 10)) {
        tmPanel.append(line(tmFill(TM.showing, { shown: tmShown, total: matches.length })));
      }
      if (tmShown < matches.length) {
        const more = document.createElement("button");
        more.type = "button"; more.className = "people-profile-close";
        more.textContent = TM.loadMore ?? "";
        more.addEventListener("click", () => { tmShown += TM.pageSize ?? 10; renderTasteMatch(); });
        tmPanel.append(more);
      }
    };
    const saveTasteMatch = async (optIn) => {
      tmBusy = true; renderTasteMatch();
      const { data, error } = await supabase.rpc(RPCS.setJamTasteMatch,
        { p_opt_in: optIn });
      tmBusy = false;
      if (error || !data || data.ok === false) {
        tmStatus = data?.enabled === false ? (TM.featureOff ?? "") : (TM.saveFailed ?? "");
        if (data?.enabled === false && tmState) tmState = { ...tmState, enabled: false };
        renderTasteMatch(); return;
      }
      tmState = data; tmShown = 0;
      tmStatus = data.optIn ? (TM.on ?? "") : (TM.off ?? "");
      renderTasteMatch();
    };
    if (tmPanel && RPCS.myJamTasteMatch) {
      supabase.rpc(RPCS.myJamTasteMatch).then(({ data, error }) => {
        if (error || !data) return;
        tmState = data;
        renderTasteMatch();
      }).catch(() => {});
    }

    // Coding match (PEOPLE.codingMatch): opt in with coding
    // topics; matches are mutual only -- both opted in, at
    // least one shared topic, blocked excluded server-side,
    // ranked by shared topics. Only @username + shared topics
    // show; no public counts.
    const CM = PEOPLE.codingMatch ?? {};
    const CMC = CM.copy ?? {};
    let cmCopyEnabled = true;
    supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.peopleCodingMatchCopyEnabled).maybeSingle()
      .then(({ data }) => { cmCopyEnabled = data?.value !== "false"; renderCodingMatch(); })
      .catch(() => { cmCopyEnabled = true; });
    // Pure copy text (unit-tested by extraction): heading plus
    // one @username + shared topics line per match.
    const codingMatchCopyText = (matches, cfg, cm) => [
      cfg?.heading ?? "",
      ...(matches ?? []).map((match) => (cm?.matchLine ?? "")
        .replace("{username}", match?.username ?? "")
        .replace("{topics}", (match?.sharedTopics ?? [])
          .join(cm?.topicsJoiner ?? ", "))),
    ].join("\n");
    const cmPanel = document.querySelector("#peopleCodingMatch");
    let cmState = null, cmStatus = "", cmBusy = false, cmShown = 0;
    let cmDraftOptIn = false, cmDraftTopics = null;
    const cmFill = (tpl, vals) => Object.entries(vals).reduce(
      (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
    const cmParse = (value) => {
      const seen = new Set(); const topics = [];
      for (const part of String(value ?? "").split(",")) {
        const topic = part.trim().replace(/\s+/g, " ");
        if (!topic || seen.has(topic.toLowerCase())) continue;
        seen.add(topic.toLowerCase()); topics.push(topic);
      }
      return topics;
    };
    const renderCodingMatch = () => {
      if (!cmPanel || !cmState) return;
      if (cmState.enabled === false && !cmState.optIn) {
        cmPanel.hidden = true; return;
      }
      cmPanel.hidden = false;
      cmPanel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p"); el.className = cls; el.textContent = text; return el;
      };
      cmPanel.append(line(CM.title ?? "", "people-profile-title"), line(CM.intro ?? ""));
      if (cmState.enabled === false) {
        cmPanel.append(line(CM.featureOff ?? ""));
        if (cmStatus) cmPanel.append(line(cmStatus));
        const offBtn = document.createElement("button");
        offBtn.type = "button"; offBtn.className = "people-profile-close";
        offBtn.textContent = CM.turnOffLabel ?? ""; offBtn.disabled = cmBusy;
        offBtn.addEventListener("click", () => void saveCodingMatch(false, cmState.topics ?? []));
        cmPanel.append(offBtn);
        return;
      }
      const label = document.createElement("label");
      label.textContent = CM.topicsLabel ?? "";
      const input = document.createElement("input");
      input.type = "text"; input.autocomplete = "off";
      input.placeholder = CM.topicsPlaceholder ?? "";
      input.setAttribute("aria-label", CM.topicsLabel ?? "");
      input.value = cmDraftTopics ?? (cmState.topics ?? []).join(CM.topicsJoiner ?? ", ");
      input.addEventListener("input", () => { cmDraftTopics = input.value; });
      label.append(input);
      cmPanel.append(label);
      const suggestions = Array.isArray(CM.suggestions) ? CM.suggestions : [];
      if (suggestions.length) {
        const row = line(CM.suggestionsLabel ?? "");
        for (const topic of suggestions) {
          const chip = document.createElement("button");
          chip.type = "button"; chip.className = "people-profile-close";
          chip.textContent = topic;
          chip.addEventListener("click", () => {
            const topics = cmParse(input.value);
            const at = topics.findIndex(
              (t) => t.toLowerCase() === topic.toLowerCase());
            if (at >= 0) topics.splice(at, 1); else topics.push(topic);
            cmDraftTopics = topics.join(CM.topicsJoiner ?? ", ");
            renderCodingMatch();
          });
          row.append(" ", chip);
        }
        cmPanel.append(row);
      }
      const toggle = document.createElement("button");
      toggle.type = "button"; toggle.className = "people-profile-close";
      toggle.setAttribute("aria-pressed", String(cmDraftOptIn));
      toggle.textContent = `${CM.optInLabel ?? ""}: ${cmDraftOptIn ? "on" : "off"}`;
      toggle.disabled = cmBusy;
      toggle.addEventListener("click", () => { cmDraftOptIn = !cmDraftOptIn; renderCodingMatch(); });
      const save = document.createElement("button");
      save.type = "button"; save.className = "people-profile-close";
      save.textContent = cmBusy ? (CM.savingLabel ?? "") : (CM.saveLabel ?? "");
      save.disabled = cmBusy;
      save.addEventListener("click", () => {
        const topics = cmParse(input.value);
        if (topics.length > (CM.maxTopics ?? 8)
            || topics.some((t) => t.length > (CM.topicMaxLength ?? 40))) {
          cmStatus = cmFill(CM.saveFailed, { max: CM.maxTopics ?? 8, chars: CM.topicMaxLength ?? 40 });
          renderCodingMatch(); return;
        }
        if (cmDraftOptIn && !topics.length) {
          cmStatus = CM.needTopics ?? ""; renderCodingMatch(); return;
        }
        void saveCodingMatch(cmDraftOptIn, topics);
      });
      cmPanel.append(toggle, save);
      if (cmStatus) cmPanel.append(line(cmStatus));
      if (!cmState.optIn) { cmPanel.append(line(CM.off ?? "")); return; }
      cmPanel.append(line(CM.on ?? ""), line(CM.matchesTitle ?? "", "people-profile-title"));
      const matches = Array.isArray(cmState.matches) ? cmState.matches : [];
      if (!matches.length) { cmPanel.append(line(CM.empty ?? "")); return; }
      if (cmCopyEnabled) {
        const copyMatches = document.createElement("button");
        copyMatches.type = "button"; copyMatches.className = "people-profile-close";
        copyMatches.textContent = CMC.label ?? "";
        copyMatches.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(
              codingMatchCopyText(matches, CMC, CM));
            copyMatches.textContent = CMC.copiedLabel ?? "";
            // Count only; matches never leave this device.
            void supabase.rpc(RPCS.recordPeopleCodingMatchCopy,
              { p_matches: matches.length }).catch(() => {});
          } catch { copyMatches.textContent = CMC.failedLabel ?? ""; }
          setTimeout(() => { copyMatches.textContent = CMC.label ?? ""; },
            CMC.feedbackMs ?? 2500);
        });
        cmPanel.append(copyMatches);
      }
      cmShown = Math.min(matches.length, Math.max(cmShown, CM.pageSize ?? 10));
      for (const match of matches.slice(0, cmShown)) {
        const row = line("");
        const open = document.createElement("button");
        open.type = "button"; open.className = "people-profile-close";
        open.textContent = cmFill(CM.matchLine, {
          username: match.username ?? "",
          topics: (match.sharedTopics ?? []).join(CM.topicsJoiner ?? ", "),
        });
        open.addEventListener("click", () => void openProfile(match.username));
        const message = document.createElement("button");
        message.type = "button"; message.className = "people-profile-close";
        message.textContent = CM.messageLabel ?? "";
        message.addEventListener("click", async () => {
          message.disabled = true;
          try {
            const conversationId = await ensureConversation(match.userId);
            location.href = `/people?c=${encodeURIComponent(conversationId)}`;
          } catch { cmStatus = CM.messageFailed ?? ""; message.disabled = false; renderCodingMatch(); }
        });
        row.append(open, message);
        cmPanel.append(row);
      }
      if (matches.length > (CM.pageSize ?? 10)) {
        cmPanel.append(line(cmFill(CM.showing, { shown: cmShown, total: matches.length })));
      }
      if (cmShown < matches.length) {
        const more = document.createElement("button");
        more.type = "button"; more.className = "people-profile-close";
        more.textContent = CM.loadMore ?? "";
        more.addEventListener("click", () => { cmShown += CM.pageSize ?? 10; renderCodingMatch(); });
        cmPanel.append(more);
      }
    };
    const saveCodingMatch = async (optIn, topics) => {
      cmBusy = true; renderCodingMatch();
      const { data, error } = await supabase.rpc(RPCS.setCodingMatch,
        { p_topics: topics, p_opt_in: optIn });
      cmBusy = false;
      if (error || !data || data.ok === false) {
        cmStatus = data?.enabled === false ? (CM.featureOff ?? "")
          : cmFill(CM.saveFailed, { max: CM.maxTopics ?? 8, chars: CM.topicMaxLength ?? 40 });
        if (data?.enabled === false && cmState) cmState = { ...cmState, enabled: false };
        renderCodingMatch(); return;
      }
      cmState = data; cmDraftOptIn = data.optIn === true;
      cmDraftTopics = null; cmShown = 0;
      cmStatus = data.optIn ? (CM.on ?? "") : (CM.off ?? "");
      renderCodingMatch();
    };
    if (cmPanel && RPCS.myCodingMatch) {
      supabase.rpc(RPCS.myCodingMatch).then(({ data, error }) => {
        if (error || !data) return;
        cmState = data; cmDraftOptIn = data.optIn === true;
        renderCodingMatch();
      }).catch(() => {});
    }
    // Club match (PEOPLE.clubMatch): opt in to match on clubs
    // marked I'm interested; mutual only -- both opted in, at
    // least one shared club, blocked excluded server-side,
    // ranked by shared clubs. Only @username + shared clubs.
    const KM = PEOPLE.clubMatch ?? {};
    const KMC = KM.copy ?? {};
    const kmPanel = document.querySelector("#peopleClubMatch");
    const kmName = new Map(CLUBS.items.map((club) => [
      String(club[1]).toLowerCase().replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, ""), club[1]]));
    const kmNames = (slugs) => (slugs ?? [])
      .map((slug) => kmName.get(slug)).filter(Boolean);
    let kmState = null, kmStatus = "", kmBusy = false, kmShown = 0;
    // Pure copy text (unit-tested by extraction): heading plus
    // one match line each, clipboard only.
    function clubMatchCopyText(heading, lines) {
      return [heading, ...lines].filter(Boolean).join("\n");
    }
    const kmFill = (tpl, vals) => Object.entries(vals).reduce(
      (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
    const saveClubMatch = async (optIn) => {
      kmBusy = true; renderClubMatch();
      const { data, error } = await supabase.rpc(RPCS.setClubMatch,
        { p_opt_in: optIn });
      kmBusy = false;
      if (error || !data || data.ok === false) {
        kmStatus = data?.enabled === false ? (KM.featureOff ?? "")
          : data?.needClubs ? (KM.needClubs ?? "") : (KM.saveFailed ?? "");
        if (data?.enabled === false && kmState) kmState = { ...kmState, enabled: false };
        renderClubMatch(); return;
      }
      kmState = data; kmShown = 0;
      kmStatus = data.optIn ? (KM.on ?? "") : (KM.off ?? "");
      renderClubMatch();
    };
    const renderClubMatch = () => {
      if (!kmPanel || !kmState) return;
      if (kmState.enabled === false && !kmState.optIn) {
        kmPanel.hidden = true; return;
      }
      kmPanel.hidden = false;
      kmPanel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p"); el.className = cls; el.textContent = text; return el;
      };
      kmPanel.append(line(KM.title ?? "", "people-profile-title"), line(KM.intro ?? ""));
      if (kmState.enabled === false) {
        kmPanel.append(line(KM.featureOff ?? ""));
        if (kmStatus) kmPanel.append(line(kmStatus));
        const offBtn = document.createElement("button");
        offBtn.type = "button"; offBtn.className = "people-profile-close";
        offBtn.textContent = KM.turnOffLabel ?? ""; offBtn.disabled = kmBusy;
        offBtn.addEventListener("click", () => void saveClubMatch(false));
        kmPanel.append(offBtn);
        return;
      }
      const own = kmNames(kmState.clubs);
      kmPanel.append(line(own.length
        ? kmFill(KM.ownLine, { clubs: own.join(KM.clubsJoiner ?? ", ") })
        : (KM.needClubs ?? "")));
      const toggle = document.createElement("button");
      toggle.type = "button"; toggle.className = "people-profile-close";
      toggle.setAttribute("aria-pressed", String(kmState.optIn === true));
      toggle.textContent = kmBusy ? (KM.savingLabel ?? "")
        : `${KM.optInLabel ?? ""}: ${kmState.optIn ? "on" : "off"}`;
      toggle.disabled = kmBusy;
      toggle.addEventListener("click", () => {
        if (!kmState.optIn && !own.length) {
          kmStatus = KM.needClubs ?? ""; renderClubMatch(); return;
        }
        void saveClubMatch(!kmState.optIn);
      });
      kmPanel.append(toggle);
      if (kmStatus) kmPanel.append(line(kmStatus));
      if (!kmState.optIn) { kmPanel.append(line(KM.off ?? "")); return; }
      kmPanel.append(line(KM.on ?? ""), line(KM.matchesTitle ?? "", "people-profile-title"));
      const matches = Array.isArray(kmState.matches) ? kmState.matches : [];
      if (!matches.length) { kmPanel.append(line(KM.empty ?? "")); return; }
      if (kmState.copyEnabled !== false) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button"; copyBtn.className = "people-profile-close";
        copyBtn.textContent = KMC.label ?? "";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(clubMatchCopyText(
              KMC.heading ?? "",
              matches.map((match) => kmFill(KM.matchLine, {
                username: match.username ?? "",
                clubs: kmNames(match.sharedClubs)
                  .join(KM.clubsJoiner ?? ", "),
              }))));
            copyBtn.textContent = KMC.copiedLabel ?? "";
            void supabase.rpc(RPCS.recordPeopleClubMatchCopy,
              { p_matches: matches.length }).then(() => {}, () => {});
          } catch { copyBtn.textContent = KMC.failedLabel ?? ""; }
          setTimeout(() => {
            if (copyBtn.isConnected) {
              copyBtn.textContent = KMC.label ?? "";
            }
          }, KMC.feedbackMs ?? 2500);
        });
        kmPanel.append(copyBtn);
      }
      kmShown = Math.min(matches.length, Math.max(kmShown, KM.pageSize ?? 10));
      for (const match of matches.slice(0, kmShown)) {
        const row = line("");
        const open = document.createElement("button");
        open.type = "button"; open.className = "people-profile-close";
        open.textContent = kmFill(KM.matchLine, {
          username: match.username ?? "",
          clubs: kmNames(match.sharedClubs).join(KM.clubsJoiner ?? ", "),
        });
        open.addEventListener("click", () => void openProfile(match.username));
        const message = document.createElement("button");
        message.type = "button"; message.className = "people-profile-close";
        message.textContent = KM.messageLabel ?? "";
        message.addEventListener("click", async () => {
          message.disabled = true;
          try {
            const conversationId = await ensureConversation(match.userId);
            location.href = `/people?c=${encodeURIComponent(conversationId)}`;
          } catch { kmStatus = KM.messageFailed ?? ""; message.disabled = false; renderClubMatch(); }
        });
        row.append(open, message);
        kmPanel.append(row);
      }
      if (matches.length > (KM.pageSize ?? 10)) {
        kmPanel.append(line(kmFill(KM.showing, { shown: kmShown, total: matches.length })));
      }
      if (kmShown < matches.length) {
        const more = document.createElement("button");
        more.type = "button"; more.className = "people-profile-close";
        more.textContent = KM.loadMore ?? "";
        more.addEventListener("click", () => { kmShown += KM.pageSize ?? 10; renderClubMatch(); });
        kmPanel.append(more);
      }
    };
    if (kmPanel && RPCS.myClubMatch) {
      supabase.rpc(RPCS.myClubMatch).then(({ data, error }) => {
        if (error || !data) return;
        kmState = data; renderClubMatch();
      }).catch(() => {});
    }
    const panel = document.querySelector("#peopleProfilePanel");
    const clubNameBySlug = new Map(CLUBS.items.map((club) => [
      String(club[1]).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
      club[1],
    ]));
    let profileSeq = 0;
    let stopPortfolio = null;
    const openProfile = async (username) => {
      stopPortfolio?.(); stopPortfolio = null;
      if (!panel) return;
      const seq = ++profileSeq;
      panel.hidden = false;
      panel.replaceChildren();
      const loading = document.createElement("p");
      loading.className = "people-profile-line";
      loading.textContent = PP.loading;
      panel.append(loading);
      const { data, error } = await supabase.rpc(RPCS.peopleProfilePage, { p_username: username });
      if (seq !== profileSeq) return;
      panel.replaceChildren();
      const line = (text, cls = "people-profile-line") => {
        const el = document.createElement("p"); el.className = cls; el.textContent = text; return el;
      };
      const close = document.createElement("button");
      close.type = "button"; close.className = "people-profile-close"; close.textContent = PP.closeLabel;
      close.addEventListener("click", () => { stopPortfolio?.(); stopPortfolio = null; panel.hidden = true; panel.replaceChildren(); });
      if (error) { panel.append(line(PP.failed), close); return; }
      if (data?.enabled === false) { panel.append(line(PP.off), close); return; }
      if (!data?.found) { panel.append(line(PP.notFound.replace("{username}", username)), close); return; }
      if (!data.isOwn && data.username) {
        void supabase.rpc(RPCS.recordPeopleRecentlyViewed,
          { p_username: data.username })
          .then(() => refreshRecentlyViewed(), () => {});
      }
      const head = document.createElement("div"); head.className = "people-profile-head";
      const avatar = document.createElement("div"); avatar.className = "person-avatar";
      if (data.avatarUrl && isSafeAvatarUrl(data.avatarUrl)) {
        const img = document.createElement("img"); img.src = data.avatarUrl; img.alt = ""; avatar.append(img);
      } else avatar.textContent = (data.displayName || data.username).slice(0, 2).toUpperCase();
      const copy = document.createElement("div"); copy.className = "person-copy";
      const name = document.createElement("h2"); name.textContent = data.displayName || `@${data.username}`;
      const handle = document.createElement("p"); handle.textContent = `@${data.username}`;
      copy.append(name, handle);
      const statusLine = profileStatusLabel({ status_emoji: data.statusEmoji, status_text: data.statusText });
      if (statusLine) copy.append(line(statusLine, "person-status"));
      if (copyUsernameEnabled && data.username) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button"; copyBtn.className = "people-profile-close";
        copyBtn.textContent = CU.label ?? "";
        let copyTimer = null;
        copyBtn.addEventListener("click", async () => {
          clearTimeout(copyTimer);
          try {
            await navigator.clipboard.writeText(`@${data.username}`);
            copyBtn.textContent = CU.copiedLabel ?? "";
            void supabase.rpc(RPCS.recordPeopleCopyUsername)
              .then(() => {}, () => {});
          } catch { copyBtn.textContent = CU.failedLabel ?? ""; }
          copyTimer = setTimeout(() => {
            copyBtn.textContent = CU.label ?? "";
          }, CU.feedbackMs ?? 2500);
        });
        copy.append(copyBtn);
      }
      head.append(avatar, copy, close);
      panel.append(head);
      const clubs = (data.clubs || []).map((slug) => clubNameBySlug.get(slug)).filter(Boolean);
      if (clubs.length) {
        panel.append(line(PP.clubsTitle, "people-profile-title"), line(clubs.join(" · ")));
      }
      const coding = data.coding || {};
      const codingWrap = document.createElement("div");
      if (coding.codeforces || coding.leetcode) {
        codingWrap.append(line(PP.codingTitle, "people-profile-title"));
        for (const [label, handleValue, base, suffix] of [
          [PP.codeforcesLabel, coding.codeforces, EXTERNAL_URLS.codeforcesProfile, ""],
          [PP.leetcodeLabel, coding.leetcode, EXTERNAL_URLS.leetcodeProfile, "/"],
        ]) {
          if (!handleValue) continue;
          const row = line(`${label}: `);
          const link = document.createElement("a");
          link.href = `${base}${encodeURIComponent(handleValue)}${suffix}`;
          link.target = "_blank"; link.rel = "noopener noreferrer";
          link.textContent = handleValue;
          row.append(link);
          codingWrap.append(row);
        }
      }
      panel.append(codingWrap);
      // Portfolio (PEOPLE.portfolio): opt-in section on
      // this same profile; owner edits here, signed-in
      // visitors see it only when visible (server also
      // excludes blocked pairs). It shows Coding handles
      // in its fixed order, so the standalone block hides
      // while a portfolio shows.
      const portfolioBox = document.createElement("div");
      panel.append(portfolioBox);
      stopPortfolio = mountPortfolio(portfolioBox, {
        username: data.username, isOwn: Boolean(data.isOwn),
        coding,
        onVisible: (visible) => {
          codingWrap.hidden = visible
            && Boolean(coding.codeforces || coding.leetcode);
        },
      });
      if (Array.isArray(data.gamesBests) || Array.isArray(data.jamRecent)) {
        const bests = (data.gamesBests || []).filter((b) => GAMES.meta[b.game]);
        if (bests.length) {
          panel.append(line(PP.gamesTitle, "people-profile-title"));
          for (const best of bests) {
            panel.append(line(PP.gamesLine
              .replace("{game}", GAMES.meta[best.game].name)
              .replace("{best}", String(best.best))
              .replace("{unit}", GAMES.meta[best.game].unit || "")));
          }
        }
        const jam = data.jamRecent || [];
        if (jam.length) {
          panel.append(line(PP.jamTitle, "people-profile-title"));
          const list = document.createElement("div");
          let shown = 0;
          const pageSize = 10;
          const more = document.createElement("button");
          more.type = "button"; more.className = "people-profile-close"; more.textContent = PP.loadMore;
          const renderJam = () => {
            shown = Math.min(jam.length, shown + pageSize);
            list.replaceChildren(...jam.slice(0, shown).map((item) => line(
              item.subtitle
                ? PP.jamSubtitleLine.replace("{title}", item.title).replace("{subtitle}", item.subtitle)
                : PP.jamLine.replace("{title}", item.title))));
            more.hidden = shown >= jam.length;
            if (jam.length > pageSize) {
              list.append(line(PP.showing.replace("{shown}", String(shown)).replace("{total}", String(jam.length))));
            }
          };
          more.addEventListener("click", renderJam);
          renderJam();
          panel.append(list, more);
        }
      } else if (!data.isOwn) {
        panel.append(line(PP.bestsPrivate));
      }
      // Mutual Jam (PEOPLE.mutualJam): songs both queued, plain
      // text, only on someone else's profile. Server returns
      // only the overlap and nothing when blocked either way.
      if (!data.isOwn) {
        const MJ = PEOPLE.mutualJam;
        const section = document.createElement("div");
        panel.append(section);
        void supabase.rpc(RPCS.peopleMutualJam,
          { p_username: data.username }).then(({ data: mutual, error: mutualError }) => {
          if (seq !== profileSeq || mutualError || !mutual
              || mutual.enabled === false || mutual.blocked
              || !Array.isArray(mutual.songs)) return;
          const songs = mutual.songs;
          section.append(line(MJ.title, "people-profile-title"));
          if (!songs.length) { section.append(line(MJ.empty)); return; }
          const list = document.createElement("div");
          let shown = 0;
          const more = document.createElement("button");
          more.type = "button"; more.className = "people-profile-close";
          more.textContent = MJ.loadMore;
          const render = () => {
            shown = Math.min(songs.length, shown + MJ.pageSize);
            list.replaceChildren(...songs.slice(0, shown).map((item) => line(
              item.subtitle
                ? MJ.subtitleLine.replace("{title}", item.title)
                    .replace("{subtitle}", item.subtitle)
                : MJ.line.replace("{title}", item.title))));
            more.hidden = shown >= songs.length;
            if (songs.length > MJ.pageSize) {
              list.append(line(MJ.showing.replace("{shown}", String(shown))
                .replace("{total}", String(songs.length))));
            }
          };
          more.addEventListener("click", render);
          render();
          section.append(list, more);
          // Queue-all overlap (PEOPLE.mutualJam.queueAll): plain
          // text, queues the whole overlap into the Jam room
          // saved for this tab; server re-checks everything.
          const QA = MJ.queueAll;
          if (QA && mutual.queueAllEnabled !== false) {
            let roomCode = null;
            try {
              roomCode = sessionStorage.getItem(STORAGE_KEYS.jamRoom);
            } catch {}
            const feedback = line("", "people-profile-line");
            feedback.hidden = true;
            if (!roomCode) {
              feedback.textContent = QA.noRoomLine;
              feedback.hidden = false;
              section.append(feedback);
            } else {
              const queueAll = document.createElement("button");
              queueAll.type = "button";
              queueAll.className = "people-profile-close";
              queueAll.textContent = QA.buttonLabel;
              queueAll.addEventListener("click", async () => {
                queueAll.disabled = true;
                queueAll.textContent = QA.queueingLabel;
                const { data: queued, error: queueError } =
                  await supabase.rpc(RPCS.queueMutualJamOverlap, {
                    p_username: data.username,
                    p_room_code: roomCode,
                  });
                queueAll.disabled = false;
                queueAll.textContent = QA.buttonLabel;
                feedback.hidden = false;
                if (queueError || !queued || queued.enabled === false) {
                  feedback.textContent = QA.failedLine;
                  return;
                }
                const count = Number(queued.queued) || 0;
                const skipped = Number(queued.skipped) || 0;
                feedback.textContent = !count ? QA.noneLine
                  : (skipped ? QA.queuedSkippedLine : QA.queuedLine)
                    .replace("{count}", String(count))
                    .replace("{plural}", count === 1 ? "" : "s")
                    .replace("{skipped}", String(skipped));
              });
              section.append(queueAll, feedback);
            }
          }
        }, () => {});
      }
      panel.scrollIntoView({ block: "nearest" });
    };

    // Online-only filter (PEOPLE.onlineFilter): plain-text toggle;
    // when on, a found profile only shows if online now. Count-only
    // recording on turning it on, never who was searched.
    const OF = PEOPLE.onlineFilter;
    const onlineToggle = document.querySelector("#peopleOnlineOnly");
    let onlineOnly = false;
    if (onlineToggle) {
      onlineToggle.textContent = OF.offLabel;
      supabase.from(TABLES.siteSettings).select("value")
        .eq("key", SITE_SETTING_KEYS.peopleOnlineFilterEnabled).maybeSingle()
        .then(({ data }) => { onlineToggle.hidden = data?.value === "false"; })
        .catch(() => { onlineToggle.hidden = false; });
      onlineToggle.addEventListener("click", () => {
        onlineOnly = !onlineOnly;
        onlineToggle.setAttribute("aria-pressed", String(onlineOnly));
        onlineToggle.textContent = onlineOnly ? OF.onLabel : OF.offLabel;
        if (onlineOnly) void supabase.rpc(RPCS.recordPeopleOnlineFilter).then(() => {}, () => {});
      });
    }

    // Block list (PEOPLE.block): plain-text Block/Unblock on a
    // found profile plus your own blocked list. Enforcement is
    // server-side; the other person is never told.
    const BL = PEOPLE.block;
    const blockedPanel = document.querySelector("#peopleBlocked");
    let blockedUsers = [];
    let blockEnabled = true;
    const isBlocked = (username) =>
      blockedUsers.some((u) => u.username === username);
    const renderBlocked = () => {
      if (!blockedPanel) return;
      blockedPanel.hidden = !blockEnabled;
      if (!blockEnabled) return;
      blockedPanel.replaceChildren();
      const title = document.createElement("p");
      title.className = "people-profile-title"; title.textContent = BL.title;
      const intro = document.createElement("p");
      intro.className = "people-profile-line"; intro.textContent = BL.intro;
      blockedPanel.append(title, intro);
      if (!blockedUsers.length) {
        const empty = document.createElement("p");
        empty.className = "people-profile-line"; empty.textContent = BL.empty;
        blockedPanel.append(empty);
        return;
      }
      for (const user of blockedUsers) {
        const row = document.createElement("p");
        row.className = "people-profile-line";
        row.textContent = `@${user.username} `;
        const unblock = document.createElement("button");
        unblock.type = "button"; unblock.className = "people-profile-close";
        unblock.textContent = BL.unblockLabel;
        unblock.addEventListener("click", () => void setBlocked(user.username, false));
        row.append(unblock);
        blockedPanel.append(row);
      }
    };
    const refreshBlocked = async () => {
      const { data, error } = await supabase.rpc(RPCS.myBlockedUsers);
      if (error || !data) { blockEnabled = false; renderBlocked(); return; }
      blockEnabled = data.enabled !== false;
      blockedUsers = Array.isArray(data.users) ? data.users : [];
      renderBlocked();
    };
    async function setBlocked(username, block) {
      if (block && !confirm(BL.confirm.replace("{username}", username))) return false;
      const { data, error } = await supabase.rpc(
        block ? RPCS.blockUser : RPCS.unblockUser, { p_username: username });
      if (error || data?.enabled === false) {
        status.textContent = BL.failed;
        return false;
      }
      status.textContent = block
        ? (data?.already ? BL.alreadyBlocked : BL.blocked)
            .replace("{username}", username)
        : BL.unblocked.replace("{username}", username);
      await refreshBlocked();
      return true;
    }
    void refreshBlocked();

    // Recently active friends (PEOPLE.recent): plain-text list
    // of people you message who are online now or were here in
    // the central window; server excludes blocked either way.
    // Tapping a line opens that chat. Off / error shows nothing.
    const RC = PEOPLE.recent;
    const recentPanel = document.querySelector("#peopleRecent");
    if (recentPanel && RC) {
      void supabase.rpc(RPCS.myRecentlyActiveFriends,
        { p_window_hours: RC.windowHours }).then(({ data, error }) => {
        if (error || !data || data.enabled === false
            || !Array.isArray(data.friends)) return;
        const friends = data.friends;
        recentPanel.hidden = false;
        recentPanel.replaceChildren();
        const title = document.createElement("p");
        title.className = "people-profile-title";
        title.textContent = RC.title;
        const intro = document.createElement("p");
        intro.className = "people-profile-line";
        intro.textContent = RC.intro;
        recentPanel.append(title, intro);
        // Search your own list (PEOPLE.recent.search): plain text,
        // on this device; only a count of searches is recorded.
        const RS = RC.search;
        let recentQuery = "";
        if (RS && data.searchEnabled !== false && friends.length) {
          const searchBox = document.createElement("input");
          searchBox.type = "search";
          searchBox.className = "people-recent-search";
          searchBox.placeholder = RS.placeholder;
          searchBox.setAttribute("aria-label", RS.label);
          searchBox.autocomplete = "off";
          let recordTimer = null;
          searchBox.addEventListener("input", () => {
            recentQuery = searchBox.value.trim().replace(/^@+/, "").toLowerCase();
            shown = 0;
            renderRecent();
            clearTimeout(recordTimer);
            if (recentQuery) {
              recordTimer = setTimeout(() => {
                void supabase.rpc(RPCS.recordPeopleRecentSearch)
                  .then(() => {}, () => {});
              }, RS.debounceMs);
            }
          });
          recentPanel.append(searchBox);
        }
        if (!friends.length) {
          const empty = document.createElement("p");
          empty.className = "people-profile-line";
          empty.textContent = RC.empty;
          recentPanel.append(empty);
          return;
        }
        const whenOf = (friend) => {
          const mins = Math.max(1, Math.round(
            (Date.now() - new Date(friend.lastSeenAt).getTime()) / 60000));
          if (mins < 60) return RC.minutesAgo.replace("{count}", String(mins));
          const hours = Math.round(mins / 60);
          return hours === 1 ? RC.hourAgo
            : RC.hoursAgo.replace("{count}", String(hours));
        };
        const list = document.createElement("div");
        let shown = 0;
        const more = document.createElement("button");
        more.type = "button";
        more.className = "people-profile-close";
        more.textContent = RC.loadMore;
        const renderRecent = () => {
          const visible = recentQuery
            ? friends.filter((friend) =>
                friend.username.toLowerCase().includes(recentQuery))
            : friends;
          shown = Math.min(visible.length, shown + RC.pageSize);
          if (!visible.length) {
            const none = document.createElement("p");
            none.className = "people-profile-line";
            none.textContent = RS?.empty || RC.empty;
            list.replaceChildren(none);
            more.hidden = true;
            return;
          }
          list.replaceChildren(...visible.slice(0, shown).map((friend) => {
            const row = document.createElement("p");
            row.className = "people-profile-line";
            const open = document.createElement("button");
            open.type = "button";
            open.className = "people-profile-close";
            open.textContent = (friend.online ? RC.onlineLine : RC.recentLine)
              .replace("{username}", friend.username)
              .replace("{when}", whenOf(friend));
            open.addEventListener("click", () => {
              location.href = `/people?c=${encodeURIComponent(friend.conversationId)}`;
            });
            row.append(open);
            return row;
          }));
          more.hidden = shown >= visible.length;
          if (!recentQuery && friends.length > RC.pageSize) {
            const note = document.createElement("p");
            note.className = "people-profile-line";
            note.textContent = RC.showing
              .replace("{shown}", String(shown))
              .replace("{total}", String(friends.length));
            list.append(note);
          }
        };
        more.addEventListener("click", renderRecent);
        renderRecent();
        recentPanel.append(list, more);
      }, () => {});
    }

    let searchSeq = 0;
    status.textContent = "Search by exact username.";
    const deepUser = new URLSearchParams(location.search).get(PEOPLE.profilePages.queryParam);
    if (deepUser && /^[a-z0-9][a-z0-9._-]{1,22}[a-z0-9]$/i.test(deepUser.replace(/^@+/, ""))) {
      void openProfile(deepUser.replace(/^@+/, "").toLowerCase());
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const seq = ++searchSeq;
      const rawQuery = input.value.trim();
      const username = rawQuery.replace(/^@+/, "").toLowerCase();
      result.hidden = true;
      status.textContent = "Searching…";
      // Portfolio search (PEOPLE.portfolio): anything that
      // is not an exact @username, or a username with no
      // profile, falls back to matching visible portfolio
      // skills/projects.
      const portfolioFallback = async () => {
        const found = await searchPortfolios(rawQuery);
        if (seq !== searchSeq) return;
        if (!found) {
          status.textContent = PEOPLE.portfolio.searchFailed;
          return;
        }
        result.replaceChildren();
        const box = document.createElement("div");
        result.append(box);
        renderPortfolioSearch(box, found, rawQuery,
          openProfile);
        result.hidden = false;
        status.textContent = found.results?.length
          ? PEOPLE.portfolio.searchTitle
          : PEOPLE.portfolio.searchEmpty;
      };
      if (!/^[a-z0-9][a-z0-9._-]{1,22}[a-z0-9]$/.test(username)) {
        if (rawQuery.length < 2) {
          status.textContent = "Enter a valid username with 3–24 characters.";
          return;
        }
        await portfolioFallback();
        return;
      }
      const { data, error } = await supabase.rpc(RPCS.lookupProfileByUsername, { p_username: username });
      if (seq !== searchSeq) return;
      if (error) { status.textContent = `Search failed: ${error.message}`; return; }
      const person = data?.[0];
      if (!person) { await portfolioFallback(); return; }
      let onlineNow = null;
      if (onlineOnly && person.id !== session.user.id) {
        const presence = await fetchPresence(supabase, [person.id]);
        if (seq !== searchSeq) return;
        // Fail open only if presence could not be read at all.
        onlineNow = presence ? isPresenceOnline(presence.get(person.id)) : null;
        if (onlineNow === false) {
          status.textContent = OF.notOnline.replace("{username}", person.username);
          return;
        }
      }
      const [setting, statuses] = await Promise.all([
        supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessagesEnabled).maybeSingle(),
        fetchProfileStatuses(supabase, [person.id]),
      ]);
      if (seq !== searchSeq) return;
      result.replaceChildren();
      const avatar = document.createElement("div"); avatar.className = "person-avatar";
      if (person.avatar_url && isSafeAvatarUrl(person.avatar_url)) { const img = document.createElement("img"); img.src = person.avatar_url; img.alt = ""; avatar.append(img); }
      else avatar.textContent = (person.display_name || person.username).slice(0, 2).toUpperCase();
      const copy = document.createElement("div"); copy.className = "person-copy";
      const name = document.createElement("h2"); name.textContent = person.display_name || `@${person.username}`;
      const handle = document.createElement("p");
      const handleButton = document.createElement("button");
      handleButton.type = "button"; handleButton.className = "people-profile-handle";
      handleButton.textContent = `@${person.username}`;
      handleButton.setAttribute("aria-label", `${PEOPLE.profilePages.viewLabel}: @${person.username}`);
      handleButton.addEventListener("click", () => void openProfile(person.username));
      handle.append(handleButton); copy.append(name, handle);
      const statusLine = profileStatusLabel(statuses.get(person.id));
      if (statusLine) {
        const statusText = document.createElement("p");
        statusText.className = "person-status";
        statusText.textContent = statusLine;
        copy.append(statusText);
      }
      const button = document.createElement("button"); button.type = "button"; button.textContent = "Message";
      const blockedHere = blockEnabled && person.id !== session.user.id
        && isBlocked(person.username);
      button.disabled = Boolean(setting.error) || setting.data?.value === "false" || person.id === session.user.id || blockedHere;
      if (blockedHere) button.title = BL.blockedLabel;
      if (person.id === session.user.id) button.textContent = "Your profile";
      if (setting.data?.value === "false") button.title = "Messaging is currently disabled.";
      button.addEventListener("click", async () => {
        if (!hasUsername) return;
        button.disabled = true;
        try {
          const conversationId = await ensureConversation(person.id);
          location.href = `/people?c=${encodeURIComponent(conversationId)}`;
        } catch (createError) {
          status.textContent = `Could not open conversation: ${createError?.message || "Please try again."}`;
          button.disabled = false;
        }
      });
      result.append(avatar, copy, button);
      if (blockEnabled && person.id !== session.user.id) {
        const blockButton = document.createElement("button");
        blockButton.type = "button";
        blockButton.className = "people-profile-close people-block-btn";
        blockButton.textContent = blockedHere ? BL.unblockLabel : BL.blockLabel;
        blockButton.addEventListener("click", async () => {
          blockButton.disabled = true;
          if (await setBlocked(person.username, !blockedHere)) {
            const nowBlocked = isBlocked(person.username);
            blockButton.textContent = nowBlocked ? BL.unblockLabel : BL.blockLabel;
            button.disabled = nowBlocked
              || Boolean(setting.error) || setting.data?.value === "false";
          }
          blockButton.disabled = false;
        });
        const blockRow = document.createElement("p");
        blockRow.append(blockButton);
        copy.append(blockRow);
      }
      result.hidden = false;
      status.textContent = onlineNow ? OF.onlineFound : "Profile found.";
    });
  }
}
