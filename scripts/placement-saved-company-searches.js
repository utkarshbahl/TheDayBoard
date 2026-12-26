// Placements saved company searches (v640 BIG):
// your own saved searches only -- a keyword plus
// an optional central application status. On
// open, each saved search shows a plain line
// naming companies from your own applications
// that match it, worked out from your own
// applications; nothing about a match is stored
// and no alerts are sent. Edit or delete your
// own, and search your own saved searches.
// Nobody else sees them; no counts are shown.
// A plain
// All plus each status in your saved searches
// filters them with the own-search text. Copy and limits central in
// PLACEMENTS.savedCompanySearches, statuses in
// PLACEMENTS.tracker.statuses. Signed-out hides
// the panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, PLACEMENTS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = PLACEMENTS.savedCompanySearches ?? {};
const STATUSES = Array.isArray(
  PLACEMENTS.tracker?.statuses)
  ? PLACEMENTS.tracker.statuses : [];
const panel = document.querySelector(
  "#placementSavedCompanySearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own
  // applications a saved search matches.
  function placementSavedMatches(saved, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.status]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function placementSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function placementSavedStatusOptions(items, statuses,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.status).filter(Boolean));
    return [["all", allLabel ?? "All"],
      ...(statuses ?? []).filter((status) =>
        present.has(status))
        .map((status) => [status, status])];
  }
  function placementSavedStatusMatches(item, filter) {
    const key = String(filter ?? "all").trim();
    if (!key || key === "all") return true;
    return String(item?.status ?? "").trim() === key;
  }
  function placementSavedApplicationMatches(saved,
      applications, line) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const status = String(saved?.status ?? "").trim();
    if (!key) return [];
    const seen = new Set();
    const out = [];
    for (const application of applications ?? []) {
      if (status && application?.status !== status) {
        continue;
      }
      const company = String(application?.company ?? "")
        .trim();
      const appStatus = String(application?.status ?? "")
        .trim();
      const haystack = [company, appStatus]
        .join(" ").toLowerCase();
      if (!company || !haystack.includes(key)) continue;
      const dedupe = `${company.toLowerCase()}|${appStatus}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      out.push(fill(line, { company, status: appStatus }));
    }
    return out;
  }

  let items = [];
  let applications = [];
  let applicationsFailed = false;
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let statusFilter = "all";
  let statusFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "placement-tracker-empty";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
  };
  const formRow = () => {
    const row = document.createElement("div");
    row.className = "placement-tracker-form";
    return row;
  };

  async function runAction(key, rpc, args, doneText,
      failText) {
    if (busy.has(key)) return false;
    busy.add(key);
    render();
    const { data, error } = await supabase.rpc(rpc, args);
    busy.delete(key);
    if (error || data?.ok === false) {
      messageText = failText ?? SS.actionFailed ?? "";
      render();
      return false;
    }
    messageText = doneText ?? "";
    signature = "";
    await load(false, true);
    messageText = doneText ?? "";
    render();
    return true;
  }

  function freshDraft() {
    return { keyword: "", status: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.status
          && !STATUSES.includes(draft.status))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.savePlacementSavedCompanySearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_status: draft.status,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = formRow();
    const keyword = document.createElement("input");
    keyword.type = "text";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label", SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const status = document.createElement("select");
    status.setAttribute("aria-label",
      SS.statusLabel ?? "");
    const any = document.createElement("option");
    any.value = "";
    any.textContent = SS.anyStatus ?? "";
    status.append(any);
    for (const value of STATUSES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      status.append(option);
    }
    status.value = STATUSES.includes(draft.status)
      ? draft.status : "";
    status.addEventListener("change", () => {
      draft.status = status.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.statusLabel, status),
      btn(editingId ? SS.saveLabel : SS.addLabel,
        () => void saveSearch(), busy.has("save")));
    if (editingId) {
      form.append(btn(SS.cancelEditLabel, () => {
        editingId = null;
        draft = null;
        messageText = "";
        render();
      }));
    }
    return form;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      status: item.status || SS.anyStatus })));
    if (enabled) {
      if (applicationsFailed) {
        wrap.append(note(SS.applicationsUnavailable));
      } else {
        const matches =
          placementSavedApplicationMatches(
            item, applications, SS.matchCompany);
        wrap.append(note(matches.length
          ? fill(SS.matchLine, {
              companies: matches.join(
                SS.matchJoin ?? ", ") })
          : SS.noMatchLine));
      }
    }
    const actions = formRow();
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          status: item.status ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deletePlacementSavedCompanySearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("p");
    title.className = "placement-tracker-title";
    title.textContent = SS.title ?? "";
    const intro = document.createElement("p");
    intro.className = "placement-tracker-intro";
    intro.textContent = SS.hint ?? "";
    panel.append(title, intro);
    if (!loaded) {
      panel.append(note(SS.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(SS.unavailable));
      const row = formRow();
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) {
      const status = note(messageText);
      status.className = "placement-tracker-status";
      status.setAttribute("role", "status");
      panel.append(status);
    }
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      statusFilter = "all";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = SS.searchMaxLength ?? 80;
      search.placeholder = SS.searchPlaceholder ?? "";
      search.setAttribute("aria-label", SS.searchLabel ?? "");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector("[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      const searchRow = formRow();
      searchRow.append(field(SS.searchLabel, search));
      panel.append(searchRow);
      const SF = SS.statusFilter ?? {};
      if (statusFilterEnabled) {
        const options = placementSavedStatusOptions(
          items, STATUSES, SF.allLabel);
        if (!options.some(([value]) =>
            value === statusFilter)) {
          statusFilter = "all";
        }
        const row = formRow();
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === statusFilter
            ? `${label} \u2713` : label, () => {
            if (statusFilter === value) return;
            statusFilter = value;
            render();
            if (RPCS
                .recordPlacementSavedCompanySearchStatusFilter) {
              void supabase.rpc(RPCS
                .recordPlacementSavedCompanySearchStatusFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === statusFilter));
          row.append(chip);
        }
        panel.append(row);
      } else {
        statusFilter = "all";
      }
    }
    const visible = placementSavedSortItems(
      items.filter((item) =>
        placementSavedStatusMatches(item,
          enabled && statusFilterEnabled
            ? statusFilter : "all")
        && placementSavedMatches(
          item, enabled ? searchQuery : "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && statusFilterEnabled
            && statusFilter !== "all"
            ? (SS.statusFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) {
      panel.append(renderItem(item));
    }
  }

  async function loadApplications() {
    const { data, error } = await supabase.rpc(
      RPCS.myPlacementApplications);
    if (error || !data) {
      return { error: error ?? true, data: [] };
    }
    return { error: null,
      data: Array.isArray(data.entries)
        ? data.entries : [] };
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      const [{ data: result, error },
          applicationsResult] = await Promise.all([
          supabase.rpc(
            RPCS.myPlacementSavedCompanySearches,
            { p_count_view: countView }),
          loadApplications(),
        ]);
      if (error) throw error;
      applicationsFailed =
        Boolean(applicationsResult?.error);
      applications = !applicationsFailed
        && Array.isArray(applicationsResult?.data)
        ? applicationsResult.data : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextStatusFilterEnabled =
        result?.statusFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextStatusFilterEnabled,
          next, applications, applicationsFailed]);
      enabled = nextEnabled;
      statusFilterEnabled = nextStatusFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !statusFilterEnabled) {
        statusFilter = "all";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Saved searches could not load.", error);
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
      const base = CHANNELS
        ?.placementSavedCompanySearchesLive
        || "placement-saved-company-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.placementSavedCompanySearches },
          () => void load())
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.placementApplications },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
