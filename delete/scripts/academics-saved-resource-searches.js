// Academics saved resource searches (v635 BIG,
// subject filter v636 SMALL):
// your own saved searches only -- a keyword plus
// an optional subject (subjects are your own words
// in Resources, there is no central subject or
// type list). On open, each saved search shows a
// plain line naming your own saved links that
// match it, worked out from your links; nothing
// about a match is stored and no alerts are sent.
// Edit or delete your own, and search your own
// saved searches. Nobody else sees them; no
// counts are shown. Copy and limits central in
// ACADEMICS.resources.savedSearches. Signed-out
// hides the panel; text renders with textContent
// only.
import { RPCS, TABLES, CHANNELS, ACADEMICS }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = ACADEMICS.resources?.savedSearches ?? {};
const host = document.querySelector("#resourcesView");
if (host) {
  const panel = document.createElement("div");
  host.append(panel);
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // own-search matching, sort, and the own links a
  // saved search matches.
  function acadSavedMatches(saved, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.subject]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function acadSavedSubjectMatches(saved, subject) {
    const key = String(subject ?? "").trim().toLowerCase();
    return !key || key === "all"
      || String(saved?.subject ?? "").trim()
        .toLowerCase() === key;
  }
  function acadSavedSubjectOptions(items, allLabel) {
    const seen = new Map();
    for (const item of items ?? []) {
      const subject = String(item?.subject ?? "").trim();
      if (subject && !seen.has(subject.toLowerCase())) {
        seen.set(subject.toLowerCase(), subject);
      }
    }
    return [["all", allLabel ?? ""],
      ...[...seen.values()]
        .sort((a, b) => a.localeCompare(b))
        .map((subject) => [subject, subject])];
  }
  function acadSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function acadSavedLinkMatches(saved, links, titleLine) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase();
    const subject = String(saved?.subject ?? "")
      .trim().toLowerCase();
    if (!key) return [];
    return (links ?? []).filter((link) =>
      [link?.subject, link?.title, link?.url]
        .some((value) => String(value ?? "")
          .toLowerCase().includes(key))
      && (!subject || String(link?.subject ?? "")
        .toLowerCase().includes(subject)))
      .map((link) => fill(titleLine, {
        title: link.title ?? "",
        subject: link.subject ?? "" }));
  }

  let items = [];
  let links = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let subjectFilter = "all";
  let subjectFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text) => {
    const el = document.createElement("p");
    el.className = "timetable-class";
    el.textContent = text ?? "";
    return el;
  };
  const btn = (label, fn, disabled = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "timetable-delete";
    el.textContent = label ?? "";
    el.disabled = disabled;
    el.addEventListener("click", fn);
    return el;
  };
  const field = (labelText, control) => {
    const label = document.createElement("label");
    label.className = "timetable-class";
    const span = document.createElement("span");
    span.textContent = labelText ?? "";
    label.append(span, control);
    return label;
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
    return { keyword: "", subject: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    const subject = draft.subject.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || subject.length > (SS.subjectMaxLength ?? 80)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveAcademicsSavedResourceSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_subject: subject,
      }, wasEditing ? SS.saved : SS.added, SS.addFailed);
    if (ok) {
      editingId = null;
      draft = null;
      render();
    }
  }

  function renderForm() {
    if (!draft) draft = freshDraft();
    const form = document.createElement("div");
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
    const subject = document.createElement("input");
    subject.type = "text";
    subject.autocomplete = "off";
    subject.value = draft.subject;
    subject.placeholder = SS.subjectPlaceholder ?? "";
    subject.maxLength = SS.subjectMaxLength ?? 80;
    subject.setAttribute("aria-label", SS.subjectLabel ?? "");
    subject.addEventListener("input", () => {
      draft.subject = subject.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.subjectLabel, subject));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel : SS.addLabel,
      () => void saveSearch(), busy.has("save")));
    if (editingId) {
      actions.append(document.createTextNode(" "),
        btn(SS.cancelEditLabel, () => {
          editingId = null;
          draft = null;
          messageText = "";
          render();
        }));
    }
    form.append(actions);
    return form;
  }

  function renderItem(item) {
    const wrap = document.createElement("div");
    wrap.append(note(fill(SS.itemLine, {
      keyword: item.keyword ?? "" })));
    wrap.append(note(fill(SS.metaLine, {
      subject: item.subject || SS.anySubject })));
    if (enabled) {
      const matches = acadSavedLinkMatches(
        item, links, SS.matchTitle);
      wrap.append(note(matches.length
        ? fill(SS.matchLine, {
            titles: matches.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          subject: item.subject ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteAcademicsSavedResourceSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    const title = document.createElement("h2");
    title.textContent = SS.title ?? "";
    panel.append(title, note(SS.hint));
    if (!loaded) {
      panel.append(note(SS.loading));
      return;
    }
    if (failed && !items.length) {
      panel.append(note(SS.unavailable));
      const row = note("");
      row.append(btn(SS.retryLabel,
        () => void load(false, true)));
      panel.append(row);
      return;
    }
    if (messageText) panel.append(note(messageText));
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      subjectFilter = "all";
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
      panel.append(field(SS.searchLabel, search));
      const SF = SS.subjectFilter ?? {};
      if (subjectFilterEnabled) {
        const options = acadSavedSubjectOptions(
          items, SF.allLabel);
        if (!options.some(([value]) =>
            value.toLowerCase()
              === subjectFilter.toLowerCase())) {
          subjectFilter = "all";
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = SF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value.toLowerCase()
            === subjectFilter.toLowerCase()
            ? `${label} \u2713` : label, () => {
            if (subjectFilter.toLowerCase()
                === value.toLowerCase()) return;
            subjectFilter = value;
            render();
            if (RPCS
                .recordAcademicsSavedResourceSearchSubjectFilter) {
              void supabase.rpc(RPCS
                .recordAcademicsSavedResourceSearchSubjectFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value.toLowerCase()
              === subjectFilter.toLowerCase()));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        subjectFilter = "all";
      }
    }
    const visible = acadSavedSortItems(items.filter((item) =>
      acadSavedSubjectMatches(item,
        enabled && subjectFilterEnabled
          ? subjectFilter : "all")
      && acadSavedMatches(item, enabled ? searchQuery : "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && subjectFilterEnabled
            && subjectFilter !== "all"
            ? (SS.subjectFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) {
      panel.append(renderItem(item));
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
      panel.hidden = false;
      const [{ data: result, error },
        { data: linkResult, error: linkError }] =
        await Promise.all([
          supabase.rpc(
            RPCS.myAcademicsSavedResourceSearches,
            { p_count_view: countView }),
          supabase.rpc(RPCS.myResourceLinks),
        ]);
      if (error) throw error;
      if (!linkError && linkResult?.enabled === false) {
        panel.hidden = true;
        return;
      }
      links = !linkError && Array.isArray(linkResult?.entries)
        ? linkResult.entries : [];
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextSubjectFilterEnabled =
        result?.subjectFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextSubjectFilterEnabled,
          next, links]);
      enabled = nextEnabled;
      subjectFilterEnabled = nextSubjectFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !subjectFilterEnabled) {
        subjectFilter = "all";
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
        ?.academicsSavedResourceSearchesLive
        || "academics-saved-resource-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.academicsSavedResourceSearches },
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
