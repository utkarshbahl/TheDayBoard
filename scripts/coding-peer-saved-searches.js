// Coding saved peer searches (v660 BIG,
// topic filter v661 SMALL): your
// own saved searches only -- a keyword matched
// against coding peers' @username and handles,
// plus an optional central DSA topic (matched
// only in problem titles a peer made public)
// and an optional platform they have a handle
// on. On open, each saved search shows a plain
// line naming matching @usernames; blocked
// either way and non-discoverable people never
// show (server-side), nothing about a match is
// stored and no alerts are sent. Edit or delete
// your own, and search your own saved searches.
// Copy and limits central in
// CODING.peerSavedSearches, topics central in
// CODING.topics.list. Signed-out hides the
// panel; text renders with textContent only.
import { RPCS, TABLES, CHANNELS, CODING }
  from "./config.js";
import { supabase } from "./supabase.js";

const SS = CODING.peerSavedSearches ?? {};
const TOPICS = CODING.topics?.list ?? [];
const PLATFORMS = SS.platforms ?? [];
const panel = document.querySelector(
  "#codingPeerSavedSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // peer matching (keyword in @username/handles,
  // topic only in public problem titles, platform
  // handle present), own-search matching, match
  // names and sort.
  function peerSavedMatchesPeer(saved, peer) {
    const key = String(saved?.keyword ?? "").trim()
      .toLowerCase().replace(/^@/, "");
    if (!key) return false;
    if (saved?.platform === "Codeforces"
        && !String(peer?.codeforcesHandle ?? "").trim()) {
      return false;
    }
    if (saved?.platform === "LeetCode"
        && !String(peer?.leetcodeUsername ?? "").trim()) {
      return false;
    }
    if (saved?.topic && !(peer?.publicTitles ?? [])
        .some((title) => String(title ?? "")
          .toLowerCase().includes(
            String(saved.topic).toLowerCase()))) {
      return false;
    }
    return [peer?.username, peer?.codeforcesHandle,
      peer?.leetcodeUsername]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function peerSavedMatchNames(saved, peers) {
    return (peers ?? [])
      .filter((peer) => peerSavedMatchesPeer(saved, peer))
      .map((peer) => String(peer?.username ?? ""))
      .filter(Boolean);
  }
  function peerSavedOwnMatches(saved, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword, saved?.topic,
      saved?.platform]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function peerSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function peerSavedTopicMatches(saved, topic) {
    const all = SS.topicFilter?.allValue ?? "all";
    return !topic || topic === all
      || saved?.topic === topic;
  }
  function peerSavedTopicOptions(items, topics,
      allValue, allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.topic).filter(Boolean));
    return [[allValue ?? "all", allLabel ?? ""],
      ...(topics ?? []).filter((topic) =>
        present.has(topic))
        .map((topic) => [topic, topic])];
  }

  let items = [];
  let peers = [];
  let enabled = true;
  let parentEnabled = true;
  let topicFilter = SS.topicFilter?.allValue ?? "all";
  let topicFilterEnabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "coding-problem-intro") => {
    const el = document.createElement("p");
    el.className = cls;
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
    label.className = "coding-problem-intro";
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
    return { keyword: "", topic: "", platform: "" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || (draft.topic && !TOPICS.includes(draft.topic))
        || (draft.platform
          && !PLATFORMS.includes(draft.platform))) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveCodingPeerSavedSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_topic: draft.topic,
        p_platform: draft.platform,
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
    const pick = (labelText, anyLabel, options,
        value, onChange) => {
      const select = document.createElement("select");
      select.setAttribute("aria-label", labelText ?? "");
      for (const optionValue of ["", ...options]) {
        const option = document.createElement("option");
        option.value = optionValue;
        option.textContent = optionValue || anyLabel || "";
        option.selected = value === optionValue;
        select.append(option);
      }
      select.addEventListener("change", () => {
        onChange(select.value);
      });
      return field(labelText, select);
    };
    form.append(
      field(SS.keywordLabel, keyword),
      pick(SS.topicLabel, SS.anyTopic, TOPICS,
        draft.topic, (value) => { draft.topic = value; }),
      pick(SS.platformLabel, SS.anyPlatform, PLATFORMS,
        draft.platform,
        (value) => { draft.platform = value; }));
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
      topic: item.topic || SS.anyTopic,
      platform: item.platform || SS.anyPlatform })));
    if (enabled && parentEnabled) {
      const names = peerSavedMatchNames(item, peers)
        .map((username) => fill(SS.matchName, { username }));
      wrap.append(note(names.length
        ? fill(SS.matchLine, {
            names: names.join(SS.matchJoin ?? ", ") })
        : SS.noMatchLine));
    }
    const actions = note("");
    if (enabled && parentEnabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          topic: item.topic ?? "",
          platform: item.platform ?? "",
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteCodingPeerSavedSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "coding-problem-title"),
      note(SS.hint));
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
    if (!enabled || !parentEnabled) {
      panel.append(note(!enabled
        ? SS.featureOff : SS.peerOff));
      searchQuery = "";
      topicFilter = SS.topicFilter?.allValue ?? "all";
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
      const TF = SS.topicFilter ?? {};
      const allValue = TF.allValue ?? "all";
      if (topicFilterEnabled) {
        const options = peerSavedTopicOptions(
          items, TOPICS, allValue, TF.allLabel);
        if (!options.some(([value]) =>
            value === topicFilter)) {
          topicFilter = allValue;
        }
        const row = note("");
        const name = document.createElement("span");
        name.textContent = TF.label ?? "";
        row.append(name);
        for (const [value, label] of options) {
          const chip = btn(value === topicFilter
            ? `${label} \u2713` : label, () => {
            if (topicFilter === value) return;
            topicFilter = value;
            render();
            if (RPCS
                .recordCodingPeerSavedSearchTopicFilter) {
              void supabase.rpc(RPCS
                .recordCodingPeerSavedSearchTopicFilter)
                .catch(() => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === topicFilter));
          row.append(document.createTextNode(" "), chip);
        }
        panel.append(row);
      } else {
        topicFilter = allValue;
      }
    }
    const visible = peerSavedSortItems(items.filter(
      (item) => peerSavedTopicMatches(item,
          enabled && parentEnabled && topicFilterEnabled
            ? topicFilter
            : (SS.topicFilter?.allValue ?? "all"))
        && peerSavedOwnMatches(item,
          enabled && parentEnabled ? searchQuery : "")));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && parentEnabled && topicFilterEnabled
            && topicFilter !== (SS.topicFilter?.allValue ?? "all")
            ? (SS.topicFilter?.empty ?? SS.emptySearch)
            : SS.emptySearch)
        : SS.empty));
      return;
    }
    for (const item of visible) panel.append(renderItem(item));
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
      const { data: result, error } =
        await supabase.rpc(RPCS.myCodingPeerSavedSearches,
          { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextPeers = Array.isArray(result?.peers)
        ? result.peers : [];
      const nextEnabled = result?.enabled !== false;
      const nextParent = result?.parentEnabled !== false;
      const nextTopicFilterEnabled =
        result?.topicFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextParent,
          nextTopicFilterEnabled, next, nextPeers]);
      enabled = nextEnabled;
      parentEnabled = nextParent;
      topicFilterEnabled = nextTopicFilterEnabled;
      if (!enabled || !parentEnabled) searchQuery = "";
      if (!enabled || !parentEnabled
          || !topicFilterEnabled) {
        topicFilter = SS.topicFilter?.allValue ?? "all";
      }
      items = next;
      peers = nextPeers;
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
      const base = CHANNELS?.codingPeerSavedSearchesLive
        || "coding-peer-saved-searches-live";
      const channel = supabase.channel(`${base}:${userId}`);
      for (const table of [
          TABLES.codingPeerSavedSearches,
          TABLES.codingProfiles]) {
        if (!table) continue;
        channel.on("postgres_changes",
          { event: "*", schema: "public", table },
          () => void load());
      }
      channel.subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(SS.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
