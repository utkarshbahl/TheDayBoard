// Coding contest team formation (v586 BIG): create a
// team for an upcoming contest, invite members by
// @username with a role, invitees accept/decline, owner
// edits/closes/removes members and sets roles, members
// leave, accepted members share plain team board notes.
// Details member/invitee-only (RLS + RPCs), blocked
// excluded, @username labels, plain text via textContent,
// no public aggregate counts, ratings or reminders.
// Copy/limits central in CODING.contestTeams. Signed-out
// hides the panel (no sign-in prompt).
import { RPCS, TABLES, CHANNELS, CODING } from "./config.js";
import { supabase } from "./supabase.js";

const CT = CODING.contestTeams ?? {};
const panel = document.querySelector("#codingContestTeams");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value ?? "")),
    text ?? "");
  // Pure helpers (unit-tested by extraction): list
  // membership, search, capacity, link and time checks.
  function contestTeamInList(team, list) {
    if (!team) return false;
    if (list === "invites") {
      return team.myStatus === "invited" && team.status === "open";
    }
    if (list === "mine") {
      return Boolean(team.mine) && team.status === "open";
    }
    if (list === "teams") {
      return !team.mine && team.myStatus === "accepted"
        && team.status === "open";
    }
    if (list === "closed") return team.status === "closed";
    return false;
  }
  function contestTeamMatchesSearch(team, query) {
    const key = String(query ?? "").trim().toLowerCase()
      .replace(/^@+/, "");
    if (!key) return true;
    const members = (team?.members ?? [])
      .map((member) => member.username);
    return [team?.platform, team?.platformLabel, team?.contest,
      team?.ownerUsername, ...members]
      .some((value) => String(value ?? "").toLowerCase()
        .replace(/^@+/, "").includes(key));
  }
  // Platform filter (v587 SMALL): central platforms
  // present in own/invited teams, in central order.
  function contestTeamPlatformsPresent(teams, platforms) {
    const present = new Set((teams ?? [])
      .map((team) => team?.platform));
    return (platforms ?? [])
      .filter(([value]) => present.has(value));
  }
  function contestTeamMatchesPlatform(team, platform) {
    return !platform || team?.platform === platform;
  }
  function contestTeamSize(team) {
    return (team?.members ?? []).filter((member) =>
      ["invited", "accepted"].includes(member.status)).length;
  }
  function contestTeamHasRoom(team, maxMembers) {
    return contestTeamSize(team) < (Number(maxMembers) || 6);
  }
  function isSafeContestLink(value) {
    return /^https?:\/\/[^\s]+$/i.test(String(value ?? "").trim());
  }
  function contestTimeValid(value, nowMs, maxDaysAhead) {
    const time = new Date(value ?? "").getTime();
    if (!Number.isFinite(time)) return false;
    const max = nowMs + (Number(maxDaysAhead) || 180) * 86400000;
    return time > nowMs && time <= max;
  }
  const platformLabel = (team) => team.platformLabel
    ?? (CT.platforms ?? []).find(([v]) => v === team.platform)?.[1]
    ?? team.platform ?? "";
  const roleLabel = (role) => (CT.roles ?? [])
    .find(([v]) => v === role)?.[1] ?? role ?? "";
  const when = (value) => {
    const date = new Date(value ?? "");
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined,
        { dateStyle: "medium", timeStyle: "short" }) : "";
  };
  const toLocalInput = (value) => {
    const date = new Date(value ?? "");
    if (!Number.isFinite(date.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-`
      + `${pad(date.getDate())}T${pad(date.getHours())}:`
      + `${pad(date.getMinutes())}`;
  };

  panel.innerHTML = `
    <p class="coding-problem-title" data-ct-title></p>
    <p class="coding-problem-intro" data-ct-hint></p>
    <p class="coding-problem-intro" data-ct-links></p>
    <p class="coding-problem-title" data-ct-create-title></p>
    <form class="coding-problem-form" data-ct-create>
      <label><span data-ct-platform-label></span><select data-ct-platform></select></label>
      <label><span data-ct-contest-label></span><input data-ct-contest required autocomplete="off"></label>
      <label><span data-ct-link-label></span><input data-ct-link inputmode="url" autocomplete="off"></label>
      <label><span data-ct-starts-label></span><input data-ct-starts type="datetime-local" required></label>
      <button type="submit" data-ct-create-btn></button>
    </form>
    <p class="coding-problem-status" data-ct-message role="status"></p>
    <div class="coding-review-tabs" data-ct-tabs role="tablist"></div>
    <form class="coding-problem-form coding-problem-search"
      data-ct-platform-filter-row>
      <label><span data-ct-platform-filter-label></span>
        <select data-ct-platform-filter></select></label>
    </form>
    <form class="coding-problem-form coding-problem-search" data-ct-search-form>
      <label><span data-ct-search-label></span><input data-ct-search autocomplete="off"></label>
    </form>
    <div data-ct-list></div>`;
  const el = (name) => panel.querySelector(`[data-ct-${name}]`);
  el("title").textContent = CT.title ?? "";
  el("hint").textContent = CT.hint ?? "";
  const linksRow = el("links");
  for (const [href, label] of [
    [CT.practicePlanHref, CT.practicePlanLinkLabel],
    [CT.contestDiaryHref, CT.contestDiaryLinkLabel],
  ]) {
    if (!href || !label) continue;
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.textContent = label;
    linksRow.append(anchor, document.createTextNode("  "));
  }
  el("create-title").textContent = CT.createTitle ?? "";
  el("platform-label").textContent = CT.platformLabel ?? "";
  el("contest-label").textContent = CT.contestLabel ?? "";
  el("contest").placeholder = CT.contestPlaceholder ?? "";
  el("contest").maxLength = CT.contestMax ?? 120;
  el("link-label").textContent = CT.linkLabel ?? "";
  el("link").placeholder = CT.linkPlaceholder ?? "";
  el("link").maxLength = CT.linkMax ?? 500;
  el("starts-label").textContent = CT.startsLabel ?? "";
  el("create-btn").textContent = CT.createLabel ?? "";
  el("search-label").textContent = CT.searchLabel ?? "";
  const platformFilterRow = el("platform-filter-row");
  const platformFilterSelect = el("platform-filter");
  el("platform-filter-label").textContent =
    CT.platformFilter?.label ?? "";
  platformFilterSelect.setAttribute("aria-label",
    CT.platformFilter?.label ?? "");
  el("search").placeholder = CT.searchPlaceholder ?? "";
  el("search").maxLength = CT.searchMax ?? 120;
  const platformSelect = el("platform");
  for (const [value, label] of CT.platforms ?? []) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    platformSelect.append(option);
  }
  const message = el("message");
  const list = el("list");
  const tabs = el("tabs");
  message.textContent = CT.loading ?? "";

  let teams = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let counted = false;
  let activeList = "invites";
  let platformFilter = "";
  let platformFilterEnabled = true;
  let platformFilterCounted = false;
  let signature = "";
  const busy = new Set();

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, onClick, disabled = false) {
    const button = text("button", "", label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }
  async function act(key, rpc, args, doneText, failText) {
    if (busy.has(key)) return null;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      message.textContent = failText ?? CT.actionFailed ?? "";
      render();
      return null;
    }
    if (doneText) message.textContent = doneText;
    signature = "";
    await load();
    return data;
  }
  function roleSelect(value) {
    const select = document.createElement("select");
    for (const [role, label] of CT.roles ?? []) {
      const option = document.createElement("option");
      option.value = role;
      option.textContent = label;
      select.append(option);
    }
    select.value = value ?? (CT.roles ?? [])[1]?.[0] ?? "solver";
    select.setAttribute("aria-label", CT.roleLabel ?? "");
    return select;
  }

  function renderTeam(team, drafts) {
    const box = document.createElement("div");
    box.className = "coding-review-card";
    box.append(text("p", "coding-problem-title",
      fill(CT.teamLine, {
        contest: team.contest ?? "",
        platform: platformLabel(team),
      })));
    box.append(text("p", "coding-problem-intro",
      fill(CT.whenLine, {
        when: when(team.startsAt),
        status: CT.statusLabels?.[team.status] ?? team.status,
      })));
    box.append(text("p", "coding-problem-intro",
      fill(CT.ownerLine, { username: team.ownerUsername ?? "" })));
    if (team.link && isSafeContestLink(team.link)) {
      const row = text("p", "coding-problem-intro", "");
      const anchor = document.createElement("a");
      anchor.href = team.link;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = team.link;
      row.append(anchor);
      box.append(row);
    }
    box.append(text("p", "coding-problem-title",
      CT.membersTitle ?? ""));
    const memberList = document.createElement("ul");
    memberList.className = "coding-problem-list";
    for (const member of team.members ?? []) {
      const item = document.createElement("li");
      item.append(text("span", "", fill(CT.memberLine, {
        username: member.username ?? "",
        role: roleLabel(member.role),
        status: CT.memberStatusLabels?.[member.status]
          ?? member.status,
      })));
      if (team.mine && team.status === "open"
          && !member.isOwner
          && ["invited", "accepted"].includes(member.status)) {
        const actions = text("span", "coding-review-actions", "");
        if (enabled) {
          const select = roleSelect(member.role);
          actions.append(select, actionButton(CT.setRoleLabel,
            () => void act(`role:${team.id}:${member.username}`,
              RPCS.manageCodingContestTeam, {
                p_team_id: team.id, p_action: "set_role",
                p_username: member.username, p_role: select.value,
              }, CT.roleSaved, CT.actionFailed),
            busy.has(`role:${team.id}:${member.username}`)));
        }
        actions.append(actionButton(CT.removeLabel,
          () => void act(`remove:${team.id}:${member.username}`,
            RPCS.manageCodingContestTeam, {
              p_team_id: team.id, p_action: "remove",
              p_username: member.username,
            }, CT.removed, CT.actionFailed),
          busy.has(`remove:${team.id}:${member.username}`)));
        item.append(actions);
      }
      memberList.append(item);
    }
    box.append(memberList);

    const actions = text("p", "coding-review-actions", "");
    if (enabled && team.myStatus === "invited"
        && team.status === "open") {
      actions.append(actionButton(CT.acceptLabel,
        () => void act(`accept:${team.id}`,
          RPCS.respondCodingContestTeam,
          { p_team_id: team.id, p_action: "accept" },
          CT.accepted, CT.actionFailed),
        busy.has(`accept:${team.id}`)));
    }
    if (team.myStatus === "invited" && team.status === "open") {
      actions.append(actionButton(CT.declineLabel,
        () => void act(`decline:${team.id}`,
          RPCS.respondCodingContestTeam,
          { p_team_id: team.id, p_action: "decline" },
          CT.declined, CT.actionFailed),
        busy.has(`decline:${team.id}`)));
    }
    if (!team.mine && team.myStatus === "accepted"
        && team.status === "open") {
      actions.append(actionButton(CT.leaveLabel,
        () => void act(`leave:${team.id}`,
          RPCS.respondCodingContestTeam,
          { p_team_id: team.id, p_action: "leave" },
          CT.left, CT.actionFailed),
        busy.has(`leave:${team.id}`)));
    }
    if (team.mine && team.status === "open") {
      actions.append(actionButton(CT.closeLabel,
        () => void act(`close:${team.id}`,
          RPCS.manageCodingContestTeam,
          { p_team_id: team.id, p_action: "close" },
          CT.closedDone, CT.actionFailed),
        busy.has(`close:${team.id}`)));
    }
    if (actions.childNodes.length) box.append(actions);

    if (enabled && team.mine && team.status === "open"
        && contestTeamHasRoom(team, CT.maxMembers)) {
      box.append(text("p", "coding-problem-title",
        CT.inviteTitle ?? ""));
      const form = document.createElement("form");
      form.className = "coding-problem-form";
      const userLabel = document.createElement("label");
      userLabel.append(text("span", "",
        CT.inviteUsernameLabel ?? ""));
      const userInput = document.createElement("input");
      userInput.required = true;
      userInput.autocomplete = "off";
      userInput.placeholder = CT.inviteUsernamePlaceholder ?? "";
      userInput.maxLength = (CT.usernameMax ?? 40) + 1;
      userInput.dataset.ctDraft = `invite:${team.id}`;
      if (drafts[`invite:${team.id}`]) {
        userInput.value = drafts[`invite:${team.id}`];
      }
      userLabel.append(userInput);
      const roleWrap = document.createElement("label");
      roleWrap.append(text("span", "", CT.roleLabel ?? ""));
      const select = roleSelect();
      roleWrap.append(select);
      const submit = text("button", "", CT.inviteLabel ?? "");
      submit.type = "submit";
      form.append(userLabel, roleWrap, submit);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const username = userInput.value.trim().replace(/^@+/, "");
        if (!username) {
          message.textContent = CT.inviteFailed ?? "";
          return;
        }
        submit.disabled = true;
        const result = await act(`invite:${team.id}`,
          RPCS.inviteCodingContestTeamMember, {
            p_team_id: team.id, p_username: username,
            p_role: select.value,
          }, CT.invited, CT.inviteFailed);
        submit.disabled = false;
        if (result) userInput.value = "";
      });
      box.append(form);
    }

    if (enabled && team.mine && team.status === "open") {
      box.append(text("p", "coding-problem-title",
        CT.editTitle ?? ""));
      const form = document.createElement("form");
      form.className = "coding-problem-form";
      const platformWrap = document.createElement("label");
      platformWrap.append(text("span", "", CT.platformLabel ?? ""));
      const platform = document.createElement("select");
      for (const [value, label] of CT.platforms ?? []) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        platform.append(option);
      }
      platform.value = team.platform ?? "";
      platformWrap.append(platform);
      const contestWrap = document.createElement("label");
      contestWrap.append(text("span", "", CT.contestLabel ?? ""));
      const contest = document.createElement("input");
      contest.required = true;
      contest.maxLength = CT.contestMax ?? 120;
      contest.value = drafts[`contest:${team.id}`] ?? team.contest ?? "";
      contest.dataset.ctDraft = `contest:${team.id}`;
      contestWrap.append(contest);
      const linkWrap = document.createElement("label");
      linkWrap.append(text("span", "", CT.linkLabel ?? ""));
      const link = document.createElement("input");
      link.inputMode = "url";
      link.maxLength = CT.linkMax ?? 500;
      link.value = drafts[`link:${team.id}`] ?? team.link ?? "";
      link.dataset.ctDraft = `link:${team.id}`;
      linkWrap.append(link);
      const startsWrap = document.createElement("label");
      startsWrap.append(text("span", "", CT.startsLabel ?? ""));
      const starts = document.createElement("input");
      starts.type = "datetime-local";
      starts.required = true;
      starts.value = drafts[`starts:${team.id}`]
        ?? toLocalInput(team.startsAt);
      starts.dataset.ctDraft = `starts:${team.id}`;
      startsWrap.append(starts);
      const submit = text("button", "", CT.editLabel ?? "");
      submit.type = "submit";
      form.append(platformWrap, contestWrap, linkWrap, startsWrap,
        submit);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const linkValue = link.value.trim();
        if (!contest.value.trim()
            || (linkValue && !isSafeContestLink(linkValue))
            || !contestTimeValid(starts.value, Date.now(),
              CT.maxDaysAhead)) {
          message.textContent = CT.editFailed ?? "";
          return;
        }
        submit.disabled = true;
        await act(`edit:${team.id}`, RPCS.manageCodingContestTeam, {
          p_team_id: team.id, p_action: "edit",
          p_platform: platform.value,
          p_contest: contest.value.trim(),
          p_link: linkValue,
          p_starts_at: new Date(starts.value).toISOString(),
        }, CT.edited, CT.editFailed);
        submit.disabled = false;
      });
      box.append(form);
    }

    if (team.myStatus === "accepted") {
      box.append(text("p", "coding-problem-title",
        CT.notesTitle ?? ""));
      const notes = team.notes ?? [];
      if (notes.length) {
        const noteList = document.createElement("ul");
        noteList.className = "coding-problem-list";
        for (const note of notes) {
          noteList.append(text("li", "", fill(CT.noteLine, {
            username: note.username ?? "", body: note.body ?? "",
          })));
        }
        box.append(noteList);
      } else {
        box.append(text("p", "coding-problem-empty",
          CT.notesEmpty ?? ""));
      }
      if (enabled && team.status === "open") {
        const form = document.createElement("form");
        form.className = "coding-problem-form";
        const wrap = document.createElement("label");
        wrap.append(text("span", "", CT.noteLabel ?? ""));
        const input = document.createElement("input");
        input.required = true;
        input.maxLength = CT.noteMax ?? 500;
        input.placeholder = CT.notePlaceholder ?? "";
        input.dataset.ctDraft = `note:${team.id}`;
        if (drafts[`note:${team.id}`]) {
          input.value = drafts[`note:${team.id}`];
        }
        wrap.append(input);
        const submit = text("button", "", CT.noteAddLabel ?? "");
        submit.type = "submit";
        form.append(wrap, submit);
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const body = input.value.trim();
          if (!body) return;
          submit.disabled = true;
          const result = await act(`note:${team.id}`,
            RPCS.addCodingContestTeamNote,
            { p_team_id: team.id, p_body: body },
            "", CT.noteFailed);
          submit.disabled = false;
          if (result) input.value = "";
        });
        box.append(form);
      }
    }
    return box;
  }

  function render() {
    const drafts = {};
    list.querySelectorAll("[data-ct-draft]").forEach((input) => {
      if (input.value) drafts[input.dataset.ctDraft] = input.value;
    });
    el("create").hidden = !enabled;
    el("create-title").hidden = !enabled;
    tabs.replaceChildren();
    for (const [id, label] of CT.lists ?? []) {
      const tab = text("button",
        id === activeList ? "is-active" : "", label);
      tab.type = "button";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected",
        id === activeList ? "true" : "false");
      tab.addEventListener("click", () => {
        activeList = id;
        render();
      });
      tabs.append(tab);
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "coding-problem-empty",
        CT.loading ?? ""));
      return;
    }
    if (failed && !teams.length) {
      list.append(text("p", "coding-problem-empty",
        CT.failed ?? ""));
      return;
    }
    if (!enabled) {
      list.append(text("p", "coding-problem-empty",
        CT.featureOff ?? ""));
    }
    const platformsPresent = contestTeamPlatformsPresent(
      teams, CT.platforms);
    if (platformFilter && !platformsPresent.some(
        ([value]) => value === platformFilter)) {
      platformFilter = "";
    }
    platformFilterRow.hidden = !enabled
      || !platformFilterEnabled || !platformsPresent.length;
    platformFilterSelect.replaceChildren();
    const allOption = document.createElement("option");
    allOption.value = "";
    allOption.textContent = CT.platformFilter?.allLabel ?? "";
    platformFilterSelect.append(allOption);
    for (const [value, label] of platformsPresent) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      platformFilterSelect.append(option);
    }
    platformFilterSelect.value = platformFilter;
    const activePlatform = enabled && platformFilterEnabled
      ? platformFilter : "";
    const query = el("search").value;
    const rows = teams.filter((team) =>
      contestTeamInList(team, activeList)
      && contestTeamMatchesSearch(team, query)
      && contestTeamMatchesPlatform(team, activePlatform));
    if (!rows.length) {
      list.append(text("p", "coding-problem-empty",
        query.trim() ? (CT.emptySearch ?? "")
          : activePlatform ? (CT.platformFilter?.empty ?? "")
          : (CT.empty?.[activeList] ?? "")));
      return;
    }
    for (const team of rows) list.append(renderTeam(team, drafts));
  }

  platformFilterSelect.addEventListener("change", () => {
    platformFilter = platformFilterSelect.value;
    render();
    if (platformFilter && !platformFilterCounted) {
      platformFilterCounted = true;
      void supabase.rpc(
        RPCS.recordCodingContestTeamPlatformFilter)
        .catch(() => {});
    }
  });
  el("search").addEventListener("input", () => render());
  el("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
  });
  el("create").addEventListener("submit", async (event) => {
    event.preventDefault();
    const contest = el("contest").value.trim();
    const link = el("link").value.trim();
    const starts = el("starts").value;
    if (!contest || (link && !isSafeContestLink(link))
        || !contestTimeValid(starts, Date.now(), CT.maxDaysAhead)) {
      message.textContent = CT.createFailed ?? "";
      return;
    }
    const button = el("create-btn");
    button.disabled = true;
    button.textContent = CT.creatingLabel ?? "";
    const result = await act("create", RPCS.createCodingContestTeam, {
      p_platform: platformSelect.value, p_contest: contest,
      p_link: link, p_starts_at: new Date(starts).toISOString(),
    }, CT.created, CT.createFailed);
    button.disabled = false;
    button.textContent = CT.createLabel ?? "";
    if (result) {
      el("contest").value = "";
      el("link").value = "";
      el("starts").value = "";
      activeList = "mine";
      render();
    }
  });

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myCodingContestTeams, { p_count_view: !counted });
      if (error) throw error;
      counted = true;
      enabled = result?.enabled !== false;
      platformFilterEnabled =
        result?.platformFilterEnabled !== false;
      if (!platformFilterEnabled) platformFilter = "";
      panel.hidden = false;
      loaded = true;
      failed = false;
      const nextSignature = JSON.stringify(result);
      if (nextSignature === signature) return;
      signature = nextSignature;
      teams = Array.isArray(result?.teams) ? result.teams : [];
      if (message.textContent === (CT.loading ?? "")) {
        message.textContent = "";
      }
      render();
    } catch (error) {
      console.warn("Contest teams could not load.", error);
      loaded = true;
      failed = true;
      panel.hidden = false;
      render();
    }
  }
  render();
  void (async () => {
    await load();
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.codingContestTeamsLive
        || "coding-contest-teams-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingContestTeams },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingContestTeamMembers },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.codingContestTeamNotes },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(CT.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
