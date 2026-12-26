// Messages saved chat searches (v643 BIG): your
// own saved searches only -- a keyword plus All
// chats, Direct chats or Group chats. On open,
// each saved search shows a plain line naming
// your own conversations that match it
// (@username for a direct chat, the group name
// for a group; keyword in the name or
// @username), worked out from your own
// conversation list; tap a name to open that
// chat. Nothing about a match is stored and no
// alerts are sent. Edit or delete your own, and
// search your own saved searches, with a plain All
// plus each central scope present in your own saved
// searches as a scope filter (v644 SMALL) composing
// with that search. Nobody else
// sees them; no counts are shown. Copy and
// limits central in MESSAGES.savedChatSearches.
// Signed-out hides the panel; text renders with
// textContent only.
import { RPCS, TABLES, CHANNELS, MESSAGES }
  from "./config.js";
import { supabase } from "./supabase.js";
import { fetchAllRows } from "./helpers.js";

const SS = MESSAGES.savedChatSearches ?? {};
const SCOPES = SS.scopes ?? [];
const panel = document.querySelector(
  "#messageSavedChatSearches");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");

  // Pure helpers (unit-tested by extraction):
  // own-search matching, scope label, sort, and
  // the own conversations a saved search matches.
  // A direct chat is named by @username, a group
  // by its group name; the keyword matches the
  // name or @username, never message text.
  function messageSavedScopeLabel(saved, scopes) {
    return (scopes ?? []).find(
      ([value]) => value === saved?.scope)?.[1]
      ?? saved?.scope ?? "";
  }
  function messageSavedMatches(saved, query, scopes) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return [saved?.keyword,
      messageSavedScopeLabel(saved, scopes)]
      .some((value) => String(value ?? "").toLowerCase()
        .includes(key));
  }
  function messageSavedScopeOptions(items, scopes,
      allLabel) {
    const present = new Set((items ?? [])
      .map((item) => item?.scope));
    return [["any", allLabel ?? "All"],
      ...(scopes ?? []).filter(([value]) =>
        present.has(value))];
  }
  function messageSavedScopeMatches(saved, filter) {
    return !filter || filter === "any"
      || saved?.scope === filter;
  }
  function messageSavedSortItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      String(b.createdAt ?? "")
        .localeCompare(String(a.createdAt ?? ""))
      || String(a.keyword ?? "")
        .localeCompare(String(b.keyword ?? "")));
  }
  function messageSavedChatName(chat) {
    if (chat?.kind === "group") {
      return String(chat.group_name
        || chat.display_name || "").trim();
    }
    const username = String(chat?.username ?? "")
      .trim().replace(/^@/, "");
    return username ? `@${username}` : "";
  }
  function messageSavedChatMatches(saved, chats) {
    const key = String(saved?.keyword ?? "")
      .trim().toLowerCase().replace(/^@/, "");
    const scope = String(saved?.scope ?? "all");
    if (!key) return [];
    return (chats ?? []).filter((chat) => {
      const kind = chat?.kind === "group"
        ? "group" : "direct";
      if (scope !== "all" && scope !== kind) {
        return false;
      }
      const name = messageSavedChatName(chat);
      if (!name || !chat?.conversation_id) {
        return false;
      }
      return [name, chat.display_name,
        chat.group_name, chat.username,
        ...(Array.isArray(chat.member_usernames)
          && kind === "group"
          ? chat.member_usernames : [])]
        .some((value) => String(value ?? "")
          .toLowerCase().replace(/^@/, "")
          .includes(key));
    }).map((chat) => ({
      id: chat.conversation_id,
      name: messageSavedChatName(chat),
    }));
  }

  let items = [];
  let chats = [];
  let chatsFailed = false;
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let scopeFilter = "any";
  let scopeFilterEnabled = true;
  let messageText = "";
  let signature = "";
  let editingId = null;
  let draft = null;
  const busy = new Set();

  const note = (text, cls = "people-profile-line") => {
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
    label.className = "people-profile-line";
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
    return { keyword: "",
      scope: SCOPES[0]?.[0] ?? "all" };
  }

  async function saveSearch() {
    const keyword = draft.keyword.trim();
    if (keyword.length < (SS.keywordMinLength ?? 2)
        || keyword.length > (SS.keywordMaxLength ?? 80)
        || !SCOPES.some(([value]) =>
          value === draft.scope)) {
      messageText = SS.addFailed ?? "";
      render();
      return;
    }
    const wasEditing = editingId;
    const ok = await runAction("save",
      RPCS.saveMessageSavedChatSearch, {
        p_id: editingId,
        p_keyword: keyword,
        p_scope: draft.scope,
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
    keyword.className = "people-recent-search";
    keyword.autocomplete = "off";
    keyword.value = draft.keyword;
    keyword.placeholder = SS.keywordPlaceholder ?? "";
    keyword.maxLength = SS.keywordMaxLength ?? 80;
    keyword.setAttribute("aria-label",
      SS.keywordLabel ?? "");
    keyword.addEventListener("input", () => {
      draft.keyword = keyword.value;
    });
    const scope = document.createElement("select");
    scope.className = "people-recent-search";
    scope.setAttribute("aria-label", SS.scopeLabel ?? "");
    for (const [value, label] of SCOPES) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = draft.scope === value;
      scope.append(option);
    }
    scope.addEventListener("change", () => {
      draft.scope = scope.value;
    });
    form.append(
      field(SS.keywordLabel, keyword),
      field(SS.scopeLabel, scope));
    const actions = note("");
    actions.append(btn(editingId ? SS.saveLabel
      : SS.addLabel,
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
      scope: messageSavedScopeLabel(item, SCOPES) })));
    if (enabled) {
      if (chatsFailed) {
        wrap.append(note(SS.conversationsUnavailable));
      } else {
        const matches = messageSavedChatMatches(
          item, chats);
        if (!matches.length) {
          wrap.append(note(SS.noMatchLine));
        } else {
          const line = note("");
          line.append(document.createTextNode(
            `${SS.matchLine ?? ""} `));
          matches.forEach((match, index) => {
            if (index) {
              line.append(document.createTextNode(
                SS.matchJoin ?? ", "));
            }
            const open = btn(match.name, () => {
              const url = new URL(location.href);
              url.searchParams.set("c", match.id);
              location.assign(url.href);
            });
            open.setAttribute("aria-label",
              fill(SS.openLabel, { name: match.name }));
            line.append(open);
          });
          wrap.append(line);
        }
      }
    }
    const actions = note("");
    if (enabled) {
      actions.append(btn(SS.editLabel, () => {
        editingId = item.id;
        draft = {
          keyword: item.keyword ?? "",
          scope: item.scope ?? freshDraft().scope,
        };
        messageText = "";
        render();
        panel.scrollIntoView({ block: "start" });
      }), document.createTextNode(" "));
    }
    actions.append(btn(SS.deleteLabel, () => {
      if (!window.confirm(SS.deleteLabel ?? "")) return;
      void runAction(`delete:${item.id}`,
        RPCS.deleteMessageSavedChatSearch,
        { p_id: item.id }, SS.deleted, SS.deleteFailed);
    }, busy.has(`delete:${item.id}`)));
    wrap.append(actions);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    panel.append(note(SS.title, "people-profile-title"),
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
    if (!enabled) {
      panel.append(note(SS.featureOff));
      searchQuery = "";
      scopeFilter = "any";
    } else {
      if (editingId) panel.append(note(SS.editingLine));
      panel.append(renderForm());
      const search = document.createElement("input");
      search.type = "search";
      search.className = "people-recent-search";
      search.autocomplete = "off";
      search.value = searchQuery;
      search.maxLength = SS.searchMaxLength ?? 80;
      search.placeholder = SS.searchPlaceholder ?? "";
      search.setAttribute("aria-label",
        SS.searchLabel ?? "");
      search.dataset.ssSearch = "1";
      search.addEventListener("input", () => {
        searchQuery = search.value;
        render();
        const again = panel.querySelector(
          "[data-ss-search]");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length,
            again.value.length);
        }
      });
      panel.append(field(SS.searchLabel, search));
      const SF = SS.scopeFilter ?? {};
      if (scopeFilterEnabled) {
        const options = messageSavedScopeOptions(
          items, SCOPES, SF.allLabel);
        if (!options.some(([value]) =>
            value === scopeFilter)) {
          scopeFilter = "any";
        }
        const row = note("");
        row.append(document.createTextNode(
          `${SF.label ?? ""} `));
        for (const [value, label] of options) {
          const chip = btn(value === scopeFilter
            ? `${label} \u2713` : label, () => {
            if (scopeFilter === value) return;
            scopeFilter = value;
            render();
            if (RPCS
                .recordMessageSavedChatSearchScopeFilter) {
              void supabase.rpc(RPCS
                .recordMessageSavedChatSearchScopeFilter)
                .then(() => {}, () => {});
            }
          });
          chip.setAttribute("aria-pressed",
            String(value === scopeFilter));
          row.append(chip,
            document.createTextNode(" "));
        }
        panel.append(row);
      } else {
        scopeFilter = "any";
      }
    }
    const visible = messageSavedSortItems(
      items.filter((item) =>
        messageSavedScopeMatches(item,
          enabled && scopeFilterEnabled
            ? scopeFilter : "any")
        && messageSavedMatches(
          item, enabled ? searchQuery : "", SCOPES)));
    if (!visible.length) {
      panel.append(note(items.length
        ? (enabled && scopeFilterEnabled
            && scopeFilter !== "any"
            ? (SS.scopeFilter?.empty ?? SS.emptySearch)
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
      const [{ data: result, error }, chatsResult] =
        await Promise.all([
          supabase.rpc(RPCS.myMessageSavedChatSearches,
            { p_count_view: countView }),
          fetchAllRows((from, to) => supabase
            .rpc(RPCS.listDirectConversations)
            .range(from, to)),
        ]);
      if (error) throw error;
      chatsFailed = Boolean(chatsResult?.error)
        || !Array.isArray(chatsResult?.data);
      chats = chatsFailed ? [] : chatsResult.data;
      const next = Array.isArray(result?.searches)
        ? result.searches : [];
      const nextEnabled = result?.enabled !== false;
      const nextScopeFilterEnabled =
        result?.scopeFilterEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextScopeFilterEnabled,
          next, chats, chatsFailed]);
      enabled = nextEnabled;
      scopeFilterEnabled = nextScopeFilterEnabled;
      if (!enabled) searchQuery = "";
      if (!enabled || !scopeFilterEnabled) {
        scopeFilter = "any";
      }
      items = next;
      loaded = true;
      failed = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn("Saved searches could not load.",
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
      const base = CHANNELS?.messageSavedChatSearchesLive
        || "message-saved-chat-searches-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*",
            schema: "public",
            table: TABLES.messageSavedChatSearches },
          () => void load())
        .on("postgres_changes",
          { event: "*",
            schema: "public",
            table: TABLES.directConversations },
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
