// Profile portfolio (v589 BIG): opt-in portfolio on the
// existing People profile page, same single profile.
// Owner preview/edit/delete here; signed-in visitors see
// it only when the owner turned visibility on, and the
// server excludes blocked pairs. Coding handles come
// from the existing profile data passed in. Copy,
// categories, limits and section order are central in
// PEOPLE.portfolio. Text is rendered with textContent
// only; no view counts, ratings or external sharing.
import { RPCS, TABLES, CHANNELS, PEOPLE, CLUBS,
  EXTERNAL_URLS } from "./config.js";
import { supabase } from "./supabase.js";

const PF = PEOPLE.portfolio ?? {};
const fill = (text, values) => Object.entries(values).reduce(
  (out, [key, value]) =>
    out.replaceAll(`{${key}}`, String(value ?? "")),
  text ?? "");
const clubNameBySlug = new Map(CLUBS.items.map((club) => [
  String(club[1]).toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, ""),
  club[1],
]));
const clubSlug = (name) => String(name).toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// Pure helpers (unit-tested by extraction): fixed central
// section order, skill/project search matching, and
// http/https link validation.
function portfolioOrderedSections(present, order) {
  const wanted = new Set(present ?? []);
  return (order ?? []).filter((id) => wanted.has(id));
}
function portfolioMatchesSearch(row, query) {
  const key = String(query ?? "").trim().toLowerCase();
  if (!key) return false;
  const values = [
    ...(row?.skills ?? []).flatMap(
      (skill) => [skill.category, skill.tag]),
    ...(row?.projects ?? []).flatMap((project) =>
      [project.title, project.description, project.role]),
  ];
  return values.some((value) =>
    String(value ?? "").toLowerCase().includes(key));
}
// Pure reorder helper (unit-tested by extraction): the
// id order after moving one entry up/down one place;
// edges and unknown ids return the order unchanged.
function portfolioMoveOrder(ids, id, direction) {
  const order = [...(ids ?? [])];
  const pos = order.indexOf(id);
  const swap = pos + (direction === "up" ? -1 : 1);
  if (pos < 0 || swap < 0 || swap >= order.length) {
    return order;
  }
  [order[pos], order[swap]] = [order[swap], order[pos]];
  return order;
}
function portfolioLinkOk(link) {
  const value = String(link ?? "").trim();
  if (!value) return true;
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch { return false; }
}

const line = (text, cls = "people-profile-line") => {
  const el = document.createElement("p");
  el.className = cls;
  el.textContent = text ?? "";
  return el;
};
const plainButton = (label, onClick) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "people-profile-close";
  button.textContent = label ?? "";
  button.addEventListener("click", onClick);
  return button;
};
const field = (labelText, input) => {
  const wrap = document.createElement("label");
  wrap.className = "people-profile-line";
  wrap.append(document.createTextNode(labelText ?? ""), input);
  return wrap;
};
const textInput = (value, max, placeholder = "") => {
  const input = document.createElement("input");
  input.type = "text";
  input.value = value ?? "";
  if (max) input.maxLength = max;
  input.placeholder = placeholder;
  input.autocomplete = "off";
  return input;
};

// Search visible portfolios by skill/project for the
// existing People search. Returns null on failure.
export async function searchPortfolios(query) {
  const { data, error } = await supabase.rpc(
    RPCS.searchPeoplePortfolios, { p_query: query });
  if (error || !data) return null;
  return data;
}
export function renderPortfolioSearch(container, data,
    query, openProfile) {
  container.replaceChildren();
  container.append(
    line(PF.searchTitle, "people-profile-title"),
    line(fill(PF.searchIntro, { query })));
  const results = Array.isArray(data?.results)
    ? data.results : [];
  if (data?.enabled === false || !results.length) {
    container.append(line(PF.searchEmpty));
    return;
  }
  const list = document.createElement("div");
  let shown = 0;
  const more = plainButton(PF.loadMore, () => render());
  const render = () => {
    shown = Math.min(results.length,
      shown + (PF.pageSize ?? 10));
    list.replaceChildren(...results.slice(0, shown)
      .map((row) => {
        const text = row.headline
          ? fill(PF.searchHeadlineLine, {
              username: row.username,
              headline: row.headline, match: row.match })
          : fill(PF.searchLine, {
              username: row.username, match: row.match });
        const rowEl = line("");
        rowEl.append(plainButton(text,
          () => void openProfile(row.username)));
        return rowEl;
      }));
    more.hidden = shown >= results.length;
    if (results.length > (PF.pageSize ?? 10)) {
      list.append(line(fill(PF.showing, {
        shown, total: results.length })));
    }
  };
  render();
  container.append(list, more);
}

// Mount the portfolio section inside an open People
// profile. onVisible(true) lets the profile hide its
// standalone Coding block (shown here in fixed order).
export function mountPortfolio(container, options) {
  const { username, isOwn, coding, onVisible } = options;
  let state = null;
  let status = "";
  let editing = null; // {kind, id} being edited
  let dirty = false;
  let stopped = false;
  let signature = "";

  const presentSections = (pf) => {
    const present = [];
    if (pf.headline) present.push("headline");
    if (pf.about) present.push("about");
    if (pf.skills?.length) present.push("skills");
    if (pf.projects?.length) present.push("projects");
    if (pf.clubs?.length) present.push("clubs");
    if (coding?.codeforces || coding?.leetcode) {
      present.push("coding");
    }
    return portfolioOrderedSections(present,
      PF.sectionOrder);
  };

  function renderPreview(pf) {
    const box = document.createElement("div");
    box.append(line(PF.title, "people-profile-title"));
    const sections = presentSections(pf);
    if (!sections.length) {
      box.append(line(PF.empty));
      return box;
    }
    for (const section of sections) {
      if (section === "headline") {
        box.append(line(pf.headline));
      } else if (section === "about") {
        box.append(line(pf.about));
      } else if (section === "skills") {
        box.append(line(PF.sectionTitles?.skills,
          "people-profile-title"));
        for (const category of PF.skillCategories ?? []) {
          const tags = pf.skills
            .filter((skill) => skill.category === category)
            .map((skill) => skill.tag);
          if (tags.length) {
            box.append(line(fill(PF.skillLine,
              { category, tags: tags.join(" · ") })));
          }
        }
      } else if (section === "projects") {
        box.append(line(PF.sectionTitles?.projects,
          "people-profile-title"));
        for (const project of pf.projects) {
          box.append(line(project.role
            ? fill(PF.projectRoleLine, project)
            : project.title));
          if (project.description) {
            box.append(line(project.description));
          }
          if (project.link && portfolioLinkOk(project.link)) {
            const row = line("");
            const link = document.createElement("a");
            link.href = project.link;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = PF.linkLabel ?? "";
            row.append(link);
            box.append(row);
          }
        }
      } else if (section === "clubs") {
        box.append(line(PF.sectionTitles?.clubs,
          "people-profile-title"));
        for (const club of pf.clubs) {
          const name = clubNameBySlug.get(club.clubSlug)
            ?? club.clubSlug;
          box.append(line(club.role
            ? fill(PF.clubRoleLine,
                { club: name, role: club.role })
            : name));
        }
      } else if (section === "coding") {
        box.append(line(PF.sectionTitles?.coding,
          "people-profile-title"));
        for (const [label, handle, base, suffix] of [
          [PEOPLE.profilePages.codeforcesLabel,
            coding.codeforces,
            EXTERNAL_URLS.codeforcesProfile, ""],
          [PEOPLE.profilePages.leetcodeLabel,
            coding.leetcode,
            EXTERNAL_URLS.leetcodeProfile, "/"],
        ]) {
          if (!handle) continue;
          const row = line(`${label}: `);
          const link = document.createElement("a");
          link.href = `${base}${encodeURIComponent(handle)}${suffix}`;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = handle;
          row.append(link);
          box.append(row);
        }
      }
    }
    return box;
  }

  async function act(rpc, args, doneText) {
    const { data, error } = await supabase.rpc(rpc, args);
    if (error || data?.ok === false) {
      status = PF.entryFailed ?? "";
      render();
      return false;
    }
    status = doneText ?? "";
    editing = null;
    dirty = false;
    signature = "";
    await load();
    return true;
  }

  async function moveProject(project, direction) {
    const reorder = PF.projectReorder ?? {};
    const { data, error } = await supabase.rpc(
      RPCS.moveMyPortfolioProject,
      { p_id: project.id, p_direction: direction });
    if (error || data?.ok === false) {
      status = reorder.failedLabel ?? "";
      render();
      return;
    }
    status = data?.moved ? reorder.movedLabel
      : reorder.edgeLabel;
    signature = "";
    await load();
  }

  function entryRow(label, kind, entry, buildForm,
      extraButtons = []) {
    const row = line("");
    row.append(document.createTextNode(label));
    if (editing?.kind === kind
        && editing?.id === entry.id) {
      const form = buildForm(entry);
      row.append(form);
      return row;
    }
    row.append(...extraButtons,
      plainButton(PF.editLabel, () => {
        editing = { kind, id: entry.id };
        dirty = true;
        render();
      }),
      plainButton(PF.deleteLabel, () => void act(
        RPCS.deleteMyPortfolioEntry,
        { p_kind: kind, p_id: entry.id },
        PF.entryDeleted)));
    return row;
  }

  function skillForm(entry) {
    const form = document.createElement("form");
    form.className = "hangout-form";
    const category = document.createElement("select");
    category.setAttribute("aria-label",
      PF.skillCategoryLabel ?? "");
    for (const name of PF.skillCategories ?? []) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      category.append(option);
    }
    category.value = entry?.category
      ?? (PF.skillCategories ?? [])[0] ?? "";
    const tag = textInput(entry?.tag, PF.maxSkillTag,
      PF.skillTagPlaceholder);
    tag.setAttribute("aria-label", PF.skillTagLabel ?? "");
    tag.required = true;
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = entry ? PF.saveEntryLabel
      : PF.addSkillLabel;
    form.append(category, tag, save);
    if (entry) {
      form.append(plainButton(PF.cancelEditLabel, () => {
        editing = null; dirty = false; render();
      }));
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void act(RPCS.saveMyPortfolioSkill, {
        p_id: entry?.id ?? null,
        p_category: category.value,
        p_tag: tag.value.trim(),
      }, PF.entrySaved);
    });
    return form;
  }

  function projectForm(entry) {
    const form = document.createElement("form");
    form.className = "hangout-form";
    const title = textInput(entry?.title,
      PF.maxProjectTitle, PF.projectTitleLabel);
    title.required = true;
    const description = textInput(entry?.description,
      PF.maxProjectDescription, PF.projectDescriptionLabel);
    const link = textInput(entry?.link,
      PF.maxProjectLink, PF.projectLinkPlaceholder);
    link.setAttribute("aria-label", PF.projectLinkLabel ?? "");
    const role = textInput(entry?.role,
      PF.maxProjectRole, PF.projectRoleLabel);
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = entry ? PF.saveEntryLabel
      : PF.addProjectLabel;
    form.append(title, description, link, role, save);
    if (entry) {
      form.append(plainButton(PF.cancelEditLabel, () => {
        editing = null; dirty = false; render();
      }));
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!portfolioLinkOk(link.value)) {
        status = PF.linkFailed ?? "";
        render();
        return;
      }
      void act(RPCS.saveMyPortfolioProject, {
        p_id: entry?.id ?? null,
        p_title: title.value.trim(),
        p_description: description.value.trim(),
        p_link: link.value.trim(),
        p_role: role.value.trim(),
      }, PF.entrySaved);
    });
    return form;
  }

  function clubForm(entry) {
    const form = document.createElement("form");
    form.className = "hangout-form";
    const club = document.createElement("select");
    club.setAttribute("aria-label", PF.clubLabel ?? "");
    for (const item of CLUBS.items) {
      const option = document.createElement("option");
      option.value = clubSlug(item[1]);
      option.textContent = item[1];
      club.append(option);
    }
    if (entry?.clubSlug) club.value = entry.clubSlug;
    const role = textInput(entry?.role, PF.maxClubRole,
      PF.clubRoleLabel);
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = entry ? PF.saveEntryLabel
      : PF.addClubLabel;
    form.append(club, role, save);
    if (entry) {
      form.append(plainButton(PF.cancelEditLabel, () => {
        editing = null; dirty = false; render();
      }));
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void act(RPCS.saveMyPortfolioClub, {
        p_id: entry?.id ?? null,
        p_club_slug: club.value,
        p_role: role.value.trim(),
      }, PF.entrySaved);
    });
    return form;
  }

  function renderEditor(pf, enabled) {
    const box = document.createElement("div");
    box.append(line(PF.editTitle, "people-profile-title"));
    if (!enabled) box.append(line(PF.off));
    box.append(line(pf.visible
      ? PF.visibleNote : PF.hiddenNote));
    if (status) box.append(line(status));
    if (enabled) {
      const form = document.createElement("form");
      form.className = "hangout-form";
      const headline = textInput(pf.headline,
        PF.maxHeadline, PF.headlinePlaceholder);
      headline.setAttribute("aria-label",
        PF.headlineLabel ?? "");
      const about = document.createElement("textarea");
      about.className = "message-edit-form";
      about.value = pf.about ?? "";
      about.maxLength = PF.maxAbout ?? 600;
      about.placeholder = PF.aboutPlaceholder ?? "";
      about.setAttribute("aria-label", PF.aboutLabel ?? "");
      about.rows = 3;
      const visible = document.createElement("input");
      visible.type = "checkbox";
      visible.checked = Boolean(pf.visible);
      const save = document.createElement("button");
      save.type = "submit";
      save.textContent = PF.saveLabel ?? "";
      form.append(
        field(PF.headlineLabel, headline),
        field(PF.aboutLabel, about),
        field(PF.visibilityLabel, visible), save);
      form.addEventListener("input", () => { dirty = true; });
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        save.disabled = true;
        save.textContent = PF.savingLabel ?? "";
        const { data, error } = await supabase.rpc(
          RPCS.saveMyPortfolio, {
            p_headline: headline.value.trim(),
            p_about: about.value.trim(),
            p_visible: visible.checked,
          });
        if (error || data?.ok === false) {
          status = PF.saveFailed ?? "";
          render();
          return;
        }
        status = PF.savedLabel ?? "";
        dirty = false;
        signature = "";
        await load();
      });
      box.append(form);
    }
    // Entries: edit/delete own. Delete stays available
    // even when the feature is off.
    box.append(line(PF.sectionTitles?.skills,
      "people-profile-title"));
    for (const skill of pf.skills ?? []) {
      box.append(entryRow(
        fill(PF.skillLine, { category: skill.category,
          tags: skill.tag }),
        "skill", skill, skillForm));
    }
    if (enabled) box.append(skillForm(null));
    box.append(line(PF.sectionTitles?.projects,
      "people-profile-title"));
    const reorderOn = enabled
      && state?.projectReorderEnabled !== false
      && PF.projectReorder;
    for (const project of pf.projects ?? []) {
      const moveButtons = reorderOn ? [
        plainButton(PF.projectReorder.upLabel,
          () => void moveProject(project, "up")),
        plainButton(PF.projectReorder.downLabel,
          () => void moveProject(project, "down")),
      ] : [];
      box.append(entryRow(project.title, "project",
        project, projectForm, moveButtons));
    }
    if (enabled) box.append(projectForm(null));
    box.append(line(PF.sectionTitles?.clubs,
      "people-profile-title"));
    for (const club of pf.clubs ?? []) {
      box.append(entryRow(
        clubNameBySlug.get(club.clubSlug) ?? club.clubSlug,
        "club", club, clubForm));
    }
    if (enabled) box.append(clubForm(null));
    return box;
  }

  function render() {
    if (stopped) return;
    container.replaceChildren();
    if (!state) {
      container.append(line(PF.loading));
      return;
    }
    if (state.failed) {
      container.append(line(PF.title,
        "people-profile-title"), line(PF.failed));
      onVisible?.(false);
      return;
    }
    const pf = state.portfolio;
    if (!isOwn) {
      if (state.enabled === false || !pf) {
        onVisible?.(false);
        return;
      }
      onVisible?.(true);
      container.append(renderPreview(pf));
      return;
    }
    onVisible?.(true);
    container.append(renderPreview(pf ?? {
      headline: "", about: "", visible: false,
      skills: [], projects: [], clubs: [],
    }));
    container.append(renderEditor(pf ?? {
      headline: "", about: "", visible: false,
      skills: [], projects: [], clubs: [],
    }, state.enabled !== false));
  }

  async function load() {
    const { data, error } = await supabase.rpc(
      RPCS.peoplePortfolio, { p_username: username });
    if (stopped) return;
    if (error || !data) {
      if (!state) { state = { failed: true }; render(); }
      return;
    }
    const next = JSON.stringify(data);
    if (next === signature) return;
    signature = next;
    state = data;
    // Live refresh never clobbers an edit in progress.
    if (!dirty) render();
  }

  render();
  void load();
  let channel = null;
  try {
    const base = CHANNELS?.peoplePortfolioLive
      || "people-portfolio-live";
    channel = supabase.channel(
      `${base}:${username}:${Math.random()}`);
    for (const table of [TABLES.profilePortfolios,
        TABLES.profilePortfolioSkills,
        TABLES.profilePortfolioProjects,
        TABLES.profilePortfolioClubs]) {
      channel.on("postgres_changes",
        { event: "*", schema: "public", table },
        () => void load());
    }
    channel.subscribe();
  } catch { /* polling below covers realtime failure */ }
  const timer = window.setInterval(() => {
    if (!document.hidden && container.isConnected) {
      void load();
    }
  }, Math.max(5000, Number(PF.refreshMs) || 60000));
  const onVisibility = () => {
    if (!document.hidden && container.isConnected) {
      void load();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange",
      onVisibility);
    if (channel) void supabase.removeChannel(channel);
  };
}
