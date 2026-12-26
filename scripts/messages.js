import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=20261226-groupmealsearchgrouptripstatus726";
import { fetchProfileStatuses, getInitials, identityLabel, isSafeAvatarUrl, profileStatusLabel } from "./profile-utils.js?v=20261226-groupmealsearchgrouptripstatus726";
import { TABLES, TIMEOUTS, MESSAGES, LISTENING, CALLS, PRESENCE, LIVE, RPCS, BUCKETS, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS, WALLPAPER_THEMES } from "./config.js";
import { fetchPresence, isPresenceOnline, subscribePresence } from "./presence.js?v=20261226-groupmealsearchgrouptripstatus726";
import { ensureUsername } from "./username-gate.js?v=20261226-groupmealsearchgrouptripstatus726";
import { initMessageCalls } from "./message-calls.js?v=20261226-groupmealsearchgrouptripstatus726";
import { debounce, fetchAllRows } from "./helpers.js?v=20261226-groupmealsearchgrouptripstatus726";

const list = document.querySelector("#conversationList");
if (list) {
  const thread = document.querySelector("#messageList");
  const heading = document.querySelector("#threadHeading");
  const form = document.querySelector("#sendMessageForm");
  const body = document.querySelector("#messageBody");
  const status = document.querySelector("#messagesStatus");
  const profilePrompt = document.querySelector("#messageProfilePrompt");
  const layout = document.querySelector(".messages-layout");
  const back = document.querySelector("#threadBack");
  const typingIndicator = document.querySelector("#typingIndicator");
  const typingIndicatorText = document.querySelector("#typingIndicatorText");
  const conversationSearch = document.querySelector("#conversationSearch");
  const conversationFilter = document.querySelector("#conversationFilter");
  const archiveButton = document.querySelector("#conversationArchive");
  const muteButton = document.querySelector("#conversationMute");
  // Mute durations (MESSAGES.muteDurations): a timed mute carries
  // muted_until and stops counting once it passes; no muted_until
  // means forever, which is also how older mutes read.
  const muteDurationButtons = [];
  const isEffectivelyMuted = (preference) => Boolean(preference?.is_muted)
    && (!preference.muted_until || Date.parse(preference.muted_until) > Date.now());
  const syncMuteControls = () => {
    if (!muteButton) return;
    const preference = conversationPreferences.get(currentId) || {};
    const muted = isEffectivelyMuted(preference);
    const durationsOn = messageFeatures.mute !== false
      && messageFeatures.muteDurations !== false;
    muteButton.textContent = muted
      ? MESSAGES.muteDurations.labels.unmute
      : MESSAGES.muteDurations.labels.mute;
    // With durations on, picking a length replaces the plain Mute;
    // Unmute stays while muted so a timed mute can end early.
    muteButton.hidden = messageFeatures.mute === false || (durationsOn && !muted);
    muteButton.disabled = !currentId;
    for (const button of muteDurationButtons) {
      button.hidden = !durationsOn;
      button.disabled = !currentId;
    }
  };
  // Pin chat (MESSAGES.pinChat): plain-text button in the chat
  // settings menu, own-only; pinned chats sort first in the list.
  const pinChatButton = document.createElement("button");
  pinChatButton.type = "button";
  pinChatButton.setAttribute("role", "menuitem");
  pinChatButton.hidden = true;
  pinChatButton.disabled = true;
  archiveButton?.after(pinChatButton);
  // Copy chat name (MESSAGES.copyChat): plain-text button in the
  // chat settings menu, clipboard only, count-only.
  const copyChatButton = document.createElement("button");
  copyChatButton.type = "button";
  copyChatButton.setAttribute("role", "menuitem");
  copyChatButton.textContent = MESSAGES.copyChat.labels.button;
  copyChatButton.hidden = true;
  copyChatButton.disabled = true;
  pinChatButton.after(copyChatButton);
  const syncCopyChatControls = () => {
    copyChatButton.hidden = messageFeatures.copyChat === false;
    copyChatButton.disabled = !currentId;
  };
  // Search pinned only (MESSAGES.pinChat.search): plain-text
  // Pinned option in the chat filter, so the search box searches
  // only your pinned chats. Count-only, never the text.
  const pinnedFilterOption = document.createElement("option");
  pinnedFilterOption.value = "pinned";
  pinnedFilterOption.textContent = MESSAGES.pinChat.search.label;
  pinnedFilterOption.hidden = true;
  conversationFilter?.append(pinnedFilterOption);
  let pinChatSearchTimer = null, pinChatSearchCountedKey = "";
  const countPinChatSearch = () => {
    clearTimeout(pinChatSearchTimer);
    if (messageFeatures.pinChatSearch === false
        || conversationFilter?.value !== "pinned") return;
    pinChatSearchTimer = setTimeout(() => {
      const key = conversationSearch?.value.trim().toLocaleLowerCase() || "";
      if (key === pinChatSearchCountedKey && key) return;
      pinChatSearchCountedKey = key;
      void supabase.rpc(RPCS.recordMessagePinChatSearch)
        .then(() => {}, () => {});
    }, MESSAGES.pinChat.search.debounceMs);
  };
  const syncPinChatControls = () => {
    const pinned = Boolean(
      conversationPreferences.get(currentId)?.is_pinned);
    pinChatButton.textContent = pinned
      ? MESSAGES.pinChat.labels.unpin : MESSAGES.pinChat.labels.pin;
    // Unpin stays reachable even if Admin turned pinning off.
    pinChatButton.hidden = messageFeatures.pinChat === false && !pinned;
    pinChatButton.disabled = !currentId;
  };

  // Chat folders (MESSAGES.chatFolders): own custom folders.
  // Plain-text folder choices under the chat tools filter the
  // list (same filter select, folder:<id> values); the open chat
  // is added/removed from its settings menu. Only you see them.
  const FOLDERS = MESSAGES.chatFolders;
  let chatFolders = [];
  let chatFoldersLoaded = false;
  let chatFolderBusy = false;
  let folderFormMode = ""; // "create" or "rename"
  const foldersBar = document.createElement("div");
  foldersBar.className = "chat-folders";
  foldersBar.hidden = true;
  document.querySelector(".conversation-tools")?.after(foldersBar);
  const folderFilterId = () => {
    const value = conversationFilter?.value || "";
    return value.startsWith("folder:") ? value.slice(7) : "";
  };
  const folderById = (id) => chatFolders.find((f) => f.id === id);
  const chatInFolder = (folder, conversationId) =>
    Boolean(folder?.conversationIds?.includes(conversationId));
  const renderChatFolders = () => {
    const on = messageFeatures.chatFolders !== false;
    foldersBar.hidden = !on;
    // Filter select options mirror the folders.
    if (conversationFilter) {
      const selected = conversationFilter.value;
      conversationFilter.querySelectorAll("option[data-chat-folder]")
        .forEach((option) => option.remove());
      if (on) for (const folder of chatFolders) {
        const option = document.createElement("option");
        option.value = `folder:${folder.id}`;
        option.textContent = folder.name;
        option.dataset.chatFolder = "true";
        conversationFilter.append(option);
      }
      conversationFilter.value = [...conversationFilter.options]
        .some((option) => option.value === selected) ? selected : "all";
    }
    // Settings-menu assign buttons for the open chat.
    settingsMenu?.querySelectorAll(".chat-folder-menu-btn")
      .forEach((button) => button.remove());
    if (on && settingsMenu) for (const folder of chatFolders) {
      const inside = chatInFolder(folder, currentId);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chat-folder-menu-btn";
      button.setAttribute("role", "menuitem");
      button.textContent = (inside ? FOLDERS.labels.removeFrom
        : FOLDERS.labels.addTo).replace("{name}", folder.name);
      button.disabled = !currentId || chatFolderBusy;
      button.addEventListener("click", () => {
        closeSettingsMenu();
        void setChatFolderChat(folder, !inside);
      });
      settingsMenu.append(button);
    }
    if (!on) { foldersBar.replaceChildren(); return; }
    const activeId = folderFilterId();
    const title = document.createElement("span");
    title.className = "chat-folders-title";
    title.textContent = FOLDERS.labels.title;
    const choices = chatFolders.map((folder) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chat-folder-choice";
      button.textContent = folder.name;
      button.setAttribute("aria-pressed", String(activeId === folder.id));
      button.addEventListener("click", () => {
        if (!conversationFilter) return;
        conversationFilter.value = activeId === folder.id
          ? "all" : `folder:${folder.id}`;
        folderFormMode = "";
        renderChatFolders();
        applyConversationFilters();
      });
      return button;
    });
    const newButton = document.createElement("button");
    newButton.type = "button";
    newButton.className = "chat-folder-choice";
    newButton.textContent = FOLDERS.labels.newFolder;
    newButton.addEventListener("click", () => {
      folderFormMode = folderFormMode === "create" ? "" : "create";
      renderChatFolders();
      foldersBar.querySelector(".chat-folder-input")?.focus();
    });
    const parts = [title, ...choices, newButton];
    const active = folderById(activeId);
    if (active && !folderFormMode) {
      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "chat-folder-choice";
      rename.textContent = FOLDERS.labels.rename;
      rename.addEventListener("click", () => {
        folderFormMode = "rename";
        renderChatFolders();
        const input = foldersBar.querySelector(".chat-folder-input");
        if (input) { input.value = active.name; input.focus(); input.select(); }
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "chat-folder-choice";
      remove.textContent = FOLDERS.labels.deleteFolder;
      remove.addEventListener("click", () => void deleteChatFolder(active));
      parts.push(rename, remove);
    }
    if (folderFormMode) {
      const input = document.createElement("input");
      input.className = "chat-folder-input";
      input.type = "text";
      input.maxLength = FOLDERS.maxNameLength;
      input.placeholder = FOLDERS.labels.namePlaceholder;
      input.setAttribute("aria-label", FOLDERS.labels.namePlaceholder);
      const save = document.createElement("button");
      save.type = "button";
      save.className = "chat-folder-choice";
      save.textContent = folderFormMode === "rename"
        ? FOLDERS.labels.save : FOLDERS.labels.create;
      const submit = () => void saveChatFolderName(input.value);
      save.addEventListener("click", submit);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); submit(); }
        if (event.key === "Escape") { folderFormMode = ""; renderChatFolders(); }
      });
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "chat-folder-choice";
      cancel.textContent = FOLDERS.labels.cancel;
      cancel.addEventListener("click", () => {
        folderFormMode = ""; renderChatFolders();
      });
      parts.push(input, save, cancel);
    }
    foldersBar.replaceChildren(...parts);
  };
  const loadChatFolders = async (force = false) => {
    if (!session || messageFeatures.chatFolders === false) return;
    if (chatFoldersLoaded && !force) { renderChatFolders(); return; }
    const { data, error } = await supabase.rpc(RPCS.myMessageChatFolders);
    if (error) { renderChatFolders(); return; }
    chatFolders = Array.isArray(data?.folders) ? data.folders : [];
    chatFoldersLoaded = true;
    renderChatFolders();
    applyConversationFilters();
  };
  const saveChatFolderName = async (rawName) => {
    const name = String(rawName || "").trim();
    if (!name) { status.textContent = FOLDERS.labels.enterName; return; }
    if (chatFolderBusy) return;
    chatFolderBusy = true;
    const renaming = folderFormMode === "rename"
      ? folderById(folderFilterId()) : null;
    const { data, error } = renaming
      ? await supabase.rpc(RPCS.renameMessageChatFolder,
          { p_folder: renaming.id, p_name: name })
      : await supabase.rpc(RPCS.createMessageChatFolder, { p_name: name });
    chatFolderBusy = false;
    if (error || !data?.ok) {
      status.textContent = data?.error === "duplicate"
        ? FOLDERS.labels.duplicate : FOLDERS.labels.failed;
      return;
    }
    folderFormMode = "";
    status.textContent = (renaming ? FOLDERS.labels.renamed
      : FOLDERS.labels.created).replace("{name}", name);
    await loadChatFolders(true);
  };
  const deleteChatFolder = async (folder) => {
    if (chatFolderBusy) return;
    if (!window.confirm(FOLDERS.labels.deleteConfirm
        .replace("{name}", folder.name))) return;
    chatFolderBusy = true;
    const { data, error } = await supabase.rpc(
      RPCS.deleteMessageChatFolder, { p_folder: folder.id });
    chatFolderBusy = false;
    if (error || !data?.ok) {
      status.textContent = FOLDERS.labels.failed; return;
    }
    if (conversationFilter?.value === `folder:${folder.id}`) {
      conversationFilter.value = "all";
    }
    status.textContent = FOLDERS.labels.deleted;
    await loadChatFolders(true);
  };
  const setChatFolderChat = async (folder, inside) => {
    if (!currentId || chatFolderBusy) return;
    chatFolderBusy = true;
    renderChatFolders();
    const { data, error } = await supabase.rpc(
      RPCS.setMessageChatFolderChat,
      { p_folder: folder.id, p_conversation: currentId, p_in: inside });
    chatFolderBusy = false;
    if (error || !data?.ok) {
      status.textContent = FOLDERS.labels.failed;
      renderChatFolders();
      return;
    }
    status.textContent = (inside ? FOLDERS.labels.added
      : FOLDERS.labels.removed).replace("{name}", folder.name);
    await loadChatFolders(true);
  };
  const groupVoiceButton = document.querySelector("#groupVoiceCall");
  const groupVideoButton = document.querySelector("#groupVideoCall");
  const settingsButton = document.querySelector("#threadSettings");
  const settingsMenu = document.querySelector("#threadSettingsMenu");
  const olderButton = document.querySelector("#loadOlderMessages");
  const jumpButton = document.querySelector("#jumpToLatest");
  const pinnedBar = document.querySelector("#pinnedBar");
  const threadSearchBar = document.querySelector("#threadSearchBar");
  const threadSearchInput = document.querySelector("#threadSearch");
  const threadSearchCount = document.querySelector("#threadSearchCount");
  const threadSearchOlder = document.querySelector("#threadSearchOlder");
  const threadSearchNewer = document.querySelector("#threadSearchNewer");
  const starredToggle = document.querySelector("#starredToggle");
  const savedRepliesToggle = document.querySelector("#savedRepliesToggle");
  const savedRepliesPanel = document.querySelector("#savedRepliesPanel");
  const starredList = document.querySelector("#starredList");
  const newGroupToggle = document.querySelector("#newGroupToggle");
  const groupCreatePanel = document.querySelector("#groupCreatePanel");
  const groupMembersBar = document.querySelector("#groupMembersBar");
  const groupMembersButton = document.querySelector("#groupMembersButton");
  const groupLeaveButton = document.querySelector("#groupLeaveButton");
  const jamInChatButton = document.querySelector("#jamInChatButton");
  const exportChatButton = document.querySelector("#exportChatButton");
  let exportChatBusy = false;
  // Disappearing messages (MESSAGES.disappearing): plain-text timer
  // options in thread settings, shared by everyone in the chat.
  // State comes from the conversation row on each thread load, so a
  // timer set by the other person shows here too.
  const disappearingButtons = [];
  let disappearingSeconds = null;
  let disappearingFor = null;
  let disappearingBusy = false;
  let disappearingExpiryTimer = null;
  const syncDisappearingControls = () => {
    const on = messageFeatures.disappearing !== false;
    for (const { button, option } of disappearingButtons) {
      const active = disappearingFor === currentId
        && (disappearingSeconds ?? null) === option.seconds;
      button.textContent = MESSAGES.disappearing.labels.option
        .replace("{label}", option.label) + (active ? " \u2713" : "");
      button.setAttribute("aria-pressed", String(active));
      // Off stays reachable while a timer is set, even if Admin
      // turned the feature off, so it can always be turned off.
      button.hidden = !on && !(option.seconds === null
        && disappearingFor === currentId && disappearingSeconds);
      button.disabled = !currentId || disappearingBusy || active;
    }
  };
  const setDisappearingTimer = async (option) => {
    if (!currentId || disappearingBusy) return;
    const conversationId = currentId;
    disappearingBusy = true;
    syncDisappearingControls();
    const { data, error } = await supabase.rpc(
      RPCS.setDisappearingTimer,
      { p_conversation_id: conversationId, p_seconds: option.seconds });
    disappearingBusy = false;
    if (error || !data || !("seconds" in data)) {
      status.textContent = MESSAGES.disappearing.labels.failed;
      syncDisappearingControls();
      return;
    }
    if (currentId === conversationId) {
      disappearingSeconds = data.seconds ?? null;
      disappearingFor = conversationId;
    }
    status.textContent = option.seconds
      ? MESSAGES.disappearing.labels.current
          .replace("{label}", option.label)
      : MESSAGES.disappearing.labels.offNow;
    syncDisappearingControls();
  };
  // Chat wallpaper (MESSAGES.chatWallpaper): existing presets,
  // per person per conversation, plain text in thread settings.
  const chatWallpaperButtons = [];
  let chatWallpaperBusy = false;
  const chatWallpaperOptions = () => [
    { id: null, label: MESSAGES.chatWallpaper.labels.defaultLabel },
    ...WALLPAPER_THEMES.map((theme) => ({ id: theme.id, label: theme.label })),
  ];
  const currentChatWallpaper = () =>
    conversationPreferences.get(currentId)?.chat_wallpaper ?? null;
  const applyChatWallpaper = () => {
    const theme = messageFeatures.chatWallpaper === false
      ? null : currentChatWallpaper();
    if (theme && WALLPAPER_THEMES.some((item) => item.id === theme))
      thread.dataset.chatWallpaper = theme;
    else delete thread.dataset.chatWallpaper;
  };
  const syncChatWallpaperControls = () => {
    const on = messageFeatures.chatWallpaper !== false;
    const current = currentChatWallpaper();
    for (const { button, option } of chatWallpaperButtons) {
      const active = currentId && current === option.id;
      button.textContent = MESSAGES.chatWallpaper.labels.option
        .replace("{label}", option.label) + (active ? " \u2713" : "");
      button.setAttribute("aria-pressed", String(Boolean(active)));
      // Default stays reachable while a wallpaper is set, even if
      // Admin turned the feature off, so it can always be cleared.
      button.hidden = !on && !(option.id === null && current);
      button.disabled = !currentId || chatWallpaperBusy || active;
    }
    applyChatWallpaper();
  };
  const setChatWallpaper = async (option) => {
    if (!currentId || chatWallpaperBusy) return;
    chatWallpaperBusy = true;
    syncChatWallpaperControls();
    const saved = await updateConversationPreference(
      "chat_wallpaper", option.id);
    chatWallpaperBusy = false;
    if (!saved) {
      status.textContent = MESSAGES.chatWallpaper.labels.failed;
    } else {
      status.textContent = option.id
        ? MESSAGES.chatWallpaper.labels.saved
            .replace("{label}", option.label)
        : MESSAGES.chatWallpaper.labels.cleared;
      try {
        await supabase.rpc(RPCS.recordMessageChatWallpaper);
      } catch { /* counter only */ }
    }
    syncChatWallpaperControls();
  };
  const attachmentInput = document.querySelector("#messageAttachment");
  const attachmentName = document.querySelector("#attachmentName");
  let renderedConversationId = null;
  let sendInProgress = false;
  let canSendMessages = false;
  const resizeComposer = () => {
    body.style.height = "auto";
    const maxHeight = MESSAGES.composerMaxHeightPx;
    body.style.height = `${Math.min(body.scrollHeight, maxHeight)}px`;
    body.style.overflowY = body.scrollHeight > maxHeight ? "auto" : "hidden";
  };
  let session = (await supabase.auth.getSession()).data?.session ?? null;
  let currentId = new URLSearchParams(location.search).get("c");
  let conversations = [];
  let peerStatuses = new Map();
  let conversationPreferences = new Map();
  let selectedAttachments = [];
  let attachmentPreviewUrls = [];
  let replyToId = null;
  let messagePageSize = MESSAGES.defaults.historyPageSize;
  let oldestLoadedAt = null;
  let oldestLoadedId = null;
  let hasOlderMessages = false;
  let loadingOlder = false;
  let messageRetentionDays = MESSAGES.defaults.retentionDays;
  let messageEditWindowMinutes = MESSAGES.defaults.editWindowMinutes;
  let attachmentUrlTtlSeconds = MESSAGES.defaults.attachmentUrlTtlSeconds;
  let maxAttachmentCount = MESSAGES.defaults.maxAttachments;
  let messageFeatures = {};
  let messageCalls = null;
  // Reactions keyed by message id; pins for the open conversation
  // only. Both refresh from realtime events for the other person.
  let messageReactions = new Map();
  let pinnedMessages = [];
  // Search-in-chat matches (message ids, oldest first) for the open
  // conversation only; the query text itself is never stored.
  let threadSearchMatches = [];
  let threadSearchIndex = -1;
  let threadSearchCountedKey = "";
  let threadSearchSeq = 0;
  // Own starred messages only (newest first) + a pending jump when
  // opening another conversation from the Starred list.
  let starredMessages = [];
  let starredOpen = false;
  // Own saved-reply templates only (MESSAGES.savedReplies).
  let savedReplies = [];
  let savedRepliesOpen = false;
  let savedReplyBusy = false;
  // Scheduled messages (MESSAGES.scheduled): own pending rows,
  // plain-text toggle + panel above the composer (created here,
  // saved-replies pattern). Sends when due while the site is open.
  let scheduledMessages = [];
  let scheduledOpen = false;
  let scheduledBusy = false;
  let scheduledSendBusy = false;
  const scheduledToggle = document.createElement("button");
  scheduledToggle.type = "button";
  scheduledToggle.className = "starred-toggle";
  scheduledToggle.setAttribute("aria-expanded", "false");
  scheduledToggle.hidden = true;
  const scheduledPanel = document.createElement("div");
  scheduledPanel.className = "pinned-bar";
  scheduledPanel.hidden = true;
  scheduledPanel.setAttribute("aria-label", MESSAGES.scheduled.labels.toggle);
  savedRepliesPanel?.after(scheduledToggle, scheduledPanel);
  // Group chats share the direct thread; members of the open group
  // drive sender/@username labels, presence and the members panel.
  let groupMembers = [];
  let groupMembersFor = null;
  let groupPanelOpen = false;
  let groupAdminState = { description: "", myRole: "member", enabled: true };
  let jamInChatBusy = false;
  const linkPreviewShownKeys = new Set();
  const isGroup = (conversation) => conversation?.kind === "group";
  const conversationLabel = (conversation) => (isGroup(conversation)
    ? (conversation.group_name || conversation.display_name || MESSAGES.groups.labels.newGroup)
    : identityLabel(conversation));
  const memberLabel = (userId) => {
    if (userId === session?.user?.id) return MESSAGES.labels.pinnedByYou;
    const member = groupMembers.find((item) => item.user_id === userId);
    if (member?.username) return `@${member.username}`;
    return identityLabel(conversations.find((item) => item.conversation_id === currentId));
  };

  // Unread summary digest (MESSAGES.unreadDigest): own unread
  // chats grouped Direct / Groups / Muted above the list, plain
  // text, tap a row to open that chat. Archived left out.
  const DIGEST = MESSAGES.unreadDigest;
  const digestPanel = document.createElement("div");
  digestPanel.className = "unread-digest";
  digestPanel.hidden = true;
  digestPanel.setAttribute("aria-label", DIGEST.labels.title);
  list.before(digestPanel);
  let digestCounted = false;
  const renderUnreadDigest = () => {
    const unread = conversations
      .map((conversation) => ({
        conversation,
        count: Number(conversation.unread_count) || 0,
        preference: conversationPreferences.get(conversation.conversation_id) || {},
      }))
      .filter((item) => item.count > 0 && !item.preference.is_archived)
      .sort((a, b) => b.count - a.count);
    if (messageFeatures.unreadDigest === false || !unread.length) {
      digestPanel.hidden = true;
      digestPanel.replaceChildren();
      return;
    }
    const total = unread.reduce((sum, item) => sum + item.count, 0);
    const groups = [
      [DIGEST.labels.directGroup, unread.filter((item) =>
        !isGroup(item.conversation) && !isEffectivelyMuted(item.preference))],
      [DIGEST.labels.groupsGroup, unread.filter((item) =>
        isGroup(item.conversation) && !isEffectivelyMuted(item.preference))],
      [DIGEST.labels.mutedGroup, unread.filter((item) =>
        isEffectivelyMuted(item.preference))],
    ].filter(([, items]) => items.length);
    const title = document.createElement("p");
    title.className = "unread-digest-title";
    title.textContent = `${DIGEST.labels.title} \u00b7 ${(unread.length === 1
      ? DIGEST.labels.summaryOneChat : DIGEST.labels.summary)
      .replace("{total}", String(total))
      .replace("{chats}", String(unread.length))}`;
    const nodes = [title];
    for (const [groupLabel, items] of groups) {
      const heading = document.createElement("p");
      heading.className = "unread-digest-group";
      heading.textContent = groupLabel;
      nodes.push(heading);
      for (const item of items) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "unread-digest-row";
        const name = conversationLabel(item.conversation);
        const head = (item.count === 1 ? DIGEST.labels.rowOne
          : DIGEST.labels.row).replace("{name}", name)
          .replace("{count}", String(item.count));
        const preview = String(item.conversation.last_message || "")
          .slice(0, DIGEST.previewMaxChars);
        row.textContent = preview ? `${head} \u2014 ${preview}` : head;
        row.addEventListener("click", () => {
          list.querySelector(
            `[data-conversation-id="${CSS.escape(item.conversation.conversation_id)}"] .conversation-open`)
            ?.click();
        });
        nodes.push(row);
      }
    }
    digestPanel.replaceChildren(...nodes);
    digestPanel.hidden = false;
    // Count-only, once per visit, never who or what.
    if (!digestCounted) {
      digestCounted = true;
      void supabase.rpc(RPCS.recordMessageUnreadDigest)
        .then(() => {}, () => {});
    }
  };
  let pendingStarredJump = null;
  const attachmentDrafts = new Map();
  const signedAttachmentUrls = new Map();
  const preloadedImages = new Map();
  const preloadImage = (url, priority = false) => {
    if (!url) return Promise.resolve();
    if (!preloadedImages.has(url)) {
      const img = new Image(); img.decoding = "async"; if (priority) img.fetchPriority = "high"; img.src = url;
      preloadedImages.set(url, img.decode().catch(() => {}));
    }
    return preloadedImages.get(url);
  };
  const primeAttachmentUrls = async (messages) => {
    const files = messages.flatMap((m) => m.attachments || []);
    const now = Date.now();
    const missing = [...new Set(files.map((f) => f.attachment_path).filter((path) => path && !(signedAttachmentUrls.get(path)?.expiresAt > now + MESSAGES.signedUrlRefreshMarginMs)))];
    if (missing.length) {
      const { data } = await supabase.storage.from(BUCKETS.directMessageAttachments).createSignedUrls(missing, attachmentUrlTtlSeconds);
      (data || []).forEach((item, i) => { if (item?.signedUrl) signedAttachmentUrls.set(item.path || missing[i], { url: item.signedUrl, expiresAt: now + attachmentUrlTtlSeconds * 1000 }); });
    }
    // Decode before the thread paints so photos arrive WITH the messages,
    // capped so a slow photo never holds the whole conversation hostage.
    const imageFiles = files.filter((f) => f.attachment_type?.startsWith("image/"));
    const decodes = imageFiles.map((f, i) => preloadImage(signedAttachmentUrls.get(f.attachment_path)?.url, i >= imageFiles.length - 8));
    await Promise.race([Promise.allSettled(decodes), new Promise((resolve) => setTimeout(resolve, MESSAGES.photoDecodeWaitMs))]);
  };
  // Drafts (MESSAGES.drafts): unsent text per conversation on this
  // device only, direct + group; restored on reopen/switch, cleared
  // on send. Admin toggle off stops saving/restoring. Only a count
  // is recorded server-side, once per chat per visit, never text.
  const countedDrafts = new Set();
  const draftStorageKey = (conversationId) => `${STORAGE_KEYS.messageDraftPrefix}:${session?.user?.id || ""}:${conversationId}`;
  const saveConversationDraft = (conversationId = currentId) => {
    if (!conversationId || !session || messageFeatures.drafts === false) return;
    const draft = body.value;
    if (draft.trim() && !countedDrafts.has(conversationId)) {
      countedDrafts.add(conversationId);
      void supabase.rpc(RPCS.recordMessageDraftSaved);
    }
    if (selectedAttachments.length) attachmentDrafts.set(conversationId, [...selectedAttachments]);
    else attachmentDrafts.delete(conversationId);
    try {
      if (draft) localStorage.setItem(draftStorageKey(conversationId), draft);
      else localStorage.removeItem(draftStorageKey(conversationId));
    } catch (error) { console.warn("Message draft could not be saved.", error); }
  };
  const restoreConversationDraft = (conversationId) => {
    if (!conversationId || !session) return;
    if (messageFeatures.drafts === false) {
      body.value = ""; selectedAttachments = [];
      resizeComposer(); renderAttachmentChips(); updateComposerState(); return;
    }
    try { body.value = localStorage.getItem(draftStorageKey(conversationId)) || ""; }
    catch (error) { body.value = ""; console.warn("Message draft could not be restored.", error); }
    selectedAttachments = [...(attachmentDrafts.get(conversationId) || [])];
    resizeComposer();
    renderAttachmentChips();
    updateComposerState();
  };
  const discardConversationDraft = (conversationId = currentId) => {
    if (!conversationId || !session) return;
    attachmentDrafts.delete(conversationId);
    try { localStorage.removeItem(draftStorageKey(conversationId)); }
    catch (error) { console.warn("Message draft could not be cleared.", error); }
  };
  const syncOlderButtonVisibility = () => {
    if (olderButton) olderButton.hidden = !hasOlderMessages || thread.scrollTop > 24;
  };
  const updateComposerState = () => {
    const hasConversation = Boolean(currentId);
    body.disabled = !hasConversation || !canSendMessages;
    if (attachmentInput) attachmentInput.disabled = !hasConversation || !canSendMessages || sendInProgress || messageFeatures.attachments === false;
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = !hasConversation || !canSendMessages || sendInProgress || (!body.value.trim() && !selectedAttachments.length);
    if (jamInChatButton) jamInChatButton.disabled = !hasConversation || jamInChatBusy;
    if (exportChatButton) exportChatButton.disabled = !hasConversation || exportChatBusy;
  };
  const photoViewer = document.createElement("dialog");
  photoViewer.className = "photo-viewer";
  photoViewer.setAttribute("aria-label", "Photo viewer");
  photoViewer.innerHTML = `<div class="photo-viewer-toolbar"><span class="photo-viewer-count" aria-live="polite"></span><button type="button" data-photo-close aria-label="Close photo viewer">×</button></div><button type="button" class="photo-viewer-nav photo-viewer-prev" data-photo-prev aria-label="Previous photo">‹</button><div class="photo-viewer-stage"><img alt="" draggable="false"></div><button type="button" class="photo-viewer-nav photo-viewer-next" data-photo-next aria-label="Next photo">›</button>`;
  document.body.append(photoViewer);
  const photoViewerImage = photoViewer.querySelector(".photo-viewer-stage img");
  const photoViewerCount = photoViewer.querySelector(".photo-viewer-count");
  const photoViewerPrevious = photoViewer.querySelector("[data-photo-prev]");
  const photoViewerNext = photoViewer.querySelector("[data-photo-next]");
  let photoGallery = [];
  let photoGalleryIndex = 0;
  let photoScale = 1;
  let photoOffsetX = 0;
  let photoOffsetY = 0;
  let photoPointers = new Map();
  let photoPinchStart = null;
  let photoDragStart = null;
  const applyPhotoTransform = () => {
    photoViewerImage.style.transform = `translate(${photoOffsetX}px,${photoOffsetY}px) scale(${photoScale})`;
  };
  const showPhotoAt = (index) => {
    if (!photoGallery.length) return;
    photoGalleryIndex = (index + photoGallery.length) % photoGallery.length;
    const image = photoGallery[photoGalleryIndex];
    photoViewerImage.src = image.currentSrc || image.src;
    photoViewerImage.alt = image.alt || "Attached photo";
    photoViewerCount.textContent = `${photoGalleryIndex + 1} / ${photoGallery.length}`;
    photoViewerPrevious.hidden = photoGallery.length < 2;
    photoViewerNext.hidden = photoGallery.length < 2;
    photoScale = 1; photoOffsetX = 0; photoOffsetY = 0; applyPhotoTransform();
  };
  const openPhotoViewer = (image) => {
    photoGallery = [...thread.querySelectorAll(".message-attachment.is-image-attachment img")];
    photoGalleryIndex = photoGallery.indexOf(image);
    if (photoGalleryIndex < 0) return;
    photoPointers.clear(); photoPinchStart = null; photoDragStart = null;
    showPhotoAt(photoGalleryIndex);
    if (!photoViewer.open) photoViewer.showModal();
  };
  // Media gallery (MESSAGES.mediaGallery): photos/files shared in
  // the open conversation, newest first, participants only (RPC
  // checks access). Plain-text menu button + pinned-bar panel;
  // thumbnails open the photo viewer above.
  const MG = MESSAGES.mediaGallery ?? {};
  const MGL = MG.labels ?? {};
  let mediaGalleryOpen = false, mediaGalleryItems = [], mediaGalleryFor = null;
  let mediaGalleryShown = MG.pageSize ?? 24, mediaGalleryBusy = false, mediaGalleryState = "idle";
  const MGF = MG.filter ?? {};
  let mediaGalleryFilter = MGF.defaultId ?? "all";
  // Pure filter (unit-tested by extraction): photos are image
  // attachments, everything else is a file; "all" keeps both.
  function mediaGalleryFiltered(items, filterId) {
    if (filterId === "photos") return items.filter(
      (item) => item.attachment_type?.startsWith("image/"));
    if (filterId === "files") return items.filter(
      (item) => !item.attachment_type?.startsWith("image/"));
    return items;
  }
  const mediaGalleryButton = document.createElement("button");
  mediaGalleryButton.type = "button";
  mediaGalleryButton.setAttribute("role", "menuitem");
  mediaGalleryButton.hidden = true;
  mediaGalleryButton.disabled = true;
  const mediaGalleryPanel = document.createElement("div");
  mediaGalleryPanel.className = "pinned-bar media-gallery";
  mediaGalleryPanel.hidden = true;
  mediaGalleryPanel.setAttribute("aria-label", MGL.title ?? "");
  if (exportChatButton) exportChatButton.before(mediaGalleryButton);
  else if (settingsMenu) settingsMenu.append(mediaGalleryButton);
  if (pinnedBar) pinnedBar.before(mediaGalleryPanel);
  else thread.before(mediaGalleryPanel);
  const syncMediaGallery = () => {
    const on = messageFeatures.mediaGallery !== false;
    mediaGalleryButton.textContent = MGL.button ?? "";
    mediaGalleryButton.hidden = !on;
    mediaGalleryButton.disabled = !currentId || mediaGalleryBusy;
    if (!on || !currentId || mediaGalleryFor !== currentId) {
      if (mediaGalleryFor !== currentId) { mediaGalleryOpen = false; mediaGalleryItems = []; mediaGalleryState = "idle"; mediaGalleryFilter = MGF.defaultId ?? "all"; }
    }
    mediaGalleryPanel.hidden = !on || !mediaGalleryOpen || !currentId;
    if (!mediaGalleryPanel.hidden) renderMediaGallery();
  };
  const renderMediaGallery = () => {
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = MGL.title ?? "";
    const note = document.createElement("p");
    note.className = "starred-empty";
    if (mediaGalleryState === "loading") note.textContent = MGL.loading ?? "";
    else if (mediaGalleryState === "failed") note.textContent = MGL.failed ?? "";
    const filterOn = messageFeatures.mediaGalleryFilter !== false;
    const visibleItems = filterOn
      ? mediaGalleryFiltered(mediaGalleryItems, mediaGalleryFilter)
      : mediaGalleryItems;
    if (mediaGalleryState === "ready" && !visibleItems.length) {
      note.textContent = mediaGalleryFilter === "photos"
        ? (MGF.emptyPhotos ?? MGL.empty ?? "")
        : mediaGalleryFilter === "files"
          ? (MGF.emptyFiles ?? MGL.empty ?? "")
          : (MGL.empty ?? "");
    } else if (mediaGalleryState === "ready") {
      note.textContent = (MGL.count ?? "")
        .replace("{count}", String(visibleItems.length));
    }
    const grid = document.createElement("div");
    grid.className = "media-gallery-grid";
    for (const item of visibleItems.slice(0, mediaGalleryShown)) {
      const url = signedAttachmentUrls.get(item.attachment_path)?.url;
      if (item.attachment_type?.startsWith("image/") && url) {
        const thumb = document.createElement("button");
        thumb.type = "button";
        thumb.className = "media-gallery-thumb";
        thumb.setAttribute("aria-label", item.attachment_name || MGL.photoAlt || "");
        const img = document.createElement("img");
        img.src = url; img.alt = item.attachment_name || MGL.photoAlt || "";
        img.loading = "lazy"; img.decoding = "async";
        thumb.append(img);
        thumb.addEventListener("click", () => {
          photoGallery = [...mediaGalleryPanel.querySelectorAll(".media-gallery-thumb img")];
          photoGalleryIndex = photoGallery.indexOf(img);
          if (photoGalleryIndex < 0) return;
          photoPointers.clear(); photoPinchStart = null; photoDragStart = null;
          showPhotoAt(photoGalleryIndex);
          if (!photoViewer.open) photoViewer.showModal();
        });
        grid.append(thumb);
      } else if (url) {
        const row = document.createElement("a");
        row.className = "media-gallery-file";
        row.href = url; row.target = "_blank"; row.rel = "noopener noreferrer";
        row.textContent = (MGL.fileLine ?? "{name}")
          .replace("{name}", item.attachment_name || "")
          .replace("{date}", item.created_at
            ? new Date(item.created_at).toLocaleDateString("en-IN",
              { day: "numeric", month: "short", year: "numeric" }) : "");
        grid.append(row);
      }
    }
    const children = [label, note];
    if (filterOn && mediaGalleryState === "ready"
        && Array.isArray(MGF.options)) {
      const filterRow = document.createElement("p");
      filterRow.className = "starred-empty";
      for (const option of MGF.options) {
        const pick = document.createElement("button");
        pick.type = "button"; pick.className = "starred-toggle";
        pick.textContent = option.label
          + (option.id === mediaGalleryFilter
            ? (MGF.activeSuffix ?? "") : "");
        pick.setAttribute("aria-pressed",
          String(option.id === mediaGalleryFilter));
        pick.addEventListener("click", () => {
          if (mediaGalleryFilter === option.id) return;
          mediaGalleryFilter = option.id;
          mediaGalleryShown = MG.pageSize ?? 24;
          void supabase.rpc(RPCS.recordMediaGalleryFilter,
            { p_filter: option.id });
          renderMediaGallery();
        });
        filterRow.append(pick);
      }
      children.push(filterRow);
    }
    children.push(grid);
    if (mediaGalleryShown < visibleItems.length) {
      const more = document.createElement("button");
      more.type = "button"; more.className = "starred-toggle";
      more.textContent = MGL.loadMore ?? "";
      more.addEventListener("click", () => {
        mediaGalleryShown += MG.pageSize ?? 24; renderMediaGallery();
      });
      children.push(more);
    }
    mediaGalleryPanel.replaceChildren(...children);
  };
  const openMediaGallery = async () => {
    if (!currentId || mediaGalleryBusy) return;
    const conversationId = currentId;
    mediaGalleryOpen = true; mediaGalleryFor = conversationId;
    mediaGalleryShown = MG.pageSize ?? 24;
    mediaGalleryState = "loading"; mediaGalleryBusy = true;
    syncMediaGallery();
    const { data, error } = await supabase.rpc(RPCS.conversationMediaGallery,
      { p_conversation_id: conversationId });
    mediaGalleryBusy = false;
    if (currentId !== conversationId) return;
    if (error || !data || data.enabled === false) {
      mediaGalleryState = "failed"; mediaGalleryItems = [];
      if (data?.enabled === false) messageFeatures.mediaGallery = false;
    } else {
      mediaGalleryItems = Array.isArray(data.items) ? data.items : [];
      await primeAttachmentUrls([{ attachments: mediaGalleryItems }]);
      mediaGalleryState = "ready";
    }
    syncMediaGallery();
  };
  mediaGalleryButton.addEventListener("click", () => {
    closeSettingsMenu();
    if (mediaGalleryOpen && mediaGalleryFor === currentId) {
      mediaGalleryOpen = false; syncMediaGallery(); return;
    }
    void openMediaGallery();
  });

  // Chat activity summary (MESSAGES.chatActivity): own per-chat
  // stats from the thread settings menu, participants only (RPC
  // checks access). Plain-text pinned-bar panel like the media
  // gallery; only views are counted, never which chat.
  const CA = MESSAGES.chatActivity ?? {};
  const CAL = CA.labels ?? {};
  let chatActivityOpen = false, chatActivityFor = null;
  let chatActivityBusy = false, chatActivityState = "idle";
  let chatActivityData = null;
  // Pure line builder (unit-tested by extraction): stats object
  // + labels + date formatter -> plain-text lines, empty when
  // the chat has no messages yet.
  function buildChatActivityLines(data, labels, recentDays, fmtDate) {
    const total = Number(data?.total) || 0;
    if (!total) return [];
    const fill = (template, values) => Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`{${key}}`, value),
      template ?? "");
    const lines = [
      fill(labels.totalLine, { total }),
      fill(labels.mineLine, { mine: Number(data.mine) || 0,
        others: Number(data.others) || 0 }),
      fill(labels.todayLine, { today: Number(data.today) || 0,
        recent: Number(data.recent) || 0, days: recentDays }),
      fill(labels.mediaLine, { media: Number(data.media) || 0,
        reactions: Number(data.reactions) || 0 }),
      fill(labels.daysLine, { activeDays: Number(data.activeDays) || 0,
        senders: Number(data.senders) || 0 }),
    ];
    if (data.firstAt) lines.push(fill(labels.firstLine,
      { date: fmtDate(data.firstAt) }));
    if (data.lastAt) lines.push(fill(labels.lastLine,
      { date: fmtDate(data.lastAt) }));
    if (data.busiestDay && Number(data.busiestCount) > 0) {
      lines.push(fill(labels.busiestLine,
        { date: fmtDate(data.busiestDay),
          count: Number(data.busiestCount) }));
    }
    return lines;
  }
  const chatActivityButton = document.createElement("button");
  chatActivityButton.type = "button";
  chatActivityButton.setAttribute("role", "menuitem");
  chatActivityButton.hidden = true;
  chatActivityButton.disabled = true;
  const chatActivityPanel = document.createElement("div");
  chatActivityPanel.className = "pinned-bar";
  chatActivityPanel.hidden = true;
  chatActivityPanel.setAttribute("aria-label", CAL.title ?? "");
  mediaGalleryButton.after(chatActivityButton);
  mediaGalleryPanel.after(chatActivityPanel);
  const renderChatActivity = () => {
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = CAL.title ?? "";
    const nodes = [label];
    const note = (text) => {
      const p = document.createElement("p");
      p.className = "starred-empty"; p.textContent = text;
      return p;
    };
    if (chatActivityState === "loading") nodes.push(note(CAL.loading ?? ""));
    else if (chatActivityState === "failed") nodes.push(note(CAL.failed ?? ""));
    else if (chatActivityState === "ready") {
      const fmtDate = (value) => new Date(value).toLocaleDateString(
        "en-IN", { timeZone: "Asia/Kolkata", day: "numeric",
          month: "short", year: "numeric" });
      const lines = buildChatActivityLines(chatActivityData, CAL,
        CA.recentDays ?? 7, fmtDate);
      nodes.push(note(CAL.intro ?? ""));
      if (!lines.length) nodes.push(note(CAL.empty ?? ""));
      for (const line of lines) nodes.push(note(line));
      // Copy chat activity (MESSAGES.chatActivity.copy): the
      // same lines, clipboard only, count-only recording.
      const copyCfg = CA.copy ?? {};
      if (lines.length && messageFeatures.chatActivityCopy !== false) {
        const copyButton = document.createElement("button");
        copyButton.type = "button";
        copyButton.className = "starred-toggle";
        copyButton.textContent = copyCfg.label ?? "";
        copyButton.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(
              [copyCfg.heading ?? CAL.title ?? "", ...lines].join("\n"));
          } catch {
            copyButton.textContent = copyCfg.failedLabel ?? "";
            return;
          }
          copyButton.textContent = copyCfg.copiedLabel ?? "";
          setTimeout(() => {
            copyButton.textContent = copyCfg.label ?? "";
          }, Number(copyCfg.feedbackMs) || 2500);
          void supabase.rpc(RPCS.recordMessageChatActivityCopy)
            .then(() => {}, () => {});
        });
        nodes.push(copyButton);
      }
    }
    chatActivityPanel.replaceChildren(...nodes);
  };
  const syncChatActivity = () => {
    const on = messageFeatures.chatActivity !== false;
    chatActivityButton.textContent = CAL.button ?? "";
    chatActivityButton.hidden = !on;
    chatActivityButton.disabled = !currentId || chatActivityBusy;
    if (chatActivityFor !== currentId) {
      chatActivityOpen = false; chatActivityData = null;
      chatActivityState = "idle";
    }
    chatActivityPanel.hidden = !on || !chatActivityOpen || !currentId;
    if (!chatActivityPanel.hidden) renderChatActivity();
  };
  const openChatActivity = async () => {
    if (!currentId || chatActivityBusy) return;
    const conversationId = currentId;
    chatActivityOpen = true; chatActivityFor = conversationId;
    chatActivityState = "loading"; chatActivityBusy = true;
    syncChatActivity();
    const { data, error } = await supabase.rpc(
      RPCS.myMessageChatActivity,
      { p_conversation_id: conversationId });
    chatActivityBusy = false;
    if (currentId !== conversationId) return;
    if (error || !data || data.enabled === false) {
      chatActivityState = "failed"; chatActivityData = null;
      if (data?.enabled === false) messageFeatures.chatActivity = false;
    } else {
      chatActivityData = data; chatActivityState = "ready";
    }
    syncChatActivity();
  };
  chatActivityButton.addEventListener("click", () => {
    closeSettingsMenu();
    if (chatActivityOpen && chatActivityFor === currentId) {
      chatActivityOpen = false; syncChatActivity(); return;
    }
    void openChatActivity();
  });
  // Thread info (MESSAGES.threadInfo): plain panel in the open
  // conversation (direct + group) from thread settings,
  // participants only (RPC checks access). Reuses existing
  // data: members @username + online, media count/gallery,
  // pinned, Jam rooms from this chat, calls, own mute/archive
  // state, group name/admins, leave group. Only views and
  // members shown are counted, never which chat.
  const TI = MESSAGES.threadInfo ?? {};
  const TIL = TI.labels ?? {};
  let threadInfoOpen = false, threadInfoFor = null;
  let threadInfoBusy = false, threadInfoState = "idle";
  let threadInfoData = null;
  let threadInfoOnline = new Set();
  // Pure summary builder (unit-tested by extraction): thread
  // info data + labels + formatters + online ids -> plain-text
  // lines for the panel summary and the copy button.
  function buildThreadInfoLines(data, labels, fmtDate, fmtDateTime, onlineIds) {
    if (!data || data.enabled === false) return [];
    const fill = (template, values) => Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`{${key}}`, value),
      template ?? "");
    const members = Array.isArray(data.members) ? data.members : [];
    const pinned = Array.isArray(data.pinned) ? data.pinned : [];
    const jamRooms = Array.isArray(data.jamRooms) ? data.jamRooms : [];
    const calls = Array.isArray(data.calls) ? data.calls : [];
    const lines = [];
    if (data.kind === "group") {
      lines.push(fill(labels.groupLine, { name: data.groupName || "" }));
      if (data.description) lines.push(fill(labels.descriptionLine,
        { description: data.description }));
    } else {
      const peer = members.find((member) => !member.isMe);
      lines.push(fill(labels.directLine,
        { username: peer?.username || "" }));
    }
    if (data.createdAt) lines.push(fill(labels.startedLine,
      { date: fmtDate(data.createdAt) }));
    lines.push(fill(labels.membersTitle, { count: members.length }));
    for (const member of members) {
      const role = data.kind === "group" && member.role
        && member.role !== "member" ? ` · ${member.role}` : "";
      const online = onlineIds?.has(member.userId)
        ? labels.online : labels.offline;
      lines.push(`${fill(labels.memberLine,
        { username: member.username || "" })}${member.isMe
        ? labels.youSuffix ?? "" : ""}${role} · ${online}`);
    }
    const admins = members.filter((member) =>
      member.role === "creator" || member.role === "admin");
    if (data.kind === "group" && admins.length) {
      lines.push(fill(labels.adminsLine, { names: admins
        .map((member) => `@${member.username}`).join(", ") }));
    }
    lines.push(Number(data.mediaCount) > 0
      ? fill(labels.mediaLine, { count: Number(data.mediaCount) })
      : labels.mediaEmpty ?? "");
    lines.push(fill(labels.pinnedTitle, { count: pinned.length }));
    if (!pinned.length) lines.push(labels.pinnedEmpty ?? "");
    for (const pin of pinned) {
      lines.push(fill(labels.pinnedLine, {
        username: pin.senderUsername || "",
        text: String(pin.body || "").slice(0, 120),
      }));
    }
    lines.push(fill(labels.jamTitle, { count: jamRooms.length }));
    if (!jamRooms.length) lines.push(labels.jamEmpty ?? "");
    for (const room of jamRooms) {
      lines.push(`${fill(labels.jamLine, {
        code: room.code || "",
        username: room.hostUsername || "",
        date: room.createdAt ? fmtDate(room.createdAt) : "",
      })} · ${room.live ? labels.jamLive : labels.jamEnded}`);
    }
    lines.push(fill(labels.callsTitle, { count: calls.length }));
    if (!calls.length) lines.push(labels.callsEmpty ?? "");
    for (const call of calls) {
      const kind = labels.callKinds?.[call.kind] || call.kind || "";
      const status = labels.callStatuses?.[call.status]
        || call.status || "";
      lines.push(`${fill(labels.callLine, {
        kind: call.group ? `${kind} ${labels.callGroupSuffix ?? ""}`.trim() : kind,
        status,
        date: fmtDateTime(call.endedAt || call.createdAt),
      })}`);
    }
    const state = data.myState || {};
    lines.push(state.muted
      ? (state.mutedUntil
        ? fill(labels.mutedUntilLine,
          { when: fmtDateTime(state.mutedUntil) })
        : labels.mutedLine ?? "")
      : labels.notMutedLine ?? "");
    lines.push(state.archived
      ? labels.archivedLine ?? "" : labels.notArchivedLine ?? "");
    if (state.pinnedChat) lines.push(labels.pinnedChatLine ?? "");
    return lines.filter(Boolean);
  }
  const threadInfoButton = document.createElement("button");
  threadInfoButton.type = "button";
  threadInfoButton.setAttribute("role", "menuitem");
  threadInfoButton.hidden = true;
  threadInfoButton.disabled = true;
  const threadInfoPanel = document.createElement("div");
  threadInfoPanel.className = "pinned-bar";
  threadInfoPanel.hidden = true;
  threadInfoPanel.setAttribute("aria-label", TIL.title ?? "");
  chatActivityButton.after(threadInfoButton);
  chatActivityPanel.after(threadInfoPanel);
  const renderThreadInfo = () => {
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = TIL.title ?? "";
    const nodes = [label];
    const note = (text) => {
      const p = document.createElement("p");
      p.className = "starred-empty"; p.textContent = text;
      return p;
    };
    if (threadInfoState === "loading") nodes.push(note(TIL.loading ?? ""));
    else if (threadInfoState === "failed") nodes.push(note(TIL.failed ?? ""));
    else if (threadInfoState === "ready" && threadInfoData) {
      const fmtDate = (value) => new Date(value).toLocaleDateString(
        "en-IN", { timeZone: "Asia/Kolkata", day: "numeric",
          month: "short", year: "numeric" });
      const fmtDateTime = (value) => new Date(value).toLocaleString(
        "en-IN", { timeZone: "Asia/Kolkata", day: "numeric",
          month: "short", year: "numeric", hour: "numeric",
          minute: "2-digit" });
      const lines = buildThreadInfoLines(threadInfoData, TIL,
        fmtDate, fmtDateTime, threadInfoOnline);
      nodes.push(note(TIL.intro ?? ""));
      for (const line of lines) nodes.push(note(line));
      const actions = document.createElement("p");
      actions.className = "starred-empty";
      if (Number(threadInfoData.mediaCount) > 0
          && messageFeatures.mediaGallery !== false) {
        const gallery = document.createElement("button");
        gallery.type = "button"; gallery.className = "starred-toggle";
        gallery.textContent = TIL.openGallery ?? "";
        gallery.addEventListener("click", () => {
          threadInfoOpen = false; syncThreadInfo();
          void openMediaGallery();
        });
        actions.append(gallery);
      }
      for (const pin of threadInfoData.pinned || []) {
        const jump = document.createElement("button");
        jump.type = "button"; jump.className = "starred-toggle";
        jump.textContent = (TIL.pinnedLine ?? "")
          .replace("{username}", pin.senderUsername || "")
          .replace("{text}", String(pin.body || "")
            .slice(0, TI.previewMaxChars ?? 120));
        jump.addEventListener("click", () => {
          void jumpToPinnedMessage(pin.messageId);
        });
        actions.append(jump);
      }
      for (const room of threadInfoData.jamRooms || []) {
        if (!room.live || !room.code) continue;
        const join = document.createElement("a");
        join.className = "starred-toggle";
        join.href = LISTENING.jamInChat.joinPath
          .replace("{code}", room.code);
        join.textContent = `${TIL.joinJam ?? ""} · ${room.code}`;
        actions.append(join);
      }
      if (threadInfoData.kind === "group") {
        const leave = document.createElement("button");
        leave.type = "button"; leave.className = "starred-toggle";
        leave.textContent = TIL.leaveGroup ?? "";
        leave.addEventListener("click", () => {
          threadInfoOpen = false; syncThreadInfo();
          void leaveCurrentGroup();
        });
        actions.append(leave);
      }
      // Copy thread info summary (MESSAGES.threadInfo.copy):
      // the same lines, clipboard only, count-only recording.
      const copyCfg = TI.copy ?? {};
      if (lines.length && messageFeatures.threadInfoCopy !== false) {
        const copyButton = document.createElement("button");
        copyButton.type = "button";
        copyButton.className = "starred-toggle";
        copyButton.textContent = copyCfg.label ?? "";
        copyButton.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(
              [copyCfg.heading ?? TIL.title ?? "", ...lines].join("\n"));
          } catch {
            copyButton.textContent = copyCfg.failedLabel ?? "";
            return;
          }
          copyButton.textContent = copyCfg.copiedLabel ?? "";
          setTimeout(() => {
            copyButton.textContent = copyCfg.label ?? "";
          }, Number(copyCfg.feedbackMs) || 2500);
          void supabase.rpc(RPCS.recordMessageThreadInfoCopy)
            .then(() => {}, () => {});
        });
        actions.append(copyButton);
      }
      if (actions.childNodes.length) nodes.push(actions);
    }
    threadInfoPanel.replaceChildren(...nodes);
  };
  const syncThreadInfo = () => {
    const on = messageFeatures.threadInfo !== false;
    threadInfoButton.textContent = TIL.button ?? "";
    threadInfoButton.hidden = !on;
    threadInfoButton.disabled = !currentId || threadInfoBusy;
    if (threadInfoFor !== currentId) {
      threadInfoOpen = false; threadInfoData = null;
      threadInfoState = "idle"; threadInfoOnline = new Set();
    }
    threadInfoPanel.hidden = !on || !threadInfoOpen || !currentId;
    if (!threadInfoPanel.hidden) renderThreadInfo();
  };
  const openThreadInfo = async () => {
    if (!currentId || threadInfoBusy) return;
    const conversationId = currentId;
    threadInfoOpen = true; threadInfoFor = conversationId;
    threadInfoState = "loading"; threadInfoBusy = true;
    syncThreadInfo();
    const { data, error } = await supabase.rpc(
      RPCS.messageThreadInfo,
      { p_conversation_id: conversationId });
    threadInfoBusy = false;
    if (currentId !== conversationId) return;
    if (error || !data || data.enabled === false) {
      threadInfoState = "failed"; threadInfoData = null;
      if (data?.enabled === false) messageFeatures.threadInfo = false;
    } else {
      threadInfoData = data; threadInfoState = "ready";
      const ids = (data.members || []).map((member) => member.userId)
        .filter(Boolean);
      const presence = await fetchPresence(supabase, ids)
        .catch(() => null);
      if (currentId !== conversationId) return;
      threadInfoOnline = new Set(ids.filter((id) =>
        isPresenceOnline(presence?.get(id))));
      if (session?.user?.id) threadInfoOnline.add(session.user.id);
    }
    syncThreadInfo();
  };
  threadInfoButton.addEventListener("click", () => {
    closeSettingsMenu();
    if (threadInfoOpen && threadInfoFor === currentId) {
      threadInfoOpen = false; syncThreadInfo(); return;
    }
    void openThreadInfo();
  });

  // Shared list (MESSAGES.sharedList): one checklist on the
  // open conversation; every participant adds, checks,
  // unchecks and deletes, live via realtime, with who added
  // each item by @username. Plain-text menu button + pinned-
  // bar panel like the media gallery; RPCs check access.
  const SL = MESSAGES.sharedList ?? {};
  const SLL = SL.labels ?? {};
  let sharedListOpen = false, sharedListFor = null;
  let sharedListBusy = false, sharedListState = "idle";
  let sharedListItems = [], sharedListDraft = "";
  let sharedListNote = "";
  // Pure helpers (unit-tested by extraction): open items
  // first in the order added, done items after; summary line.
  function sortSharedListItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      Number(Boolean(a.isDone)) - Number(Boolean(b.isDone))
      || String(a.createdAt ?? "").localeCompare(
        String(b.createdAt ?? "")));
  }
  // Copy shared list (MESSAGES.sharedList.copy): checklist
  // as plain text, clipboard only. Pure (unit-tested by
  // extraction): heading, summary, open items, done items.
  const SLC = SL.copy ?? {};
  let sharedListCopyNote = "";
  function buildSharedListCopyText(items, copyCfg, summaryTemplate) {
    const sorted = sortSharedListItems(items);
    if (!sorted.length) return "";
    const fill = (template, values) => Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
      template ?? "");
    const done = sorted.filter((item) => item.isDone).length;
    const lines = [copyCfg.heading ?? "",
      fill(copyCfg.summary ?? summaryTemplate,
        { done, total: sorted.length })];
    for (const item of sorted) {
      lines.push(fill(item.isDone ? copyCfg.doneItem
        : copyCfg.openItem, { body: item.body ?? "" })
        + (item.addedByUsername
          ? fill(copyCfg.addedBy, { username: item.addedByUsername })
          : ""));
    }
    return lines.join("\n");
  }
  function sharedListSummary(items, template) {
    const total = (items ?? []).length;
    const done = (items ?? []).filter((item) => item.isDone).length;
    return (template ?? "")
      .replace("{done}", String(done))
      .replace("{total}", String(total));
  }
  const sharedListButton = document.createElement("button");
  sharedListButton.type = "button";
  sharedListButton.setAttribute("role", "menuitem");
  sharedListButton.hidden = true;
  sharedListButton.disabled = true;
  const sharedListPanel = document.createElement("div");
  sharedListPanel.className = "pinned-bar";
  sharedListPanel.hidden = true;
  sharedListPanel.setAttribute("aria-label", SLL.title ?? "");
  threadInfoButton.after(sharedListButton);
  threadInfoPanel.after(sharedListPanel);
  const renderSharedList = () => {
    const wasFocused = document.activeElement?.classList
      ?.contains("shared-list-input");
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = SLL.title ?? "";
    const nodes = [label];
    const note = (text) => {
      const el = document.createElement("p");
      el.className = "starred-empty"; el.textContent = text;
      return el;
    };
    if (sharedListState === "loading") {
      nodes.push(note(SLL.loading ?? ""));
      sharedListPanel.replaceChildren(...nodes);
      return;
    }
    if (sharedListState === "failed") {
      nodes.push(note(SLL.failed ?? ""));
      sharedListPanel.replaceChildren(...nodes);
      return;
    }
    nodes.push(note(SLL.intro ?? ""));
    const addRow = document.createElement("div");
    addRow.className = "shared-list-add-row";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "chat-folder-input shared-list-input";
    input.placeholder = SLL.placeholder ?? "";
    input.setAttribute("aria-label", SLL.placeholder ?? "");
    input.maxLength = SL.maxLength ?? 200;
    input.value = sharedListDraft;
    input.disabled = sharedListBusy;
    input.addEventListener("input", () => {
      sharedListDraft = input.value;
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        void addSharedListItem();
      }
    });
    const add = document.createElement("button");
    add.type = "button";
    add.className = "shared-list-add";
    add.textContent = sharedListBusy
      ? (SLL.adding ?? "") : (SLL.add ?? "");
    add.disabled = sharedListBusy;
    add.addEventListener("click", () => void addSharedListItem());
    addRow.append(input, add);
    nodes.push(addRow);
    if (sharedListNote) nodes.push(note(sharedListNote));
    if (!sharedListItems.length) {
      nodes.push(note(SLL.empty ?? ""));
    } else {
      nodes.push(note(sharedListSummary(
        sharedListItems, SLL.summary)));
      if (messageFeatures.sharedListCopy !== false) {
        const copyButton = document.createElement("button");
        copyButton.type = "button";
        copyButton.className = "shared-list-delete";
        copyButton.textContent = SLC.button ?? "";
        copyButton.disabled = sharedListBusy;
        copyButton.addEventListener("click",
          () => void copySharedList());
        nodes.push(copyButton);
        if (sharedListCopyNote) nodes.push(note(sharedListCopyNote));
      }
      for (const item of sortSharedListItems(sharedListItems)) {
        const row = document.createElement("div");
        row.className = "shared-list-item"
          + (item.isDone ? " is-done" : "");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.className = "shared-list-check";
        check.checked = Boolean(item.isDone);
        check.disabled = sharedListBusy;
        check.setAttribute("aria-label", item.body ?? "");
        check.addEventListener("change", () =>
          void setSharedListItemDone(item, check.checked));
        const bodyEl = document.createElement("span");
        bodyEl.className = "shared-list-body";
        bodyEl.textContent = item.body ?? "";
        row.append(check, bodyEl);
        if (item.addedByUsername) {
          const by = document.createElement("span");
          by.className = "shared-list-by";
          by.textContent = (SLL.addedBy ?? "")
            .replace("{username}", item.addedByUsername);
          row.append(by);
        }
        const del = document.createElement("button");
        del.type = "button";
        del.className = "shared-list-delete";
        del.textContent = SLL.deleteLabel ?? "";
        del.disabled = sharedListBusy;
        del.addEventListener("click", () =>
          void deleteSharedListItem(item));
        row.append(del);
        nodes.push(row);
      }
    }
    sharedListPanel.replaceChildren(...nodes);
    if (wasFocused) {
      const next = sharedListPanel.querySelector(
        ".shared-list-input");
      if (next) {
        next.focus();
        next.setSelectionRange(next.value.length,
          next.value.length);
      }
    }
  };
  const syncSharedList = () => {
    const on = messageFeatures.sharedList !== false;
    sharedListButton.textContent = SLL.button ?? "";
    sharedListButton.hidden = !on;
    sharedListButton.disabled = !currentId || sharedListBusy;
    if (sharedListFor !== currentId) {
      sharedListOpen = false; sharedListItems = [];
      sharedListState = "idle"; sharedListDraft = "";
      sharedListNote = ""; sharedListCopyNote = "";
    }
    sharedListPanel.hidden = !on || !sharedListOpen || !currentId;
    if (!sharedListPanel.hidden) renderSharedList();
  };
  const loadSharedList = async (conversationId) => {
    const { data, error } = await supabase.rpc(
      RPCS.myMessageSharedList,
      { p_conversation_id: conversationId });
    if (currentId !== conversationId) return;
    if (error || !data || data.enabled === false) {
      sharedListState = "failed"; sharedListItems = [];
      if (data?.enabled === false) {
        messageFeatures.sharedList = false;
      }
    } else {
      sharedListItems = Array.isArray(data.items) ? data.items : [];
      if (data.copyEnabled === false) {
        messageFeatures.sharedListCopy = false;
      }
      sharedListState = "ready";
    }
  };
  const openSharedList = async () => {
    if (!currentId || sharedListBusy) return;
    const conversationId = currentId;
    sharedListOpen = true; sharedListFor = conversationId;
    sharedListState = "loading"; sharedListBusy = true;
    sharedListNote = "";
    syncSharedList();
    await loadSharedList(conversationId);
    sharedListBusy = false;
    if (currentId === conversationId) syncSharedList();
  };
  // Realtime refresh while the panel is open on this chat.
  const refreshSharedList = async () => {
    if (!sharedListOpen || sharedListFor !== currentId
        || sharedListBusy) return;
    const conversationId = currentId;
    await loadSharedList(conversationId);
    if (currentId === conversationId
        && sharedListFor === conversationId) syncSharedList();
  };
  const addSharedListItem = async () => {
    const bodyText = sharedListDraft.trim()
      .replace(/\s+/g, " ");
    if (!bodyText || !currentId || sharedListBusy) return;
    const conversationId = currentId;
    sharedListBusy = true; sharedListNote = "";
    syncSharedList();
    const { data, error } = await supabase.rpc(
      RPCS.addMessageSharedListItem,
      { p_conversation_id: conversationId, p_body: bodyText });
    sharedListBusy = false;
    if (currentId !== conversationId) return;
    if (error || !data || data.ok === false) {
      if (data?.enabled === false) {
        messageFeatures.sharedList = false;
      }
      sharedListNote = SLL.addFailed ?? "";
    } else {
      sharedListDraft = "";
      if (data.item) {
        sharedListItems = sortSharedListItems(
          [...sharedListItems.filter(
            (item) => item.id !== data.item.id), data.item]);
      }
    }
    syncSharedList();
  };
  const setSharedListItemDone = async (item, done) => {
    if (!currentId || sharedListBusy) return;
    const conversationId = currentId;
    sharedListBusy = true; sharedListNote = "";
    const { data, error } = await supabase.rpc(
      RPCS.setMessageSharedListItemDone,
      { p_item_id: item.id, p_done: done });
    sharedListBusy = false;
    if (currentId !== conversationId) return;
    if (error || !data || data.ok === false) {
      if (data?.enabled === false) {
        messageFeatures.sharedList = false;
      }
      sharedListNote = SLL.updateFailed ?? "";
    } else if (data.item) {
      sharedListItems = sortSharedListItems(
        sharedListItems.map((row) =>
          row.id === data.item.id ? data.item : row));
    }
    syncSharedList();
  };
  const deleteSharedListItem = async (item) => {
    if (!currentId || sharedListBusy) return;
    const conversationId = currentId;
    sharedListBusy = true; sharedListNote = "";
    const { data, error } = await supabase.rpc(
      RPCS.deleteMessageSharedListItem,
      { p_item_id: item.id });
    sharedListBusy = false;
    if (currentId !== conversationId) return;
    if (error || !data || data.ok === false) {
      sharedListNote = SLL.updateFailed ?? "";
    } else {
      sharedListItems = sharedListItems.filter(
        (row) => row.id !== item.id);
    }
    syncSharedList();
  };
  const copySharedList = async () => {
    if (!currentId || sharedListBusy || !sharedListItems.length) return;
    const conversationId = currentId;
    const text = buildSharedListCopyText(
      sharedListItems, SLC, SLL.summary);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      sharedListCopyNote = SLC.failed ?? "";
      if (currentId === conversationId) syncSharedList();
      return;
    }
    sharedListCopyNote = SLC.copied ?? "";
    if (currentId === conversationId) syncSharedList();
    setTimeout(() => {
      if (sharedListCopyNote === (SLC.copied ?? "")) {
        sharedListCopyNote = "";
        if (currentId === conversationId
            && sharedListOpen) syncSharedList();
      }
    }, Number(SLC.feedbackMs) || 2500);
    void supabase.rpc(RPCS.recordMessageCopySharedList, {
      p_conversation_id: conversationId,
      p_count: sharedListItems.length,
    }).then(() => {}, () => {});
  };
  sharedListButton.addEventListener("click", () => {
    closeSettingsMenu();
    if (sharedListOpen && sharedListFor === currentId) {
      sharedListOpen = false; syncSharedList(); return;
    }
    void openSharedList();
  });
  // Shared albums (MESSAGES.sharedAlbum): named albums on
  // the open conversation holding photos already shared in
  // this chat (message id + attachment path, validated
  // server-side; nothing re-uploaded). Participants create
  // albums, add shared photos with a caption, reorder
  // up/down; adder or album creator removes/captions, the
  // creator renames/deletes. Plain-text menu button +
  // pinned-bar panel like the shared list, thumbnails open
  // the photo viewer, live via realtime.
  const SA = MESSAGES.sharedAlbum ?? {};
  const SAL = SA.labels ?? {};
  let sharedAlbumOpen = false, sharedAlbumFor = null;
  let sharedAlbumBusy = false, sharedAlbumState = "idle";
  let sharedAlbums = [], sharedAlbumPhotos = [];
  let sharedAlbumSelectedId = null, sharedAlbumNote = "";
  let sharedAlbumNameDraft = "", sharedAlbumRenameDraft = "";
  let sharedAlbumAddCaption = "";
  const sharedAlbumCaptionDrafts = new Map();
  // Shared album search (MESSAGES.sharedAlbum.search):
  // plain search filtering albums/photos by album name,
  // caption or adder @username on this device; only a
  // count of uses is recorded, never the text.
  const SAS = SA.search ?? {};
  const SASL = SAS.labels ?? {};
  let sharedAlbumSearchQuery = "";
  let sharedAlbumSearchTimer = null;
  let sharedAlbumSearchCountedKey = "";
  const countSharedAlbumSearch = () => {
    clearTimeout(sharedAlbumSearchTimer);
    if (messageFeatures.sharedAlbumSearch === false) return;
    sharedAlbumSearchTimer = setTimeout(() => {
      const key = sharedAlbumSearchQuery.trim()
        .toLocaleLowerCase();
      if (!key || key === sharedAlbumSearchCountedKey) return;
      sharedAlbumSearchCountedKey = key;
      void supabase.rpc(RPCS.recordMessageSharedAlbumSearch)
        .then(() => {}, () => {});
    }, SAS.debounceMs ?? 900);
  };
  // Pure helpers (unit-tested by extraction): album order
  // by sort_order, caption normalising (plain text, trimmed,
  // null when over the central limit).
  function sortSharedAlbumItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
  }
  function normalizeSharedAlbumCaption(text, maxLength) {
    const caption = String(text ?? "").trim();
    return caption.length > (maxLength ?? 200) ? null : caption;
  }
  // Pure search filter (unit-tested by extraction): an
  // album whose name or creator @username matches keeps
  // all its photos; otherwise only photos whose caption
  // or adder @username matches stay, and albums with no
  // matching photo drop out. Empty query keeps everything.
  function filterSharedAlbums(albums, query) {
    const needle = String(query ?? "").trim()
      .toLocaleLowerCase().replace(/^@/, "");
    if (!needle) return [...(albums ?? [])];
    const hit = (value) => String(value ?? "")
      .toLocaleLowerCase().includes(needle);
    const shown = [];
    for (const album of albums ?? []) {
      if (hit(album.name)
          || hit(album.createdByUsername)) {
        shown.push(album);
        continue;
      }
      const items = (album.items ?? []).filter((item) =>
        hit(item.caption) || hit(item.addedByUsername));
      if (items.length) shown.push({ ...album, items });
    }
    return shown;
  }
  const sharedAlbumButton = document.createElement("button");
  sharedAlbumButton.type = "button";
  sharedAlbumButton.setAttribute("role", "menuitem");
  sharedAlbumButton.hidden = true;
  sharedAlbumButton.disabled = true;
  const sharedAlbumPanel = document.createElement("div");
  sharedAlbumPanel.className = "pinned-bar";
  sharedAlbumPanel.hidden = true;
  sharedAlbumPanel.setAttribute("aria-label", SAL.title ?? "");
  sharedListButton.after(sharedAlbumButton);
  sharedListPanel.after(sharedAlbumPanel);
  const sharedAlbumSelected = () => sharedAlbums.find(
    (album) => album.id === sharedAlbumSelectedId)
    ?? sharedAlbums[0] ?? null;
  const renderSharedAlbums = () => {
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = SAL.title ?? "";
    const nodes = [label];
    const note = (text) => {
      const el = document.createElement("p");
      el.className = "starred-empty"; el.textContent = text;
      return el;
    };
    const plainBtn = (text, fn, disabled = false) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "shared-list-delete";
      el.textContent = text ?? "";
      el.disabled = disabled || sharedAlbumBusy;
      el.addEventListener("click", fn);
      return el;
    };
    const textField = (value, placeholder, max, cls, onInput) => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = `chat-folder-input ${cls}`;
      input.placeholder = placeholder ?? "";
      input.setAttribute("aria-label", placeholder ?? "");
      input.maxLength = max ?? 200;
      input.value = value ?? "";
      input.disabled = sharedAlbumBusy;
      input.addEventListener("input", () => onInput(input.value));
      return input;
    };
    const thumb = (path, alt) => {
      const url = signedAttachmentUrls.get(path)?.url;
      if (!url) return null;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "media-gallery-thumb shared-album-thumb";
      button.setAttribute("aria-label", alt || SAL.photoAlt || "");
      const img = document.createElement("img");
      img.src = url; img.alt = alt || SAL.photoAlt || "";
      img.loading = "lazy"; img.decoding = "async";
      button.append(img);
      button.addEventListener("click", () => {
        photoGallery = [...sharedAlbumPanel.querySelectorAll(
          ".shared-album-thumb img")];
        photoGalleryIndex = photoGallery.indexOf(img);
        if (photoGalleryIndex < 0) return;
        photoPointers.clear(); photoPinchStart = null;
        photoDragStart = null;
        showPhotoAt(photoGalleryIndex);
        if (!photoViewer.open) photoViewer.showModal();
      });
      return button;
    };
    if (sharedAlbumState === "loading") {
      nodes.push(note(SAL.loading ?? ""));
      sharedAlbumPanel.replaceChildren(...nodes);
      return;
    }
    if (sharedAlbumState === "failed") {
      nodes.push(note(SAL.failed ?? ""));
      sharedAlbumPanel.replaceChildren(...nodes);
      return;
    }
    nodes.push(note(SAL.intro ?? ""));
    const createRow = document.createElement("div");
    createRow.className = "shared-list-add-row";
    const nameInput = textField(sharedAlbumNameDraft,
      SAL.namePlaceholder, SA.nameMaxLength,
      "shared-album-name", (value) => {
        sharedAlbumNameDraft = value;
      });
    nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault(); void createSharedAlbum();
      }
    });
    createRow.append(nameInput, plainBtn(
      sharedAlbumBusy ? SAL.creating : SAL.create,
      () => void createSharedAlbum()));
    nodes.push(createRow);
    if (sharedAlbumNote) nodes.push(note(sharedAlbumNote));
    if (!sharedAlbums.length) {
      nodes.push(note(SAL.empty ?? ""));
      sharedAlbumPanel.replaceChildren(...nodes);
      return;
    }
    const searchOn = messageFeatures.sharedAlbumSearch
      !== false;
    if (searchOn) {
      const searchRow = document.createElement("div");
      searchRow.className = "shared-list-add-row";
      const searchInput = textField(sharedAlbumSearchQuery,
        SASL.placeholder, SAS.maxLength,
        "shared-album-search", (value) => {
          sharedAlbumSearchQuery = value;
          countSharedAlbumSearch();
          syncSharedAlbums();
          const again = sharedAlbumPanel
            .querySelector(".shared-album-search");
          if (again) {
            again.focus();
            again.setSelectionRange(again.value.length,
              again.value.length);
          }
        });
      searchInput.type = "search";
      searchRow.append(searchInput);
      nodes.push(searchRow);
    }
    const shownAlbums = searchOn
      ? filterSharedAlbums(sharedAlbums,
          sharedAlbumSearchQuery)
      : sharedAlbums;
    if (!shownAlbums.length) {
      nodes.push(note(SASL.empty ?? ""));
      sharedAlbumPanel.replaceChildren(...nodes);
      return;
    }
    const albumRow = document.createElement("p");
    albumRow.className = "starred-empty";
    const selected = shownAlbums.find(
      (album) => album.id === sharedAlbumSelectedId)
      ?? shownAlbums[0] ?? null;
    for (const album of shownAlbums) {
      const chip = plainBtn(
        album.id === selected?.id
          ? `${album.name} \u2713` : album.name,
        () => {
          sharedAlbumSelectedId = album.id;
          sharedAlbumRenameDraft = album.name ?? "";
          sharedAlbumNote = "";
          syncSharedAlbums();
        });
      chip.setAttribute("aria-pressed",
        String(album.id === selected?.id));
      albumRow.append(chip);
    }
    nodes.push(albumRow);
    if (!selected) {
      sharedAlbumPanel.replaceChildren(...nodes);
      return;
    }
    if (!sharedAlbumSearchQuery.trim()) {
      sharedAlbumSelectedId = selected.id;
    }
    const head = note(selected.name ?? "");
    nodes.push(head);
    if (selected.createdByUsername) {
      nodes.push(note((SAL.byLine ?? "")
        .replace("{username}", selected.createdByUsername)));
    }
    if (selected.mine) {
      const renameRow = document.createElement("div");
      renameRow.className = "shared-list-add-row";
      renameRow.append(
        textField(sharedAlbumRenameDraft
            || selected.name || "",
          SAL.renamePlaceholder, SA.nameMaxLength,
          "shared-album-rename", (value) => {
            sharedAlbumRenameDraft = value;
          }),
        plainBtn(SAL.rename, () => void manageSharedAlbum(
          selected, "rename", sharedAlbumRenameDraft
            || selected.name || "")),
        plainBtn(SAL.deleteAlbum, () => void manageSharedAlbum(
          selected, "delete", "")));
      nodes.push(renameRow);
    }
    const items = sortSharedAlbumItems(selected.items);
    if (!items.length) {
      nodes.push(note(sharedAlbumSearchQuery.trim()
        ? SASL.empty ?? "" : SAL.albumEmpty ?? ""));
    } else {
      const grid = document.createElement("div");
      grid.className = "media-gallery-grid";
      items.forEach((item, index) => {
        const cell = document.createElement("div");
        cell.className = "shared-album-item";
        const photo = item.available && item.attachmentPath
          ? thumb(item.attachmentPath,
              item.caption || SAL.photoAlt)
          : null;
        cell.append(photo ?? note(SAL.unavailable ?? ""));
        if (item.caption) cell.append(note(item.caption));
        if (item.addedByUsername) {
          cell.append(note((SAL.addedBy ?? "")
            .replace("{username}", item.addedByUsername)));
        }
        const controls = document.createElement("p");
        controls.className = "starred-empty";
        controls.append(
          plainBtn(SAL.moveUp, () => void actSharedAlbumItem(
            item, "up", ""), index === 0),
          plainBtn(SAL.moveDown, () => void actSharedAlbumItem(
            item, "down", ""), index === items.length - 1));
        if (item.mine || selected.mine) {
          controls.append(plainBtn(SAL.remove,
            () => void actSharedAlbumItem(item, "remove", "")));
        }
        cell.append(controls);
        if (item.mine || selected.mine) {
          const draft = sharedAlbumCaptionDrafts.get(item.id)
            ?? item.caption ?? "";
          const captionRow = document.createElement("div");
          captionRow.className = "shared-list-add-row";
          captionRow.append(
            textField(draft, SAL.captionPlaceholder,
              SA.captionMaxLength, "shared-album-caption",
              (value) => sharedAlbumCaptionDrafts.set(
                item.id, value)),
            plainBtn(SAL.saveCaption,
              () => void actSharedAlbumItem(item, "caption",
                sharedAlbumCaptionDrafts.get(item.id)
                  ?? item.caption ?? "")));
          cell.append(captionRow);
        }
        grid.append(cell);
      });
      nodes.push(grid);
    }
    nodes.push(note(SAL.pickTitle ?? ""));
    const fullSelected = sharedAlbums.find(
      (album) => album.id === selected.id) ?? selected;
    const inAlbum = new Set(
      (fullSelected.items ?? []).map((item) =>
        `${item.messageId}:${item.attachmentPath}`));
    const pickable = sharedAlbumPhotos.filter((photo) =>
      !inAlbum.has(
        `${photo.message_id}:${photo.attachment_path}`));
    if (!pickable.length) {
      nodes.push(note(SAL.pickEmpty ?? ""));
    } else {
      const captionRow = document.createElement("div");
      captionRow.className = "shared-list-add-row";
      captionRow.append(textField(sharedAlbumAddCaption,
        SAL.addCaptionPlaceholder, SA.captionMaxLength,
        "shared-album-add-caption", (value) => {
          sharedAlbumAddCaption = value;
        }));
      nodes.push(captionRow);
      const pickGrid = document.createElement("div");
      pickGrid.className = "media-gallery-grid";
      for (const photo of pickable) {
        const cell = document.createElement("div");
        cell.className = "shared-album-item";
        const photoThumb = thumb(photo.attachment_path,
          photo.attachment_name || SAL.photoAlt);
        if (!photoThumb) continue;
        cell.append(photoThumb, plainBtn(SAL.addPhoto,
          () => void addSharedAlbumItem(selected, photo)));
        pickGrid.append(cell);
      }
      nodes.push(pickGrid);
    }
    sharedAlbumPanel.replaceChildren(...nodes);
  };
  const syncSharedAlbums = () => {
    const on = messageFeatures.sharedAlbum !== false;
    sharedAlbumButton.textContent = SAL.button ?? "";
    sharedAlbumButton.hidden = !on;
    sharedAlbumButton.disabled = !currentId || sharedAlbumBusy;
    if (sharedAlbumFor !== currentId) {
      sharedAlbumOpen = false; sharedAlbums = [];
      sharedAlbumPhotos = []; sharedAlbumState = "idle";
      sharedAlbumSelectedId = null; sharedAlbumNote = "";
      sharedAlbumNameDraft = ""; sharedAlbumRenameDraft = "";
      sharedAlbumAddCaption = "";
      sharedAlbumSearchQuery = "";
      sharedAlbumSearchCountedKey = "";
      sharedAlbumCaptionDrafts.clear();
    }
    sharedAlbumPanel.hidden = !on || !sharedAlbumOpen
      || !currentId;
    if (!sharedAlbumPanel.hidden) renderSharedAlbums();
  };
  const loadSharedAlbums = async (conversationId,
      countView = false) => {
    const { data, error } = await supabase.rpc(
      RPCS.myMessageSharedAlbums,
      { p_conversation_id: conversationId,
        p_count_view: countView });
    if (currentId !== conversationId) return;
    if (error || !data || data.enabled === false) {
      sharedAlbumState = "failed";
      sharedAlbums = []; sharedAlbumPhotos = [];
      if (data?.enabled === false) {
        messageFeatures.sharedAlbum = false;
      }
      return;
    }
    sharedAlbums = Array.isArray(data.albums) ? data.albums : [];
    sharedAlbumPhotos = Array.isArray(data.photos)
      ? data.photos : [];
    if (!sharedAlbums.some(
        (album) => album.id === sharedAlbumSelectedId)) {
      sharedAlbumSelectedId = sharedAlbums[0]?.id ?? null;
      sharedAlbumRenameDraft = sharedAlbums[0]?.name ?? "";
    }
    const files = [
      ...sharedAlbums.flatMap((album) =>
        (album.items ?? []).filter((item) =>
          item.available && item.attachmentPath).map((item) => ({
          attachment_path: item.attachmentPath,
          attachment_type: "image/",
        }))),
      ...sharedAlbumPhotos,
    ];
    await primeAttachmentUrls([{ attachments: files }]);
    if (currentId !== conversationId) return;
    sharedAlbumState = "ready";
  };
  const openSharedAlbums = async () => {
    if (!currentId || sharedAlbumBusy) return;
    const conversationId = currentId;
    sharedAlbumOpen = true; sharedAlbumFor = conversationId;
    sharedAlbumState = "loading"; sharedAlbumBusy = true;
    sharedAlbumNote = "";
    syncSharedAlbums();
    await loadSharedAlbums(conversationId, true);
    sharedAlbumBusy = false;
    if (currentId === conversationId) syncSharedAlbums();
  };
  const refreshSharedAlbums = async () => {
    if (!sharedAlbumOpen || sharedAlbumFor !== currentId
        || sharedAlbumBusy) return;
    const conversationId = currentId;
    await loadSharedAlbums(conversationId);
    if (currentId === conversationId
        && sharedAlbumFor === conversationId) {
      syncSharedAlbums();
    }
  };
  const runSharedAlbumAction = async (rpc, args, doneText,
      failText, after) => {
    if (!currentId || sharedAlbumBusy) return;
    const conversationId = currentId;
    sharedAlbumBusy = true; sharedAlbumNote = "";
    syncSharedAlbums();
    const { data, error } = await supabase.rpc(rpc, args);
    if (currentId !== conversationId) {
      sharedAlbumBusy = false; return;
    }
    if (error || !data || data.ok === false) {
      if (data?.enabled === false) {
        messageFeatures.sharedAlbum = false;
      }
      sharedAlbumBusy = false;
      sharedAlbumNote = failText ?? SAL.updateFailed ?? "";
      syncSharedAlbums();
      return;
    }
    if (after) after(data);
    await loadSharedAlbums(conversationId);
    sharedAlbumBusy = false;
    if (currentId !== conversationId) return;
    sharedAlbumNote = doneText ?? "";
    syncSharedAlbums();
  };
  const createSharedAlbum = async () => {
    const name = sharedAlbumNameDraft.trim()
      .replace(/\s+/g, " ");
    if (!name || name.length > (SA.nameMaxLength ?? 80)) {
      sharedAlbumNote = SAL.createFailed ?? "";
      syncSharedAlbums();
      return;
    }
    await runSharedAlbumAction(
      RPCS.createMessageSharedAlbum,
      { p_conversation_id: currentId, p_name: name },
      SAL.created, SAL.createFailed, (data) => {
        sharedAlbumNameDraft = "";
        if (data.id) sharedAlbumSelectedId = data.id;
        sharedAlbumRenameDraft = name;
      });
  };
  const manageSharedAlbum = async (album, action, name) => {
    const clean = String(name ?? "").trim()
      .replace(/\s+/g, " ");
    if (action === "rename"
        && (!clean
          || clean.length > (SA.nameMaxLength ?? 80))) {
      sharedAlbumNote = SAL.updateFailed ?? "";
      syncSharedAlbums();
      return;
    }
    await runSharedAlbumAction(
      RPCS.manageMessageSharedAlbum,
      { p_album_id: album.id, p_action: action,
        p_name: clean },
      action === "delete" ? SAL.deleted : SAL.renamed,
      SAL.updateFailed, () => {
        if (action === "delete") {
          sharedAlbumSelectedId = null;
          sharedAlbumRenameDraft = "";
        } else {
          sharedAlbumRenameDraft = clean;
        }
      });
  };
  const addSharedAlbumItem = async (album, photo) => {
    const caption = normalizeSharedAlbumCaption(
      sharedAlbumAddCaption, SA.captionMaxLength);
    if (caption === null) {
      sharedAlbumNote = SAL.addFailed ?? "";
      syncSharedAlbums();
      return;
    }
    await runSharedAlbumAction(
      RPCS.addMessageSharedAlbumItem,
      { p_album_id: album.id,
        p_message_id: photo.message_id,
        p_attachment_path: photo.attachment_path,
        p_caption: caption },
      SAL.added, SAL.addFailed,
      () => { sharedAlbumAddCaption = ""; });
  };
  const actSharedAlbumItem = async (item, action, caption) => {
    const clean = action === "caption"
      ? normalizeSharedAlbumCaption(
          caption, SA.captionMaxLength)
      : "";
    if (clean === null) {
      sharedAlbumNote = SAL.updateFailed ?? "";
      syncSharedAlbums();
      return;
    }
    await runSharedAlbumAction(
      RPCS.actMessageSharedAlbumItem,
      { p_item_id: item.id, p_action: action,
        p_caption: clean },
      action === "remove" ? SAL.removed
        : action === "caption" ? SAL.captionSaved : "",
      SAL.updateFailed, () => {
        if (action !== "caption") {
          sharedAlbumCaptionDrafts.delete(item.id);
        }
      });
  };
  sharedAlbumButton.addEventListener("click", () => {
    closeSettingsMenu();
    if (sharedAlbumOpen && sharedAlbumFor === currentId) {
      sharedAlbumOpen = false; syncSharedAlbums(); return;
    }
    void openSharedAlbums();
  });
  // Group plan board (MESSAGES.groupPlanBoard): one shared
  // plan inside a group chat -- title, date, place, a
  // checklist anyone in the group can tick, and notes --
  // tied to the chat's participants. Plain-text menu button
  // + pinned-bar panel like the shared list; group chats
  // only, RPCs check participation, live via realtime.
  const GPB = MESSAGES.groupPlanBoard ?? {};
  const GPBL = GPB.labels ?? {};
  let planBoardOpen = false, planBoardFor = null;
  let planBoardBusy = false, planBoardState = "idle";
  let planBoard = null, planBoardNote = "";
  let planBoardCopyEnabled = false;
  const GPBC = GPB.copy ?? {};
  let planBoardDrafts = {};
  // Pure helpers (unit-tested by extraction): when line,
  // checklist order (open first, then done, by time added)
  // and the progress line.
  function planBoardWhenLine(board, labels) {
    return (labels?.whenLine ?? "")
      .replace("{date}", board?.date ?? "")
      .replace("{place}", board?.place ?? "");
  }
  function sortPlanBoardItems(items) {
    return [...(items ?? [])].sort((a, b) =>
      Number(Boolean(a.done)) - Number(Boolean(b.done))
      || String(a.createdAt ?? "").localeCompare(
        String(b.createdAt ?? "")));
  }
  function planBoardProgress(items, template) {
    const total = (items ?? []).length;
    const done = (items ?? []).filter((item) => item.done).length;
    return (template ?? "")
      .replace("{done}", String(done))
      .replace("{total}", String(total));
  }
  // Copy plan board (v561 SMALL): the board as plain
  // text -- title, date/place, members, checklist, notes.
  // Clipboard only, never sent anywhere.
  function buildPlanBoardCopyText(board, copyCfg) {
    const fill = (text, values) => Object.entries(values).reduce(
      (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
      text ?? "");
    const lines = [
      fill(copyCfg.heading, { title: board.title ?? "" }),
      fill(copyCfg.whenLine, { date: board.date ?? "",
        place: board.place ?? "" })];
    if (board.status !== "open") lines.push(copyCfg.closedLine);
    lines.push("", copyCfg.membersTitle);
    (board.members ?? []).forEach((member) => {
      lines.push(fill(copyCfg.memberLine,
        { username: member.username ?? "" }));
    });
    lines.push("", copyCfg.checklistTitle);
    if ((board.items ?? []).length) {
      board.items.forEach((item) => {
        lines.push(fill(item.done ? copyCfg.itemDone
          : copyCfg.itemOpen, { body: item.body ?? "",
            username: item.username ?? "" }));
      });
    } else {
      lines.push(copyCfg.checklistEmpty);
    }
    lines.push("", copyCfg.notesTitle);
    if ((board.notes ?? []).length) {
      board.notes.forEach((note) => {
        lines.push(fill(copyCfg.noteLine,
          { username: note.username ?? "",
            body: note.body ?? "" }));
      });
    } else {
      lines.push(copyCfg.notesEmpty);
    }
    return lines.join("\n");
  }
  const planBoardButton = document.createElement("button");
  planBoardButton.type = "button";
  planBoardButton.setAttribute("role", "menuitem");
  planBoardButton.hidden = true;
  planBoardButton.disabled = true;
  const planBoardPanel = document.createElement("div");
  planBoardPanel.className = "pinned-bar";
  planBoardPanel.hidden = true;
  planBoardPanel.setAttribute("aria-label", GPBL.title ?? "");
  sharedListButton.after(planBoardButton);
  sharedListPanel.after(planBoardPanel);
  const planBoardIsGroup = () => isGroup(
    conversations.find((item) => item.conversation_id === currentId));
  const planText = (tag, className, value) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = value ?? "";
    return el;
  };
  const planButton = (label, onClick) => {
    const btn = planText("button", "shared-list-delete", label);
    btn.type = "button";
    btn.disabled = planBoardBusy;
    btn.addEventListener("click", () => void onClick());
    return btn;
  };
  const planField = (label, draftKey, attrs = {}) => {
    const wrap = document.createElement("label");
    wrap.append(planText("span", "", label));
    const input = document.createElement("input");
    Object.assign(input, attrs);
    input.dataset.gpbDraft = draftKey;
    if (planBoardDrafts[draftKey]) {
      input.value = planBoardDrafts[draftKey];
    }
    input.disabled = planBoardBusy;
    input.addEventListener("input", () => {
      planBoardDrafts[draftKey] = input.value;
    });
    wrap.append(input);
    return { wrap, input };
  };
  const planToday = () => {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
      + `-${pad(now.getDate())}`;
  };
  const renderPlanBoard = () => {
    const label = planText("span", "pinned-bar-label",
      GPBL.title ?? "");
    const nodes = [label];
    const note = (text) => planText("p", "starred-empty", text);
    if (planBoardState === "loading") {
      nodes.push(note(GPBL.loading ?? ""));
      planBoardPanel.replaceChildren(...nodes);
      return;
    }
    if (planBoardState === "failed") {
      nodes.push(note(GPBL.failed ?? ""));
      planBoardPanel.replaceChildren(...nodes);
      return;
    }
    nodes.push(note(GPBL.intro ?? ""));
    if (planBoardNote) nodes.push(note(planBoardNote));
    const detailsForm = (board) => {
      const form = document.createElement("form");
      form.className = "hangout-form";
      const title = planField(GPBL.nameLabel, "title",
        { required: true, maxLength: GPB.titleMax ?? 80,
          placeholder: GPBL.namePlaceholder ?? "" });
      if (!title.input.value && board) {
        title.input.value = board.title ?? "";
      }
      const date = planField(GPBL.dateLabel, "date",
        { type: "date", required: true, min: planToday() });
      if (!date.input.value && board) {
        date.input.value = board.date ?? "";
      }
      const place = planField(GPBL.placeLabel, "place",
        { required: true, maxLength: GPB.placeMax ?? 120,
          placeholder: GPBL.placePlaceholder ?? "" });
      if (!place.input.value && board) {
        place.input.value = board.place ?? "";
      }
      const save = planText("button", "",
        board ? GPBL.detailsSave : GPBL.create);
      save.type = "submit";
      save.disabled = planBoardBusy;
      form.append(title.wrap, date.wrap, place.wrap, save);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        void savePlanBoardDetails(board, {
          title: title.input.value.trim(),
          date: date.input.value,
          place: place.input.value.trim(),
        });
      });
      return form;
    };
    if (!planBoard) {
      nodes.push(note(GPBL.empty ?? ""));
      nodes.push(detailsForm(null));
      planBoardPanel.replaceChildren(...nodes);
      return;
    }
    const board = planBoard;
    const isOpen = board.status === "open";
    nodes.push(planText("p", "hangout-title",
      (board.title ?? "")
      + (isOpen ? "" : ` \u00b7 ${GPBL.closed ?? ""}`)));
    nodes.push(planText("p", "hangout-title",
      planBoardWhenLine(board, GPBL)));
    if (planBoardCopyEnabled) {
      const copyRow = document.createElement("p");
      copyRow.append(planButton(GPBC.button, async () => {
        try {
          await navigator.clipboard.writeText(
            buildPlanBoardCopyText(board, GPBC));
        } catch {
          planBoardNote = GPBC.failed ?? "";
          renderPlanBoard();
          return;
        }
        planBoardNote = GPBC.copied ?? "";
        renderPlanBoard();
        void supabase.rpc(RPCS.recordMessageGroupPlanBoardCopy,
          { p_board: board.id }).then(() => {}, () => {});
      }));
      nodes.push(copyRow);
    }
    if (isOpen) nodes.push(detailsForm(board));
    nodes.push(planText("p", "hangout-title",
      GPBL.membersTitle ?? ""));
    const members = document.createElement("ul");
    (board.members ?? []).forEach((member) => {
      const tags = [member.isMe ? GPBL.you : "",
        member.isCreator ? GPBL.creator : ""]
        .filter(Boolean).join(", ");
      members.append(planText("li", "",
        (GPBL.memberLine ?? "@{username}")
          .replace("{username}", member.username ?? "")
        + (tags ? ` (${tags})` : "")));
    });
    nodes.push(members);
    nodes.push(planText("p", "hangout-title",
      GPBL.checklistTitle ?? ""));
    if ((board.items ?? []).length) {
      nodes.push(note(planBoardProgress(
        board.items, GPBL.progress)));
      const items = document.createElement("ul");
      sortPlanBoardItems(board.items).forEach((item) => {
        const row = planText("li", "",
          (GPBL.itemLine ?? "{body}")
            .replace("{body}", item.body ?? "")
            .replace("{username}", item.username ?? "")
          + (item.done ? ` \u00b7 ${GPBL.itemDone ?? ""}` : ""));
        if (isOpen) {
          row.append(planButton(
            item.done ? GPBL.itemReopen : GPBL.itemTick,
            () => planBoardAct(RPCS.setMessageGroupPlanBoardItemDone,
              { p_item: item.id, p_done: !item.done },
              "", GPBL.itemFailed)));
        }
        if (item.isMe || board.isCreator) {
          row.append(planButton(GPBL.deleteItem,
            () => planBoardAct(
              RPCS.deleteMessageGroupPlanBoardItem,
              { p_item: item.id }, "", GPBL.itemFailed)));
        }
        items.append(row);
      });
      nodes.push(items);
    } else {
      nodes.push(note(GPBL.checklistEmpty ?? ""));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "hangout-form";
      const body = planField(GPBL.checklistTitle, "item",
        { required: true, maxLength: GPB.itemMax ?? 200,
          placeholder: GPBL.itemPlaceholder ?? "" });
      const add = planText("button", "", GPBL.addItem);
      add.type = "submit";
      add.disabled = planBoardBusy;
      form.append(body.wrap, add);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        void planBoardAct(RPCS.addMessageGroupPlanBoardItem,
          { p_board: board.id, p_body: body.input.value.trim() },
          "", GPBL.itemFailed, "item");
      });
      nodes.push(form);
    }
    nodes.push(planText("p", "hangout-title",
      GPBL.notesTitle ?? ""));
    if ((board.notes ?? []).length) {
      const notes = document.createElement("ul");
      board.notes.forEach((entry) => {
        const row = planText("li", "",
          (GPBL.noteLine ?? "{body}")
            .replace("{username}", entry.username ?? "")
            .replace("{body}", entry.body ?? ""));
        if (entry.isMe) {
          row.append(planButton(GPBL.deleteNote,
            () => planBoardAct(
              RPCS.deleteMessageGroupPlanBoardNote,
              { p_note: entry.id }, "", GPBL.noteFailed)));
        }
        notes.append(row);
      });
      nodes.push(notes);
    } else {
      nodes.push(note(GPBL.notesEmpty ?? ""));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "hangout-form";
      const body = planField(GPBL.notesTitle, "note",
        { required: true, maxLength: GPB.noteMax ?? 500,
          placeholder: GPBL.notePlaceholder ?? "" });
      const add = planText("button", "", GPBL.addNote);
      add.type = "submit";
      add.disabled = planBoardBusy;
      form.append(body.wrap, add);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        void planBoardAct(RPCS.addMessageGroupPlanBoardNote,
          { p_board: board.id, p_body: body.input.value.trim() },
          "", GPBL.noteFailed, "note");
      });
      nodes.push(form);
    }
    if (board.isCreator) {
      nodes.push(planButton(
        isOpen ? GPBL.close : GPBL.reopen, async () => {
          if (isOpen && !confirm(GPBL.closeConfirm ?? "")) return;
          await planBoardAct(
            RPCS.setMessageGroupPlanBoardClosed,
            { p_board: board.id, p_closed: isOpen },
            isOpen ? GPBL.closedDone : GPBL.reopenedDone,
            GPBL.closeFailed);
        }));
    }
    planBoardPanel.replaceChildren(...nodes);
  };
  const syncPlanBoard = () => {
    const on = messageFeatures.groupPlanBoard !== false
      && planBoardIsGroup();
    planBoardButton.textContent = GPBL.button ?? "";
    planBoardButton.hidden = !on;
    planBoardButton.disabled = !currentId || planBoardBusy;
    if (planBoardFor !== currentId) {
      planBoardOpen = false; planBoard = null;
      planBoardState = "idle"; planBoardDrafts = {};
      planBoardNote = "";
    }
    planBoardPanel.hidden = !on || !planBoardOpen || !currentId;
    if (!planBoardPanel.hidden) renderPlanBoard();
  };
  const loadPlanBoard = async (conversationId, countView) => {
    const { data, error } = await supabase.rpc(
      RPCS.myMessageGroupPlanBoard,
      { p_conversation_id: conversationId,
        p_count_view: Boolean(countView) });
    if (currentId !== conversationId) return;
    if (error || !data || data.enabled === false) {
      planBoardState = "failed"; planBoard = null;
      if (data?.enabled === false) {
        messageFeatures.groupPlanBoard = false;
      }
    } else {
      planBoard = data.board ?? null;
      planBoardCopyEnabled = data.copyEnabled !== false;
      planBoardState = "ready";
    }
  };
  const openPlanBoard = async () => {
    if (!currentId || planBoardBusy) return;
    const conversationId = currentId;
    planBoardOpen = true; planBoardFor = conversationId;
    planBoardState = "loading"; planBoardBusy = true;
    planBoardNote = "";
    syncPlanBoard();
    await loadPlanBoard(conversationId, true);
    planBoardBusy = false;
    if (currentId === conversationId) syncPlanBoard();
  };
  const refreshPlanBoard = async () => {
    if (!planBoardOpen || planBoardFor !== currentId
        || planBoardBusy) return;
    const conversationId = currentId;
    await loadPlanBoard(conversationId, false);
    if (currentId === conversationId
        && planBoardFor === conversationId) syncPlanBoard();
  };
  const planBoardAct = async (rpc, args, doneLabel,
      failedLabel, clearDraft) => {
    if (!currentId || planBoardBusy) return null;
    const conversationId = currentId;
    planBoardBusy = true;
    syncPlanBoard();
    const { data, error } = await supabase.rpc(rpc, args);
    if (currentId !== conversationId) {
      planBoardBusy = false;
      return null;
    }
    if (error || !data || data.ok === false) {
      if (data?.enabled === false) {
        messageFeatures.groupPlanBoard = false;
      }
      planBoardNote = failedLabel ?? GPBL.failed ?? "";
      planBoardBusy = false;
      syncPlanBoard();
      return null;
    }
    if (clearDraft) delete planBoardDrafts[clearDraft];
    planBoardNote = doneLabel ?? "";
    await loadPlanBoard(conversationId, false);
    planBoardBusy = false;
    if (currentId === conversationId) syncPlanBoard();
    return data;
  };
  const savePlanBoardDetails = async (board, values) => {
    const result = board
      ? await planBoardAct(
          RPCS.setMessageGroupPlanBoardDetails,
          { p_board: board.id, p_title: values.title,
            p_date: values.date, p_place: values.place },
          GPBL.detailsSaved, GPBL.detailsFailed)
      : await planBoardAct(
          RPCS.createMessageGroupPlanBoard,
          { p_conversation_id: currentId,
            p_title: values.title, p_date: values.date,
            p_place: values.place },
          GPBL.created, GPBL.createFailed);
    if (result) {
      delete planBoardDrafts.title;
      delete planBoardDrafts.date;
      delete planBoardDrafts.place;
      syncPlanBoard();
    }
  };
  planBoardButton.addEventListener("click", () => {
    closeSettingsMenu();
    if (planBoardOpen && planBoardFor === currentId) {
      planBoardOpen = false; syncPlanBoard(); return;
    }
    void openPlanBoard();
  });
  // Group announcements (MESSAGES.groupAnnouncements,
  // v597 BIG): admins/creator post a pinned announcement
  // in a group thread; participants acknowledge, the
  // poster/admins see who acknowledged by @username (no
  // aggregate count), expired ones stay in history.
  // Group chats only, RPCs check participation and role,
  // live via realtime. Direct chats are untouched.
  const GA = MESSAGES.groupAnnouncements ?? {};
  const GAL = GA.labels ?? {};
  let annOpen = false, annFor = null, annBusy = false;
  let annState = "idle", annItems = [], annCanPost = false;
  let annNote = "", annEditingId = null, annDrafts = {};
  let annQuery = "", annSearchRecorded = false;
  const GAS = GA.search ?? {};
  const GASL = GAS.labels ?? {};
  // Pure helpers (unit-tested by extraction): status from
  // expiry, acknowledgement state, active/history split.
  function announcementStatus(item, today) {
    if (item?.expiredAt) return "expired";
    if (item?.expiresOn && today
        && item.expiresOn < today) return "expired";
    return "active";
  }
  function announcementAcked(item) {
    return Boolean(item?.ackedByMe);
  }
  // Announcement search (v598 SMALL) pure helper
  // (unit-tested by extraction): plain match over
  // title, body and poster @username.
  function filterAnnouncements(items, query) {
    const needle = String(query ?? "").trim().toLowerCase()
      .replace(/^@/, "");
    if (!needle) return items ?? [];
    return (items ?? []).filter((item) =>
      [item.title, item.body, item.username]
        .some((value) => String(value ?? "")
          .toLowerCase().includes(needle)));
  }
  function splitAnnouncements(items, today) {
    const active = [], history = [];
    for (const item of items ?? []) {
      (announcementStatus(item, today) === "active"
        ? active : history).push(item);
    }
    return { active, history };
  }
  const annButton = document.createElement("button");
  annButton.type = "button";
  annButton.setAttribute("role", "menuitem");
  annButton.hidden = true;
  annButton.disabled = true;
  const annPanel = document.createElement("div");
  annPanel.className = "pinned-bar";
  annPanel.hidden = true;
  annPanel.setAttribute("aria-label", GAL.title ?? "");
  planBoardButton.after(annButton);
  planBoardPanel.after(annPanel);
  const annText = (tag, className, value) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = value ?? "";
    return el;
  };
  const annBtn = (label, onClick) => {
    const btn = annText("button", "shared-list-delete", label);
    btn.type = "button";
    btn.disabled = annBusy;
    btn.addEventListener("click", () => void onClick());
    return btn;
  };
  const annField = (label, draftKey, attrs = {},
      multiline = false) => {
    const wrap = document.createElement("label");
    wrap.append(annText("span", "", label));
    const input = document.createElement(
      multiline ? "textarea" : "input");
    Object.assign(input, attrs);
    if (annDrafts[draftKey]) input.value = annDrafts[draftKey];
    input.disabled = annBusy;
    input.addEventListener("input", () => {
      annDrafts[draftKey] = input.value;
    });
    wrap.append(input);
    return { wrap, input };
  };
  const annToday = () => {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
      + `-${pad(now.getDate())}`;
  };
  const renderAnnouncements = () => {
    const nodes = [annText("span", "pinned-bar-label",
      GAL.title ?? "")];
    const note = (text) => annText("p", "starred-empty", text);
    if (annState === "loading" && !annItems.length) {
      nodes.push(note(GAL.loading ?? ""));
      annPanel.replaceChildren(...nodes);
      return;
    }
    if (annState === "failed") {
      nodes.push(note(GAL.failed ?? ""));
      const row = document.createElement("p");
      row.append(annBtn(GAL.retry, async () => {
        annState = "loading"; syncAnnouncements();
        await loadAnnouncements(currentId, false);
        syncAnnouncements();
      }));
      nodes.push(row);
      annPanel.replaceChildren(...nodes);
      return;
    }
    if (annOpen) nodes.push(note(GAL.intro ?? ""));
    if (annNote) nodes.push(note(annNote));
    const searchOn = annOpen
      && messageFeatures.groupAnnouncementSearch !== false;
    if (searchOn && annItems.length) {
      const searchWrap = document.createElement("label");
      searchWrap.append(annText("span", "",
        GASL.label ?? ""));
      const searchInput = document.createElement("input");
      searchInput.type = "search";
      searchInput.maxLength = GAS.max ?? 80;
      searchInput.placeholder = GASL.placeholder ?? "";
      searchInput.setAttribute("aria-label",
        GASL.label ?? "");
      searchInput.value = annQuery;
      searchInput.dataset.annSearch = "1";
      searchInput.addEventListener("input", () => {
        const wasEmpty = !annQuery.trim();
        annQuery = searchInput.value;
        if (wasEmpty && annQuery.trim()
            && !annSearchRecorded) {
          annSearchRecorded = true;
          // Count of searches only; query never sent.
          void supabase.rpc(
            RPCS.recordMessageGroupAnnouncementSearch)
            .then(() => {}, () => {});
        }
        if (!annQuery.trim()) annSearchRecorded = false;
        const caret = searchInput.selectionStart;
        renderAnnouncements();
        const next = annPanel
          .querySelector("[data-ann-search]");
        if (next) {
          next.focus();
          try { next.setSelectionRange(caret, caret); }
          catch { /* search box only */ }
        }
      });
      searchWrap.append(searchInput);
      nodes.push(searchWrap);
    }
    const visibleAnnouncements = searchOn
      ? filterAnnouncements(annItems, annQuery)
      : annItems;
    const { active, history } = splitAnnouncements(
      visibleAnnouncements, annToday());
    const itemNodes = (item, full) => {
      const out = [];
      const status = announcementStatus(item, annToday());
      out.push(annText("p", "hangout-title",
        (item.title ?? "")
        + (status === "expired"
          ? ` \u00b7 ${GAL.expiredTag ?? ""}` : "")));
      out.push(annText("p", "", item.body ?? ""));
      const meta = [(GAL.postedBy ?? "@{username}")
        .replace("{username}", item.username ?? "")];
      if (item.expiresOn) {
        meta.push((GAL.expiresLine ?? "{date}")
          .replace("{date}", item.expiresOn));
      }
      out.push(note(meta.join(" \u00b7 ")));
      if (status === "active") {
        if (announcementAcked(item)) {
          out.push(note(GAL.acked ?? ""));
        } else {
          const row = document.createElement("p");
          row.append(annBtn(GAL.ack, () => annAct(
            RPCS.ackMessageGroupAnnouncement,
            { p_announcement: item.id }, "", GAL.ackFailed)));
          out.push(row);
        }
      }
      if (item.canManage) {
        out.push(annText("p", "hangout-title",
          GAL.ackedTitle ?? ""));
        if ((item.ackedUsernames ?? []).length) {
          const list = document.createElement("ul");
          item.ackedUsernames.forEach((username) => {
            list.append(annText("li", "",
              (GAL.ackedLine ?? "@{username}")
                .replace("{username}", username ?? "")));
          });
          out.push(list);
        } else {
          out.push(note(GAL.ackedEmpty ?? ""));
        }
      }
      if (full && item.canManage) {
        const row = document.createElement("p");
        row.append(annBtn(GAL.edit, async () => {
          annEditingId = annEditingId === item.id
            ? null : item.id;
          if (annEditingId) {
            annDrafts[`edit-title-${item.id}`] = item.title ?? "";
            annDrafts[`edit-body-${item.id}`] = item.body ?? "";
            annDrafts[`edit-expiry-${item.id}`] =
              item.expiresOn ?? "";
          }
          syncAnnouncements();
        }));
        if (status === "active") {
          row.append(annBtn(GAL.expire, async () => {
            if (!confirm(GAL.expireConfirm ?? "")) return;
            await annAct(
              RPCS.expireMessageGroupAnnouncement,
              { p_announcement: item.id },
              GAL.expiredDone, GAL.expireFailed);
          }));
        }
        row.append(annBtn(GAL.delete, async () => {
          if (!confirm(GAL.deleteConfirm ?? "")) return;
          await annAct(
            RPCS.deleteMessageGroupAnnouncement,
            { p_announcement: item.id },
            GAL.deleted, GAL.deleteFailed);
        }));
        out.push(row);
        if (annEditingId === item.id) {
          out.push(annForm(item));
        }
      }
      return out;
    };
    if (!annItems.length) {
      if (annOpen) nodes.push(note(GAL.empty ?? ""));
    } else if (searchOn && annQuery.trim()
        && !visibleAnnouncements.length) {
      nodes.push(note(GASL.empty ?? ""));
    } else {
      if (active.length) {
        if (annOpen) {
          nodes.push(annText("p", "hangout-title",
            GAL.activeTitle ?? ""));
        }
        active.forEach((item) =>
          nodes.push(...itemNodes(item, annOpen)));
      }
      if (annOpen && history.length) {
        nodes.push(annText("p", "hangout-title",
          GAL.historyTitle ?? ""));
        history.forEach((item) =>
          nodes.push(...itemNodes(item, true)));
      }
    }
    if (annOpen) {
      if (annCanPost) {
        nodes.push(annText("p", "hangout-title",
          GAL.postTitle ?? ""));
        nodes.push(annForm(null));
      } else {
        nodes.push(note(GAL.onlyAdmins ?? ""));
      }
    }
    annPanel.replaceChildren(...nodes);
  };
  const annForm = (item) => {
    const form = document.createElement("form");
    form.className = "hangout-form";
    const prefix = item ? `edit-` : "new-";
    const suffix = item ? `-${item.id}` : "";
    const title = annField(GAL.nameLabel,
      `${prefix}title${suffix}`,
      { required: true, maxLength: GA.titleMax ?? 80,
        placeholder: GAL.namePlaceholder ?? "" });
    const body = annField(GAL.bodyLabel,
      `${prefix}body${suffix}`,
      { required: true, maxLength: GA.bodyMax ?? 1000,
        placeholder: GAL.bodyPlaceholder ?? "" }, true);
    const expiry = annField(GAL.expiryLabel,
      `${prefix}expiry${suffix}`,
      { type: "date", min: annToday() });
    const save = annText("button", "",
      item ? GAL.saveEdit : GAL.post);
    save.type = "submit";
    save.disabled = annBusy;
    form.append(title.wrap, body.wrap, expiry.wrap, save);
    if (item) {
      const cancel = annBtn(GAL.cancelEdit, async () => {
        annEditingId = null; syncAnnouncements();
      });
      form.append(cancel);
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const values = {
        p_title: title.input.value.trim(),
        p_body: body.input.value.trim(),
        p_expires_on: expiry.input.value || null,
      };
      void (async () => {
        const result = item
          ? await annAct(
              RPCS.editMessageGroupAnnouncement,
              { p_announcement: item.id, ...values },
              GAL.edited, GAL.editFailed)
          : await annAct(
              RPCS.postMessageGroupAnnouncement,
              { p_conversation_id: currentId, ...values },
              GAL.posted, GAL.postFailed);
        if (result) {
          delete annDrafts[`${prefix}title${suffix}`];
          delete annDrafts[`${prefix}body${suffix}`];
          delete annDrafts[`${prefix}expiry${suffix}`];
          annEditingId = null;
          syncAnnouncements();
        }
      })();
    });
    return form;
  };
  const loadAnnouncements = async (conversationId,
      countView) => {
    const { data, error } = await supabase.rpc(
      RPCS.myMessageGroupAnnouncements,
      { p_conversation_id: conversationId,
        p_count_view: Boolean(countView) });
    if (currentId !== conversationId) return;
    if (error || !data || data.enabled === false) {
      annState = "failed"; annItems = []; annCanPost = false;
      if (data?.enabled === false) {
        messageFeatures.groupAnnouncements = false;
      }
    } else {
      annItems = data.announcements ?? [];
      annCanPost = Boolean(data.canPost);
      annState = "ready";
    }
  };
  const syncAnnouncements = () => {
    const on = messageFeatures.groupAnnouncements !== false
      && planBoardIsGroup();
    annButton.textContent = GAL.button ?? "";
    annButton.hidden = !on;
    annButton.disabled = !currentId || annBusy;
    if (annFor !== currentId) {
      annOpen = false; annItems = []; annCanPost = false;
      annState = "idle"; annDrafts = {}; annNote = "";
      annEditingId = null; annQuery = "";
      annSearchRecorded = false;
      if (on && currentId) {
        annFor = currentId;
        annState = "loading";
        const conversationId = currentId;
        void loadAnnouncements(conversationId, true)
          .then(() => {
            if (currentId === conversationId) {
              syncAnnouncements();
            }
          });
      } else {
        annFor = currentId;
      }
    }
    const { active } = splitAnnouncements(
      annItems, annToday());
    annPanel.hidden = !on || !currentId
      || !(annOpen || active.length
        || annState === "failed");
    if (!annPanel.hidden) renderAnnouncements();
  };
  const refreshAnnouncements = async () => {
    if (annFor !== currentId || annBusy || !currentId
        || messageFeatures.groupAnnouncements === false
        || !planBoardIsGroup()) return;
    const conversationId = currentId;
    await loadAnnouncements(conversationId, false);
    if (currentId === conversationId
        && annFor === conversationId) syncAnnouncements();
  };
  const annAct = async (rpc, args, doneLabel,
      failedLabel) => {
    if (!currentId || annBusy) return null;
    const conversationId = currentId;
    annBusy = true;
    syncAnnouncements();
    const { data, error } = await supabase.rpc(rpc, args);
    if (currentId !== conversationId) {
      annBusy = false;
      return null;
    }
    if (error || !data || data.ok === false) {
      if (data?.enabled === false) {
        messageFeatures.groupAnnouncements = false;
      }
      annNote = failedLabel ?? GAL.failed ?? "";
      annBusy = false;
      syncAnnouncements();
      return null;
    }
    annNote = doneLabel ?? "";
    await loadAnnouncements(conversationId, false);
    annBusy = false;
    if (currentId === conversationId) syncAnnouncements();
    return data;
  };
  annButton.addEventListener("click", () => {
    closeSettingsMenu();
    annOpen = !annOpen;
    if (!annOpen) {
      annQuery = ""; annSearchRecorded = false;
    }
    if (annOpen && annState === "idle") annFor = null;
    syncAnnouncements();
  });
  photoViewer.querySelector("[data-photo-close]").addEventListener("click", () => photoViewer.close());
  photoViewerPrevious.addEventListener("click", () => showPhotoAt(photoGalleryIndex - 1));
  photoViewerNext.addEventListener("click", () => showPhotoAt(photoGalleryIndex + 1));
  photoViewer.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") showPhotoAt(photoGalleryIndex - 1);
    if (event.key === "ArrowRight") showPhotoAt(photoGalleryIndex + 1);
  });
  photoViewer.addEventListener("close", () => { photoViewerImage.removeAttribute("src"); photoPointers.clear(); });
  photoViewer.addEventListener("click", (event) => { if (event.target === photoViewer) photoViewer.close(); });
  photoViewerImage.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    photoViewerImage.setPointerCapture(event.pointerId);
    photoPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (photoPointers.size === 1) photoDragStart = { x: event.clientX, y: event.clientY, offsetX: photoOffsetX, offsetY: photoOffsetY };
    if (photoPointers.size === 2) {
      const points = [...photoPointers.values()];
      photoPinchStart = { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), scale: photoScale };
      photoDragStart = null;
    }
  });
  photoViewerImage.addEventListener("pointermove", (event) => {
    if (!photoPointers.has(event.pointerId)) return;
    photoPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (photoPointers.size >= 2 && photoPinchStart) {
      const points = [...photoPointers.values()];
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      photoScale = Math.max(1, Math.min(5, photoPinchStart.scale * distance / Math.max(photoPinchStart.distance, 1)));
      if (photoScale === 1) { photoOffsetX = 0; photoOffsetY = 0; }
      applyPhotoTransform();
    } else if (photoPointers.size === 1 && photoDragStart && photoScale > 1) {
      photoOffsetX = photoDragStart.offsetX + event.clientX - photoDragStart.x;
      photoOffsetY = photoDragStart.offsetY + event.clientY - photoDragStart.y;
      applyPhotoTransform();
    }
  });
  const finishPhotoPointer = (event) => {
    if (photoPointers.has(event.pointerId)) photoPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const point = photoPointers.get(event.pointerId);
    photoPointers.delete(event.pointerId);
    if (photoPointers.size < 2) photoPinchStart = null;
    if (!photoPointers.size && point && photoDragStart && photoScale === 1) {
      const deltaX = point.x - photoDragStart.x;
      if (Math.abs(deltaX) > 55) showPhotoAt(photoGalleryIndex + (deltaX < 0 ? 1 : -1));
    }
    if (!photoPointers.size) photoDragStart = null;
  };
  photoViewerImage.addEventListener("pointerup", finishPhotoPointer);
  photoViewerImage.addEventListener("pointercancel", finishPhotoPointer);
  let typingChannel = null;
  let typingConversationId = null;
  let typingChannelReady = false;
  let typingMode = null;
  let typingStartedAt = 0;
  let rewriteCount = 0;
  let typingIdleTimer = null;
  let overthinkingTimer = null;
  const updateTypingIndicator = () => {
    if (!typingIndicator || !typingChannel || !typingChannelReady) {
      if (typingIndicator) typingIndicator.hidden = true;
      return;
    }
    const presence = typingChannel.presenceState();
    const remoteStates = Object.entries(presence)
      .filter(([userId]) => userId !== session.user.id)
      .flatMap(([userId, states]) => states.map((state) => ({ ...state, userId })))
      .filter((state) => state.active && state.mode);
    const mode = remoteStates.some((state) => state.mode === "overthinking")
      ? "overthinking"
      : remoteStates.length
        ? "typing"
        : null;
    if (!mode) {
      typingIndicator.hidden = true;
      return;
    }
    const conversation = conversations.find((item) => item.conversation_id === typingConversationId);
    const senderName = isGroup(conversation)
      ? memberLabel(remoteStates[0].userId)
      : identityLabel(conversation, "Someone");
    typingIndicatorText.textContent = `${senderName} is ${mode === "overthinking" ? "overthinking" : "typing"}…`;
    typingIndicator.classList.toggle("is-overthinking", mode === "overthinking");
    typingIndicator.hidden = false;
  };
  const publishTypingMode = (mode, force = false) => {
    if (!force && typingMode === mode) return;
    typingMode = mode;
    if (!typingChannel || !typingChannelReady || !session) return;
    void typingChannel.track({ active: Boolean(mode), mode })
      .then((result) => {
        if (result !== "ok") console.error(`Typing presence update failed (${result}).`);
      })
      .catch((error) => console.error("Typing presence update failed.", error));
  };
  const clearTypingDraft = () => {
    if (typingIdleTimer !== null) window.clearTimeout(typingIdleTimer);
    if (overthinkingTimer !== null) window.clearTimeout(overthinkingTimer);
    typingIdleTimer = null;
    overthinkingTimer = null;
    typingStartedAt = 0;
    rewriteCount = 0;
    publishTypingMode(null, true);
  };
  const getCurrentTypingMode = () => (
    rewriteCount >= 3 || Date.now() - typingStartedAt >= MESSAGES.typingOverthinkingMs ? "overthinking" : "typing"
  );
  const recordTypingActivity = () => {
    if (!currentId || !session || !body.value.trim()) {
      clearTypingDraft();
      return;
    }
    if (!typingStartedAt) {
      typingStartedAt = Date.now();
      rewriteCount = 0;
      overthinkingTimer = window.setTimeout(() => {
        if (body.value.trim() && document.visibilityState === "visible") {
          publishTypingMode(getCurrentTypingMode());
        }
      }, MESSAGES.typingOverthinkingMs);
    }
    publishTypingMode(getCurrentTypingMode());
    if (typingIdleTimer !== null) window.clearTimeout(typingIdleTimer);
    typingIdleTimer = window.setTimeout(() => {
      publishTypingMode(null);
      typingStartedAt = 0;
      rewriteCount = 0;
      overthinkingTimer = null;
    }, MESSAGES.typingIdleMs);
  };
  const setTypingConversation = (conversationId) => {
    const nextConversationId = conversationId || null;
    if (typingConversationId === nextConversationId) return;
    clearTypingDraft();
    if (typingChannel) {
      const previousChannel = typingChannel;
      typingChannel = null;
      typingChannelReady = false;
      void supabase.removeChannel(previousChannel);
    }
    typingConversationId = nextConversationId;
    typingIndicator.hidden = true;
    if (!nextConversationId || !session) return;
    const channel = supabase.channel(`direct-typing:${nextConversationId}`, {
      config: { private: true, presence: { key: session.user.id } },
    });
    typingChannel = channel;
    channel
      .on("presence", { event: "sync" }, updateTypingIndicator)
      .on("presence", { event: "join" }, updateTypingIndicator)
      .on("presence", { event: "leave" }, updateTypingIndicator)
      .subscribe((channelStatus) => {
        if (typingChannel !== channel) return;
        if (channelStatus === "SUBSCRIBED") {
          typingChannelReady = true;
          updateTypingIndicator();
        } else if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Typing presence is unavailable (${channelStatus}).`);
        }
      });
  };
  const syncMobileView = () => {
    if (!layout) return;
    layout.classList.toggle("is-mobile-thread", Boolean(currentId));
  };
  const applyConversationFilters = () => {
    const query = conversationSearch?.value.trim().toLocaleLowerCase() || "";
    const filter = conversationFilter?.value || "all";
    const rows = [...list.querySelectorAll(".conversation-item")];
    rows.forEach((row) => {
      const conversation = conversations.find((item) => item.conversation_id === row.dataset.conversationId);
      const preference = conversationPreferences.get(row.dataset.conversationId) || {};
      const archived = Boolean(preference.is_archived);
      const matchesQuery = !query || `${conversation?.display_name || ""} ${conversation?.username || ""} ${conversation?.group_name || ""} ${(conversation?.member_usernames || []).join(" ")} ${conversation?.last_message || ""}`.toLocaleLowerCase().includes(query);
      const folderId = filter.startsWith("folder:") ? filter.slice(7) : "";
      const matchesFilter = filter === "archived" ? archived : filter === "unread" ? !archived && Number(conversation?.unread_count) > 0 : filter === "pinned" ? !archived && Boolean(preference.is_pinned) : folderId ? !archived && chatInFolder(folderById(folderId), row.dataset.conversationId) : !archived;
      row.hidden = !matchesQuery || !matchesFilter;
    });
    let empty = list.querySelector(".conversation-filter-empty");
    if (!empty && conversations.length) { empty = document.createElement("p"); empty.className = "empty-conversations conversation-filter-empty"; list.append(empty); }
    if (empty) { empty.hidden = rows.some((row) => !row.hidden); empty.textContent = filter === "archived" ? "No archived conversations." : filter === "unread" ? "No unread conversations." : filter === "pinned" ? MESSAGES.pinChat.search.empty : filter.startsWith("folder:") ? FOLDERS.labels.empty : "No conversations match your search."; }
  };
  const syncFeatureControls = () => {
    const searchTools = document.querySelector(".conversation-tools");
    if (searchTools) searchTools.hidden = messageFeatures.inboxSearch === false;
    const pinSearchOn = messageFeatures.pinChatSearch !== false
      && messageFeatures.pinChat !== false
      && messageFeatures.inboxSearch !== false;
    pinnedFilterOption.hidden = !pinSearchOn;
    if (!pinSearchOn && conversationFilter?.value === "pinned") {
      conversationFilter.value = "all";
      applyConversationFilters();
    }
    if (archiveButton) archiveButton.hidden = messageFeatures.archive === false;
    syncMuteControls();
    syncPinChatControls();
    syncCopyChatControls();
    renderUnreadDigest();
    renderChatFolders();
    if (groupVoiceButton) groupVoiceButton.hidden = messageFeatures.groupCalls === false;
    if (groupVideoButton) groupVideoButton.hidden = messageFeatures.groupCalls === false;
    if (settingsButton) settingsButton.hidden = messageFeatures.archive === false
      && messageFeatures.mute === false && messageFeatures.groupCalls === false
      && messageFeatures.pinChat === false
      && messageFeatures.chatFolders === false;
    list.querySelectorAll(".conversation-delete").forEach((button) => { button.hidden = messageFeatures.conversationDeletion === false; });
    const attachLabel = document.querySelector(".attachment-button");
    if (attachLabel) attachLabel.hidden = messageFeatures.attachments === false;
    syncThreadSearchBar();
    syncStarredToggle();
    syncMediaGallery();
    syncChatActivity();
    syncThreadInfo();
    syncSharedList();
    syncSharedAlbums();
    syncPlanBoard();
    syncAnnouncements();
    renderSavedReplies();
    renderScheduled();
    if (newGroupToggle) {
      newGroupToggle.textContent = MESSAGES.groups.labels.newGroup;
      newGroupToggle.hidden = messageFeatures.groups === false;
      if (newGroupToggle.hidden && groupCreatePanel) groupCreatePanel.hidden = true;
    }
    syncGroupControls();
    if (jamInChatButton) {
      jamInChatButton.textContent = MESSAGES.jamInChat.labels.start;
      jamInChatButton.hidden = messageFeatures.jamInChat === false;
      jamInChatButton.disabled = !currentId || jamInChatBusy;
    }
    if (exportChatButton) {
      exportChatButton.textContent = exportChatBusy
        ? MESSAGES.export.labels.exporting : MESSAGES.export.labels.button;
      exportChatButton.hidden = messageFeatures.export === false;
      exportChatButton.disabled = !currentId || exportChatBusy;
    }
    syncDisappearingControls();
    syncChatWallpaperControls();
    if (settingsButton && (messageFeatures.jamInChat !== false
        || messageFeatures.export !== false
        || messageFeatures.disappearing !== false
        || messageFeatures.chatWallpaper !== false
        || messageFeatures.pinChat !== false
        || messageFeatures.chatFolders !== false
        || messageFeatures.copyChat !== false
        || messageFeatures.mediaGallery !== false
        || messageFeatures.chatActivity !== false
        || messageFeatures.threadInfo !== false
        || messageFeatures.sharedList !== false
        || messageFeatures.sharedAlbum !== false
        || messageFeatures.groupAnnouncements !== false)) {
      settingsButton.hidden = false;
    }
  };
  conversationSearch?.addEventListener("input", () => {
    applyConversationFilters(); countPinChatSearch();
  });
  conversationFilter?.addEventListener("change", () => {
    pinChatSearchCountedKey = "";
    applyConversationFilters(); countPinChatSearch();
  });
  const updateConversationPreference = async (key, value) => {
    const patch = typeof key === "object" && key !== null ? key : { [key]: value };
    if (!currentId || !session) return false;
    const preference = { ...(conversationPreferences.get(currentId) || {}), ...patch };
    const { error } = await supabase.from(TABLES.directConversationPreferences).upsert({
      conversation_id: currentId, user_id: session.user.id, ...preference,
    }, { onConflict: "conversation_id,user_id" });
    if (error) { status.textContent = `Could not update this conversation: ${error.message}`; return false; }
    conversationPreferences.set(currentId, preference);
    archiveButton.textContent = preference.is_archived ? "Unarchive" : "Archive";
    syncMuteControls();
    syncPinChatControls();
    if (patch.is_archived && conversationFilter?.value !== "archived") {
      saveConversationDraft();
      currentId = ""; body.value = ""; selectedAttachments = []; renderAttachmentChips();
      setTypingConversation(""); history.replaceState(null, "", "/people"); syncMobileView(); void renderThread();
    }
    applyConversationFilters();
    void refreshPresence();
    return true;
  };
  const setMuteDuration = async (option) => {
    const mutedUntil = option.hours == null
      ? null
      : new Date(Date.now() + option.hours * 60 * 60 * 1000).toISOString();
    const saved = await updateConversationPreference(
      { is_muted: true, muted_until: mutedUntil });
    if (!saved) { status.textContent = MESSAGES.muteDurations.labels.failed; return; }
    status.textContent = mutedUntil
      ? MESSAGES.muteDurations.labels.mutedUntil.replace("{time}",
        new Date(mutedUntil).toLocaleTimeString("en-IN",
          { hour: "numeric", minute: "2-digit" }))
      : MESSAGES.muteDurations.labels.mutedForever;
    // Count-only for Admin; a counting hiccup never un-mutes the chat.
    try {
      await supabase.rpc(RPCS.recordMessageMuteDuration, { p_choice: option.id });
    } catch { /* counter only */ }
  };
  const closeSettingsMenu = () => {
    if (settingsMenu) settingsMenu.hidden = true;
    settingsButton?.setAttribute("aria-expanded", "false");
  };
  settingsButton?.addEventListener("click", () => {
    if (!settingsMenu) return;
    settingsMenu.hidden = !settingsMenu.hidden;
    settingsButton.setAttribute("aria-expanded", String(!settingsMenu.hidden));
  });
  document.addEventListener("click", (event) => {
    if (settingsMenu && !settingsMenu.hidden && !event.target.closest(".thread-settings")) closeSettingsMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSettingsMenu();
  });
  archiveButton?.addEventListener("click", () => { closeSettingsMenu(); void updateConversationPreference("is_archived", !conversationPreferences.get(currentId)?.is_archived); });
  pinChatButton.addEventListener("click", async () => {
    closeSettingsMenu();
    const pinned = Boolean(
      conversationPreferences.get(currentId)?.is_pinned);
    pinChatButton.disabled = true;
    const saved = await updateConversationPreference(
      "is_pinned", !pinned);
    if (!saved) {
      status.textContent = MESSAGES.pinChat.labels.failed;
      syncPinChatControls();
      return;
    }
    status.textContent = pinned
      ? MESSAGES.pinChat.labels.undone : MESSAGES.pinChat.labels.done;
    if (!pinned) {
      // Count-only for Admin; never which chat.
      try { await supabase.rpc(RPCS.recordMessagePinChat); }
      catch { /* counter only */ }
    }
    await loadConversations(false);
  });
  copyChatButton.addEventListener("click", async () => {
    closeSettingsMenu();
    const conversation = conversations.find(
      (item) => item.conversation_id === currentId);
    if (!conversation || messageFeatures.copyChat === false) return;
    const text = isGroup(conversation)
      ? MESSAGES.copyChat.nameOnlyLine.replace(
          "{name}", conversationLabel(conversation))
      : conversation.username
        ? MESSAGES.copyChat.directLine
            .replace("{name}", conversation.display_name
              || conversationLabel(conversation))
            .replace("{username}", conversation.username)
        : MESSAGES.copyChat.nameOnlyLine.replace(
            "{name}", conversationLabel(conversation));
    copyChatButton.disabled = true;
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = MESSAGES.copyChat.labels.copied;
      // Count only; never which chat or the copied text.
      void supabase.rpc(RPCS.recordMessageCopyChat)
        .then(() => {}, () => {});
    } catch {
      status.textContent = MESSAGES.copyChat.labels.failed;
    } finally {
      copyChatButton.disabled = !currentId;
    }
  });
  muteButton?.addEventListener("click", () => {
    closeSettingsMenu();
    if (isEffectivelyMuted(conversationPreferences.get(currentId))) {
      void updateConversationPreference({ is_muted: false, muted_until: null })
        .then((saved) => {
          if (saved) status.textContent = MESSAGES.muteDurations.labels.unmuted;
        });
    } else {
      // Durations off: the plain Mute is a forever mute, as before.
      void updateConversationPreference({ is_muted: true, muted_until: null });
    }
  });
  if (muteButton) {
    // Inserted after the Mute button, so build in reverse to keep
    // the central option order in the menu.
    for (const option of [...MESSAGES.muteDurations.options].reverse()) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = option.label;
      button.disabled = true;
      button.addEventListener("click", () => {
        closeSettingsMenu();
        void setMuteDuration(option);
      });
      muteButton.after(button);
      muteDurationButtons.push(button);
    }
  }
  if (exportChatButton) {
    for (const option of [...MESSAGES.disappearing.options].reverse()) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.disabled = true;
      button.addEventListener("click", () => {
        closeSettingsMenu();
        void setDisappearingTimer(option);
      });
      exportChatButton.before(button);
      disappearingButtons.push({ button, option });
    }
    disappearingButtons.reverse();
  }
  if (exportChatButton) {
    for (const option of [...chatWallpaperOptions()].reverse()) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.disabled = true;
      button.addEventListener("click", () => {
        closeSettingsMenu();
        void setChatWallpaper(option);
      });
      exportChatButton.before(button);
      chatWallpaperButtons.push({ button, option });
    }
    chatWallpaperButtons.reverse();
  }
  groupVoiceButton?.addEventListener("click", closeSettingsMenu);
  groupVideoButton?.addEventListener("click", closeSettingsMenu);
  olderButton?.addEventListener("click", () => void loadOlderMessages());
  jumpButton?.addEventListener("click", () => thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" }));
  thread.addEventListener("scroll", () => {
    const atBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 72;
    if (atBottom) jumpButton.hidden = true;
    syncOlderButtonVisibility();
    if (thread.scrollTop <= 24 && hasOlderMessages && !loadingOlder) void loadOlderMessages();
  }, { passive: true });
  const currentConversation = () => conversations.find((item) => item.conversation_id === currentId) || null;
  const syncGroupControls = () => {
    const group = isGroup(currentConversation());
    if (groupMembersButton) { groupMembersButton.hidden = !group; groupMembersButton.textContent = MESSAGES.groups.labels.members; }
    if (groupLeaveButton) { groupLeaveButton.hidden = !group; groupLeaveButton.textContent = MESSAGES.groups.labels.leave; }
    if (!group) { groupPanelOpen = false; if (groupMembersBar) { groupMembersBar.hidden = true; groupMembersBar.replaceChildren(); } }
  };
  const loadGroupMembers = async (conversationId) => {
    if (!conversationId) { groupMembers = []; groupMembersFor = null; return groupMembers; }
    const [{ data, error }, stateResult] = await Promise.all([
      supabase.rpc(RPCS.listGroupMembers, { p_conversation_id: conversationId }),
      supabase.rpc(RPCS.groupAdminState, { p_conversation_id: conversationId }),
    ]);
    if (error) { console.error("Group members could not be loaded.", error); return groupMembers; }
    if (currentId === conversationId) {
      groupMembers = data || []; groupMembersFor = conversationId;
      const mine = groupMembers.find((item) => item.user_id === session?.user?.id);
      groupAdminState = stateResult.error || !stateResult.data
        ? { description: "", myRole: mine?.role || "member", enabled: messageFeatures.groupAdmins !== false }
        : { description: stateResult.data.description || "",
            myRole: stateResult.data.myRole || mine?.role || "member",
            enabled: stateResult.data.enabled !== false };
    }
    return data || [];
  };
  const groupStatus = (text) => { status.textContent = text; };
  const renderGroupPanel = () => {
    if (!groupMembersBar) return;
    const conversation = currentConversation();
    groupMembersBar.hidden = !groupPanelOpen || !isGroup(conversation);
    if (groupMembersBar.hidden) { groupMembersBar.replaceChildren(); return; }
    const labels = MESSAGES.groups.labels;
    const roleLabels = MESSAGES.groups.roles.labels;
    const rolesOn = messageFeatures.groupAdmins !== false && groupAdminState.enabled !== false;
    const myRole = groupAdminState.myRole || (conversation.is_creator ? "creator" : "member");
    const canManage = conversation.is_creator || (rolesOn && myRole === "admin");
    const title = document.createElement("span");
    title.className = "pinned-bar-label";
    title.textContent = `${labels.members} \u00b7 ${labels.memberCount.replace("{count}", String(groupMembers.length))}`;
    const descriptionRow = [];
    if (rolesOn && groupAdminState.description) {
      const item = document.createElement("span");
      item.className = "pinned-item";
      const name = document.createElement("strong");
      name.textContent = roleLabels.description;
      const meta = document.createElement("span");
      meta.textContent = groupAdminState.description;
      item.append(name, meta);
      descriptionRow.push(item);
    }
    const rows = groupMembers.map((member) => {
      const item = document.createElement("span");
      item.className = "pinned-item";
      const name = document.createElement("strong");
      name.textContent = member.user_id === session.user.id ? `${labels.you} (@${member.username})` : `@${member.username}`;
      const meta = document.createElement("span");
      const online = isPresenceOnline(presenceCache.get(member.user_id));
      const roleText = rolesOn
        ? (roleLabels[member.role] || roleLabels.member)
        : (member.role === "creator" ? labels.creator : "");
      meta.textContent = [roleText, online ? labels.online : labels.offline].filter(Boolean).join(" \u00b7 ");
      item.append(name, meta);
      if (rolesOn && conversation.is_creator && member.role !== "creator"
          && messageFeatures.groups !== false) {
        const roleButton = document.createElement("button");
        roleButton.type = "button"; roleButton.className = "pinned-unpin";
        const nextRole = member.role === "admin" ? "member" : "admin";
        roleButton.textContent = nextRole === "admin" ? roleLabels.makeAdmin : roleLabels.removeAdmin;
        roleButton.addEventListener("click", async () => {
          roleButton.disabled = true;
          const { data, error } = await supabase.rpc(RPCS.setGroupMemberRole,
            { p_conversation_id: currentId, p_user_id: member.user_id, p_role: nextRole });
          if (error || data?.status !== "updated") {
            roleButton.disabled = false;
            groupStatus(data?.status === "disabled" ? labels.off : roleLabels.roleFailed);
            return;
          }
          groupStatus(roleLabels.roleChanged
            .replace("{name}", `@${member.username}`)
            .replace("{role}", roleLabels[nextRole]));
          await loadGroupMembers(currentId); renderGroupPanel();
        });
        item.append(roleButton);
      }
      const canRemove = canManage && member.user_id !== session.user.id
        && member.role !== "creator"
        && (conversation.is_creator || member.role === "member");
      if (canRemove) {
        const remove = document.createElement("button");
        remove.type = "button"; remove.className = "pinned-unpin";
        remove.textContent = labels.remove;
        remove.addEventListener("click", async () => {
          if (!window.confirm(labels.removeConfirm.replace("{name}", `@${member.username}`))) return;
          remove.disabled = true;
          const { data, error } = await supabase.rpc(RPCS.removeGroupMember, { p_conversation_id: currentId, p_user_id: member.user_id });
          if (error || data?.status !== "removed") { remove.disabled = false; groupStatus(labels.removeFailed); return; }
          groupStatus(labels.removed.replace("{name}", `@${member.username}`));
          await loadGroupMembers(currentId); renderGroupPanel(); void loadConversations(false);
        });
        item.append(remove);
      }
      return item;
    });
    const controls = [];
    if (canManage && messageFeatures.groups !== false) {
      const addInput = document.createElement("input");
      addInput.type = "text"; addInput.placeholder = labels.addPlaceholder;
      addInput.setAttribute("aria-label", labels.addPlaceholder);
      const add = document.createElement("button");
      add.type = "button"; add.className = "pinned-jump"; add.textContent = labels.add;
      add.addEventListener("click", async () => {
        const username = addInput.value.trim().replace(/^@+/, "").toLowerCase();
        if (!username) return;
        add.disabled = true;
        const { data, error } = await supabase.rpc(RPCS.addGroupMember, { p_conversation_id: currentId, p_username: username });
        add.disabled = false;
        if (error) { groupStatus(labels.addFailed); return; }
        if (data?.status === "added") {
          groupStatus(labels.added.replace("{name}", `@${username}`));
          await loadGroupMembers(currentId); renderGroupPanel(); void loadConversations(false);
        } else if (data?.status === "already_member") groupStatus(labels.alreadyMember.replace("{name}", `@${username}`));
        else if (data?.status === "unknown") groupStatus(labels.addUnknown.replace("{name}", `@${username}`));
        else if (data?.status === "too_many") groupStatus(labels.tooMany.replace("{max}", String(MESSAGES.groups.maxMembers)));
        else if (data?.status === "disabled") groupStatus(labels.off);
        else groupStatus(labels.addFailed);
      });
      const renameInput = document.createElement("input");
      renameInput.type = "text"; renameInput.value = conversation.group_name || "";
      renameInput.maxLength = MESSAGES.groups.nameMaxLength;
      renameInput.setAttribute("aria-label", labels.rename);
      const rename = document.createElement("button");
      rename.type = "button"; rename.className = "pinned-jump"; rename.textContent = labels.rename;
      rename.addEventListener("click", async () => {
        const name = renameInput.value.trim();
        if (!name) { groupStatus(labels.invalidName); return; }
        rename.disabled = true;
        const { data, error } = await supabase.rpc(RPCS.renameGroupConversation, { p_conversation_id: currentId, p_name: name });
        rename.disabled = false;
        if (error || data?.status !== "renamed") { groupStatus(data?.status === "disabled" ? labels.off : labels.renameFailed); return; }
        groupStatus(labels.renamed);
        await loadConversations(false); renderGroupPanel();
      });
      const addRow = document.createElement("span"); addRow.className = "pinned-item"; addRow.append(addInput, add);
      const renameRow = document.createElement("span"); renameRow.className = "pinned-item"; renameRow.append(renameInput, rename);
      controls.push(addRow, renameRow);
      if (rolesOn) {
        const descriptionInput = document.createElement("input");
        descriptionInput.type = "text";
        descriptionInput.value = groupAdminState.description || "";
        descriptionInput.maxLength = MESSAGES.groups.roles.descriptionMaxLength;
        descriptionInput.placeholder = roleLabels.descriptionPlaceholder;
        descriptionInput.setAttribute("aria-label", roleLabels.description);
        const saveDescription = document.createElement("button");
        saveDescription.type = "button"; saveDescription.className = "pinned-jump";
        saveDescription.textContent = roleLabels.saveDescription;
        saveDescription.addEventListener("click", async () => {
          saveDescription.disabled = true;
          const { data, error } = await supabase.rpc(RPCS.setGroupDescription,
            { p_conversation_id: currentId, p_description: descriptionInput.value.trim() });
          saveDescription.disabled = false;
          if (error || data?.status !== "saved") {
            groupStatus(data?.status === "disabled" ? labels.off : roleLabels.descriptionFailed);
            return;
          }
          groupStatus(descriptionInput.value.trim()
            ? roleLabels.descriptionSaved : roleLabels.descriptionCleared);
          await loadGroupMembers(currentId); renderGroupPanel();
        });
        const descriptionRowEl = document.createElement("span");
        descriptionRowEl.className = "pinned-item";
        descriptionRowEl.append(descriptionInput, saveDescription);
        controls.push(descriptionRowEl);
      }
    }
    groupMembersBar.replaceChildren(title, ...descriptionRow, ...rows, ...controls);
  };
  const leaveCurrentGroup = async () => {
    const conversation = currentConversation();
    if (!isGroup(conversation)) return;
    const labels = MESSAGES.groups.labels;
    if (!window.confirm(labels.leaveConfirm.replace("{name}", conversationLabel(conversation)))) return;
    const { data, error } = await supabase.rpc(RPCS.leaveGroupConversation, { p_conversation_id: currentId });
    if (error || !["left", "left_deleted"].includes(data?.status)) { groupStatus(labels.leaveFailed); return; }
    discardConversationDraft(currentId);
    groupStatus(labels.left.replace("{name}", conversationLabel(conversation)));
    currentId = ""; groupMembers = []; groupMembersFor = null; groupPanelOpen = false;
    body.value = ""; selectedAttachments = []; renderAttachmentChips();
    setTypingConversation("");
    history.replaceState(null, "", "/people");
    syncMobileView(); syncGroupControls();
    window.dispatchEvent(new Event("dayboard:unread-messages-changed"));
    await loadConversations();
  };
  groupMembersButton?.addEventListener("click", async () => {
    closeSettingsMenu();
    groupPanelOpen = !groupPanelOpen;
    if (groupPanelOpen) await loadGroupMembers(currentId);
    renderGroupPanel();
  });
  groupLeaveButton?.addEventListener("click", () => { closeSettingsMenu(); void leaveCurrentGroup(); });
  // Chat export (MESSAGES.export): download this conversation as
  // plain text, oldest first, same retention window as the thread.
  // Rows come through the same participant-only read as the thread;
  // the count RPC re-checks membership and the Admin toggle before
  // the file is made. Attachments are named, never included.
  exportChatButton?.addEventListener("click", async () => {
    closeSettingsMenu();
    const labels = MESSAGES.export.labels;
    if (!currentId || exportChatBusy) return;
    if (messageFeatures.export === false) { status.textContent = labels.off; return; }
    const conversationId = currentId;
    const conversation = conversations.find(
      (item) => item.conversation_id === conversationId);
    if (!conversation) return;
    exportChatBusy = true;
    syncFeatureControls();
    status.textContent = labels.exporting;
    try {
      if (isGroup(conversation) && groupMembersFor !== conversationId) {
        await loadGroupMembers(conversationId);
      }
      const cutoff = new Date(
        Date.now() - messageRetentionDays * 86400000).toISOString();
      const { data: rows, error } = await fetchAllRows((from, to) => supabase
        .from(TABLES.directMessages)
        .select("id,sender_id,body,created_at,deleted_at,attachment_name")
        .eq("conversation_id", conversationId)
        .gte("created_at", cutoff)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to));
      if (error) throw error;
      if (!rows?.length) { status.textContent = labels.empty; return; }
      const recorded = await supabase.rpc(RPCS.recordMessageExport,
        { p_conversation_id: conversationId });
      if (recorded.error) throw recorded.error;
      const when = (value) => new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata", day: "numeric", month: "short",
        year: "numeric", hour: "numeric", minute: "2-digit",
      }).format(new Date(value));
      const sender = (row) => {
        if (row.sender_id === session.user.id) return labels.you;
        if (isGroup(conversation)) {
          const member = groupMembers.find(
            (item) => item.user_id === row.sender_id);
          return member?.username ? `@${member.username}` : labels.unknownSender;
        }
        return identityLabel(conversation);
      };
      const name = conversationLabel(conversation);
      const lines = [
        labels.header.replace("{name}", name),
        labels.exportedLine.replace("{when}", when(new Date())),
        "",
        ...rows.map((row) => {
          const parts = [];
          const text = row.deleted_at ? labels.deleted : (row.body || "").trim();
          if (text && text !== row.attachment_name) parts.push(text);
          if (!row.deleted_at && row.attachment_name) {
            parts.push(labels.attachment.replace("{name}", row.attachment_name));
          }
          return labels.line
            .replace("{when}", when(row.created_at))
            .replace("{sender}", sender(row))
            .replace("{text}", parts.join(" ") || labels.deleted);
        }),
      ];
      const blob = new Blob([`${lines.join("\n")}\n`],
        { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = labels.fileName.replace("{name}",
        name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
        || "chat");
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      status.textContent = rows.length === 1 ? labels.doneOne
        : labels.done.replace("{count}", String(rows.length));
    } catch {
      status.textContent = labels.failed;
    } finally {
      exportChatBusy = false;
      syncFeatureControls();
    }
  });
  // Jam in chat (MESSAGES.jamInChat): the server creates/reuses the
  // host's one Jam room and posts the Join Jam message in this chat;
  // the reply status is shown honestly (created / already hosting /
  // already in another room / off).
  jamInChatButton?.addEventListener("click", async () => {
    closeSettingsMenu();
    const labels = MESSAGES.jamInChat.labels;
    if (!currentId || jamInChatBusy) return;
    if (messageFeatures.jamInChat === false) { status.textContent = labels.off; return; }
    jamInChatBusy = true;
    if (jamInChatButton) { jamInChatButton.disabled = true; jamInChatButton.textContent = labels.starting; }
    status.textContent = labels.starting;
    const conversationId = currentId;
    try {
      const { data, error } = await supabase.rpc(RPCS.startJamInChat,
        { p_conversation_id: conversationId });
      if (error) throw error;
      const fill = (text) => text.replace("{code}", data?.code || "");
      if (data?.status === "created") status.textContent = fill(labels.created);
      else if (data?.status === "already_hosting") status.textContent = fill(labels.alreadyHosting);
      else if (data?.status === "already_posted") status.textContent = fill(labels.alreadyPosted);
      else if (data?.status === "in_other_room") status.textContent = fill(labels.inOtherRoom);
      else if (data?.status === "disabled") status.textContent = labels.off;
      else status.textContent = labels.failed;
      if (data?.messageId) {
        void sendPushEvent(supabase, { action: "message", messageId: data.messageId });
        if (currentId === conversationId) await renderThread();
        void loadConversations(false);
      }
    } catch {
      status.textContent = labels.failed;
    } finally {
      jamInChatBusy = false;
      syncFeatureControls();
    }
  });
  const renderGroupCreatePanel = () => {
    if (!groupCreatePanel) return;
    const labels = MESSAGES.groups.labels;
    const title = document.createElement("span");
    title.className = "pinned-bar-label"; title.textContent = labels.createTitle;
    const nameInput = document.createElement("input");
    nameInput.type = "text"; nameInput.placeholder = labels.namePlaceholder;
    nameInput.maxLength = MESSAGES.groups.nameMaxLength;
    nameInput.setAttribute("aria-label", labels.namePlaceholder);
    const membersInput = document.createElement("input");
    membersInput.type = "text"; membersInput.placeholder = labels.membersPlaceholder;
    membersInput.setAttribute("aria-label", labels.membersPlaceholder);
    const hint = document.createElement("span"); hint.textContent = labels.membersHint;
    const create = document.createElement("button");
    create.type = "button"; create.className = "pinned-jump"; create.textContent = labels.create;
    const cancel = document.createElement("button");
    cancel.type = "button"; cancel.className = "pinned-unpin"; cancel.textContent = labels.cancel;
    cancel.addEventListener("click", () => { groupCreatePanel.hidden = true; newGroupToggle?.setAttribute("aria-expanded", "false"); });
    create.addEventListener("click", async () => {
      const name = nameInput.value.trim();
      const usernames = membersInput.value.split(/[\s,]+/).map((item) => item.trim().replace(/^@+/, "").toLowerCase()).filter(Boolean);
      if (!name) { groupStatus(labels.invalidName); return; }
      if (new Set(usernames).size < 2) { groupStatus(labels.tooFew); return; }
      create.disabled = true; groupStatus(labels.creating);
      const { data, error } = await supabase.rpc(RPCS.createGroupConversation, { p_name: name, p_usernames: usernames });
      create.disabled = false;
      if (error) { groupStatus(labels.failed); return; }
      if (data?.status === "created") {
        groupCreatePanel.hidden = true;
        newGroupToggle?.setAttribute("aria-expanded", "false");
        groupStatus(labels.created);
        currentId = data.conversationId;
        history.replaceState(null, "", `?c=${encodeURIComponent(currentId)}`);
        await loadConversations();
        syncMobileView();
      } else if (data?.status === "unknown") groupStatus(labels.unknown.replace("{names}", (data.usernames || []).map((item) => `@${item}`).join(", ")));
      else if (data?.status === "too_few") groupStatus(labels.tooFew);
      else if (data?.status === "too_many") groupStatus(labels.tooMany.replace("{max}", String(MESSAGES.groups.maxMembers)));
      else if (data?.status === "invalid_name") groupStatus(labels.invalidName);
      else if (data?.status === "disabled") groupStatus(labels.off);
      else groupStatus(labels.failed);
    });
    const nameRow = document.createElement("span"); nameRow.className = "pinned-item"; nameRow.append(nameInput);
    const membersRow = document.createElement("span"); membersRow.className = "pinned-item"; membersRow.append(membersInput);
    const actions = document.createElement("span"); actions.className = "pinned-item"; actions.append(create, cancel);
    groupCreatePanel.replaceChildren(title, nameRow, membersRow, hint, actions);
  };
  newGroupToggle?.addEventListener("click", () => {
    if (!groupCreatePanel) return;
    groupCreatePanel.hidden = !groupCreatePanel.hidden;
    newGroupToggle.setAttribute("aria-expanded", String(!groupCreatePanel.hidden));
    if (!groupCreatePanel.hidden) renderGroupCreatePanel();
  });
  const isImageFile = (file) => file.type.startsWith("image/") || MESSAGES.imageExtensions.includes((file.name.split(".").pop() || "").toLowerCase());
  const renderAttachmentChips = () => {
    attachmentPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    attachmentPreviewUrls = [];
    attachmentName.replaceChildren();
    selectedAttachments.forEach((file, index) => {
      const chip = document.createElement("span"); chip.className = "attachment-chip";
      if (isImageFile(file)) {
        chip.classList.add("has-image-preview");
        const preview = document.createElement("img");
        const previewUrl = URL.createObjectURL(file);
        attachmentPreviewUrls.push(previewUrl);
        preview.src = previewUrl;
        preview.alt = `Photo preview: ${file.name}`;
        preview.title = file.name;
        preview.addEventListener("error", () => { chip.classList.remove("has-image-preview"); preview.remove(); const filename = document.createElement("span"); filename.textContent = file.name; filename.title = file.name; chip.prepend(filename); }, { once: true });
        chip.append(preview);
      } else {
        const filename = document.createElement("span"); filename.textContent = file.name; filename.title = file.name;
        chip.append(filename);
      }
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "attachment-chip-remove"; remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${file.name}`); remove.title = `Remove ${file.name}`;
      remove.disabled = sendInProgress;
      remove.addEventListener("click", () => { selectedAttachments.splice(index, 1); renderAttachmentChips(); updateComposerState(); attachmentInput.focus(); });
      chip.append(remove); attachmentName.append(chip);
    });
  };
  const compressPhoto = async (file) => {
    if (!isImageFile(file) || file.type === "image/gif") return file;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, MESSAGES.photoMaxDimension / Math.max(bitmap.width, bitmap.height));
      if (scale === 1 && file.size <= MESSAGES.photoCompressAboveBytes && MESSAGES.webSafeImageTypes.includes(file.type)) { bitmap.close(); return file; }
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", MESSAGES.photoQuality));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
    } catch { return file; }
  };
  const addSelectedFiles = async (incoming) => {
    const uniqueIncoming = incoming.filter((file) => !selectedAttachments.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified));
    const availableSlots = Math.max(0, maxAttachmentCount - selectedAttachments.length);
    if (uniqueIncoming.length > availableSlots) status.textContent = `You can attach up to ${maxAttachmentCount} files to one message.`;
    const accepted = uniqueIncoming.slice(0, availableSlots);
    const startIndex = selectedAttachments.length;
    selectedAttachments.push(...accepted);
    renderAttachmentChips();
    updateComposerState();
    if (accepted.some(isImageFile)) status.textContent = "Preparing photo…";
    const prepared = await Promise.all(accepted.map(compressPhoto));
    prepared.forEach((file, index) => { if (selectedAttachments[startIndex + index] === accepted[index]) selectedAttachments[startIndex + index] = file; });
    if (status.textContent === "Preparing photo…") status.textContent = "";
    renderAttachmentChips();
    updateComposerState();
    return uniqueIncoming.length <= availableSlots;
  };
  attachmentInput?.addEventListener("change", () => {
    void addSelectedFiles([...(attachmentInput.files || [])]);
    attachmentInput.value = "";
  });
  body.addEventListener("paste", async (event) => {
    const clipboardItems = [...(event.clipboardData?.items || [])];
    const pastedImages = clipboardItems
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item, index) => {
        const blob = item.getAsFile();
        if (!blob) return null;
        const extension = blob.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
        const name = `pasted-image-${Date.now()}-${index + 1}.${extension}`;
        return new File([blob], name, { type: blob.type, lastModified: Date.now() });
      })
      .filter(Boolean);
    if (!pastedImages.length) return;
    event.preventDefault();
    if (messageFeatures.attachments === false) {
      status.textContent = "Photo attachments are currently unavailable.";
      return;
    }
    if (await addSelectedFiles(pastedImages)) status.textContent = "Photo added. Send your message when you’re ready.";
  });
  back?.addEventListener("click", () => {
    saveConversationDraft();
    currentId = "";
    body.value = ""; selectedAttachments = []; renderAttachmentChips();
    setTypingConversation("");
    history.replaceState(null, "", "/people");
    syncMobileView();
    void renderThread();
  });
  body.addEventListener("beforeinput", (event) => {
    if (event.inputType?.startsWith("delete") && body.value.trim()) rewriteCount += 1;
  });
  body.addEventListener("input", () => {
    resizeComposer();
    saveConversationDraft();
    recordTypingActivity();
    updateComposerState();
  });
  window.addEventListener("pagehide", () => saveConversationDraft());
  resizeComposer();
  const markConversationRead = async (conversationId) => {
    const conversation = conversations.find((item) => item.conversation_id === conversationId);
    if (conversation) {
      conversation.unread_count = 0;
      const row = [...list.children].find((item) => item.dataset.conversationId === conversationId);
      row?.querySelector(".unread-count")?.remove();
    }
    const { error } = await supabase.rpc(RPCS.markDirectConversationRead, {
      p_conversation_id: conversationId,
    });
    if (error) {
      console.error("Could not mark the direct conversation as read.", error);
    } else {
      window.dispatchEvent(new Event("dayboard:unread-messages-changed"));
    }
    void loadConversations(false);
  };
  // Last known presence per peer, so a conversation-list rebuild (30s
  // poll) paints the real status immediately instead of resetting every
  // row to Offline until the next presence refresh.
  const presenceCache = new Map();
  const applyPresence = (element, presence) => {
    const online = isPresenceOnline(presence);
    element.classList.toggle("is-online", online);
    element.classList.toggle("is-offline", !online);
    element.innerHTML = `<span class="presence-dot" aria-hidden="true"></span>${online ? PRESENCE.labels.online : PRESENCE.labels.offline}`;
  };
  const refreshPresenceOnce = async () => {
    const presenceIds = conversations.flatMap((item) => isGroup(item) ? (item.member_ids || []) : [item.peer_id]);
    const presence = await fetchPresence(supabase, presenceIds);
    if (!presence) return;
    // A missing row means offline: drop any stale cached online
    // state either way.
    for (const peerId of new Set(presenceIds.filter(Boolean))) {
      if (!presence.has(peerId)) presenceCache.delete(peerId);
    }
    presence.forEach((row, peerId) => presenceCache.set(peerId, row));
    repaintPresence();
    if (groupPanelOpen) renderGroupPanel();
  };
  // Realtime is primary; the LIVE presence poll is a fallback and
  // dedupes in-flight so polls/realtime never stack requests.
  let refreshPresenceInFlight = null;
  const refreshPresence = () => {
    refreshPresenceInFlight ??= refreshPresenceOnce()
      .finally(() => { refreshPresenceInFlight = null; });
    return refreshPresenceInFlight;
  };
  const repaintPresence = () => {
    list.querySelectorAll(".presence-status").forEach((element) => {
      if (element.dataset.memberIds) {
        const ids = element.dataset.memberIds.split(",").filter(Boolean);
        const onlineCount = ids.filter((id) => id !== session?.user?.id && isPresenceOnline(presenceCache.get(id))).length;
        element.classList.toggle("is-online", onlineCount > 0);
        element.classList.toggle("is-offline", onlineCount === 0);
        element.innerHTML = `<span class="presence-dot" aria-hidden="true"></span>${MESSAGES.groups.labels.memberCount.replace("{count}", String(ids.length))}${onlineCount ? ` · ${onlineCount} ${MESSAGES.groups.labels.online}` : ""}`;
        return;
      }
      applyPresence(element, presenceCache.get(element.dataset.peerId));
    });
  };
  const loadConversationsOnce = async (refreshThread = true) => {
    const { data, error } = await fetchAllRows((from, to) => supabase.rpc(RPCS.listDirectConversations).range(from, to));
    if (error) { status.textContent = `Messages are unavailable: ${error.message}`; return; }
    conversations = data ?? [];
    const [preferenceResult, statuses] = await Promise.all([
      fetchAllRows((from, to) => supabase.from(TABLES.directConversationPreferences).select("conversation_id,is_archived,is_muted,muted_until,chat_wallpaper,is_pinned").eq("user_id", session.user.id).range(from, to)),
      fetchProfileStatuses(supabase, conversations.filter((item) => !isGroup(item)).map((item) => item.peer_id)),
    ]);
    peerStatuses = statuses;
    if (!preferenceResult.error) conversationPreferences = new Map((preferenceResult.data || []).map((item) => [item.conversation_id, item]));
    syncChatWallpaperControls();
    void loadChatFolders();
    list.replaceChildren();
    // Pinned chats first; the list order is otherwise unchanged.
    const orderedConversations = [...conversations].sort((a, b) =>
      Number(Boolean(conversationPreferences.get(b.conversation_id)?.is_pinned))
      - Number(Boolean(conversationPreferences.get(a.conversation_id)?.is_pinned)));
    orderedConversations.forEach((conversation) => {
      const row = document.createElement("div"); row.className = "conversation-item";
      row.dataset.conversationId = conversation.conversation_id;
      row.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      const displayName = conversationLabel(conversation);
      const avatar = document.createElement("span");
      avatar.className = "conversation-avatar";
      avatar.setAttribute("aria-hidden", "true");
      const initials = getInitials(isGroup(conversation) ? conversation.group_name : conversation.display_name, conversation.username);
      if (isSafeAvatarUrl(conversation.avatar_url)) {
        preloadImage(conversation.avatar_url);
        const image = document.createElement("img");
        image.src = conversation.avatar_url;
        image.alt = "";
        image.loading = "eager"; image.decoding = "async"; image.fetchPriority = "high";
        image.addEventListener("error", () => { avatar.textContent = initials; });
        avatar.append(image);
      } else {
        avatar.textContent = initials;
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "conversation-delete";
      remove.hidden = messageFeatures.conversationDeletion === false;
      remove.setAttribute("aria-label", isGroup(conversation) ? `${MESSAGES.groups.labels.leave}: ${displayName}` : `Delete conversation with ${identityLabel(conversation)}`);
      remove.title = isGroup(conversation) ? MESSAGES.groups.labels.leave : "Delete conversation";
      remove.textContent = "×";
      remove.addEventListener("click", async () => {
        if (isGroup(conversation)) {
          const labels = MESSAGES.groups.labels;
          if (!window.confirm(labels.leaveConfirm.replace("{name}", displayName))) return;
          remove.disabled = true;
          const { data, error } = await supabase.rpc(RPCS.leaveGroupConversation, { p_conversation_id: conversation.conversation_id });
          if (error || !["left", "left_deleted"].includes(data?.status)) { remove.disabled = false; window.alert(labels.leaveFailed); return; }
          discardConversationDraft(conversation.conversation_id);
          window.dispatchEvent(new Event("dayboard:unread-messages-changed"));
          if (currentId === conversation.conversation_id) {
            currentId = ""; groupMembers = []; groupMembersFor = null; groupPanelOpen = false;
            body.value = ""; selectedAttachments = []; renderAttachmentChips();
            setTypingConversation(""); history.replaceState(null, "", "/people"); syncMobileView(); syncGroupControls();
          }
          status.textContent = labels.left.replace("{name}", displayName);
          await loadConversations();
          return;
        }
        const name = identityLabel(conversation);
        if (!window.confirm(`Do you want to delete messages with ${name}?`)) return;
        if (!window.confirm(`This permanently deletes the entire conversation and all its messages for both people. Delete the conversation with ${name}?`)) return;
        remove.disabled = true;
        const { error } = await supabase.rpc(RPCS.deleteDirectConversation, {
          p_conversation_id: conversation.conversation_id,
        });
        if (error) {
          remove.disabled = false;
          window.alert(`The conversation could not be deleted: ${error.message}`);
          return;
        }
        discardConversationDraft(conversation.conversation_id);
        window.dispatchEvent(new Event("dayboard:unread-messages-changed"));
        if (currentId === conversation.conversation_id) {
              currentId = "";
          body.value = ""; selectedAttachments = []; renderAttachmentChips();
          setTypingConversation("");
          history.replaceState(null, "", "/people");
          syncMobileView();
        }
        await loadConversations();
      });
      const name = document.createElement("strong");
      name.textContent = conversationPreferences.get(conversation.conversation_id)?.is_pinned
        ? `${displayName} \u00b7 ${MESSAGES.pinChat.labels.pinned}` : displayName;
      const presenceStatus = document.createElement("span");
      presenceStatus.className = "presence-status is-offline";
      presenceStatus.dataset.peerId = conversation.peer_id || "";
      presenceStatus.dataset.username = conversation.username || "";
      if (isGroup(conversation)) presenceStatus.dataset.memberIds = (conversation.member_ids || []).join(",");
      applyPresence(presenceStatus, presenceCache.get(conversation.peer_id));
      const nameLine = document.createElement("span"); nameLine.className = "conversation-name-line";
      nameLine.append(name, presenceStatus);
      const unreadCount = Number(conversation.unread_count) || 0;
      const unreadSlot = document.createElement("span"); unreadSlot.className = "unread-slot";
      if (unreadCount > 0) {
        const unreadBadge = document.createElement("span");
        unreadBadge.className = "unread-count";
        unreadBadge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
        unreadBadge.setAttribute("aria-label", `${unreadCount} unread message${unreadCount === 1 ? "" : "s"}`);
        unreadSlot.append(unreadBadge);
      }
      const preview = document.createElement("small");
      preview.textContent = conversation.last_message
        ? (isGroup(conversation) && conversation.last_sender_username ? `@${conversation.last_sender_username}: ${conversation.last_message}` : conversation.last_message)
        : "Start a conversation";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "conversation-open";
      open.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      open.append(nameLine);
      const statusLine = profileStatusLabel(peerStatuses.get(conversation.peer_id));
      if (statusLine) {
        const statusText = document.createElement("small");
        statusText.className = "conversation-status";
        statusText.textContent = statusLine;
        open.append(statusText);
      }
      open.append(preview);
      open.addEventListener("click", () => {
          saveConversationDraft();
        const unreadCountAtOpen = Number(conversation.unread_count) || 0;
        currentId = conversation.conversation_id;
        restoreConversationDraft(currentId);
        const preference = conversationPreferences.get(currentId) || {};
        archiveButton.disabled = false; if (settingsButton) settingsButton.disabled = false;
        archiveButton.textContent = preference.is_archived ? "Unarchive" : "Archive";
        syncMuteControls();
        syncPinChatControls();
        renderChatFolders();
        setTypingConversation(currentId);
        messageCalls?.setConversation(conversation);
        history.replaceState(null, "", `?c=${encodeURIComponent(currentId)}`);
        syncMobileView();
        void markConversationRead(currentId);
        void renderThread(unreadCountAtOpen);
        [...list.children].forEach((item) => {
          const isCurrent = item.dataset.conversationId === currentId;
          item.setAttribute("aria-current", String(isCurrent));
          item.querySelector(".conversation-open")?.setAttribute("aria-current", String(isCurrent));
        });
      });
      row.append(avatar, open, unreadSlot, remove);
      list.append(row);
    });
    if (!conversations.length) { const p = document.createElement("p"); p.className = "empty-conversations"; p.textContent = "No conversations yet. Find someone by username to start one."; list.append(p); }
    applyConversationFilters();
    renderUnreadDigest();
    repaintPresence();
    if (currentId && !conversations.some((c) => c.conversation_id === currentId)) currentId = "";
    syncGroupControls();
    const activePreference = conversationPreferences.get(currentId) || {};
    archiveButton.disabled = !currentId; if (settingsButton) settingsButton.disabled = !currentId;
    archiveButton.textContent = activePreference.is_archived ? "Unarchive" : "Archive";
    syncMuteControls();
    syncPinChatControls();
    renderChatFolders();
    setTypingConversation(currentId);
    messageCalls?.setConversation(conversations.find((item) => item.conversation_id === currentId) || null);
    syncMobileView();
    if (!currentId) { body.value = ""; selectedAttachments = []; renderAttachmentChips(); }
    if (refreshThread) void renderThread();
    void refreshPresence();
  };
  // Same dedupe for the conversation list: realtime + LIVE fallback
  // poll share one in-flight load.
  let loadConversationsInFlight = null;
  const loadConversations = (refreshThread = true) => {
    loadConversationsInFlight ??= loadConversationsOnce(refreshThread)
      .finally(() => { loadConversationsInFlight = null; });
    return loadConversationsInFlight;
  };
  const setMessageReceipt = (bubble, isRead) => {
    if (!bubble.classList.contains("is-mine") || bubble.dataset.pending === "true") return;
    let receipt = bubble.querySelector(".message-receipt");
    if (!receipt) {
      receipt = document.createElement("span");
      receipt.className = "message-receipt";
      bubble.querySelector(".message-meta")?.append(receipt);
    }
    receipt.classList.toggle("is-read", isRead);
    receipt.classList.toggle("is-sent", !isRead);
    const description = isRead ? "Read" : "Sent";
    receipt.textContent = description;
    receipt.title = description;
    receipt.setAttribute("aria-label", description);
  };
  const reactionSignature = (messageId) => (messageReactions.get(String(messageId)) || [])
    .map((reaction) => `${reaction.user_id}:${reaction.emoji}`).sort().join(",");
  const isMessagePinned = (messageId) => pinnedMessages.some((pin) => String(pin.message_id) === String(messageId));
  const isMessageStarred = (messageId) => starredMessages.some((star) => String(star.message_id) === String(messageId));
  const bubbleSourceState = (message) => {
    const attachmentState = (message.attachments || []).map((file) => file.attachment_path).join(",") || message.attachment_path || "";
    return `${message.body}|${message.edited_at || ""}|${message.deleted_at || ""}|${attachmentState}|${reactionSignature(message.id)}|${isMessagePinned(message.id) ? "pinned" : ""}|${isMessageStarred(message.id) ? "starred" : ""}`;
  };
  const peerLabel = () => identityLabel(conversations.find((item) => item.conversation_id === currentId));
  const renderReactionRow = (article, message) => {
    let row = article.querySelector(".message-reactions");
    const reactions = message.deleted_at ? [] : (messageReactions.get(String(message.id)) || []);
    if (!reactions.length) { row?.remove(); return; }
    if (!row) {
      row = document.createElement("div");
      row.className = "message-reactions";
      article.querySelector(".message-meta")?.after(row);
    }
    row.replaceChildren(...MESSAGES.reactionEmojis.flatMap((emoji) => {
      const group = reactions.filter((reaction) => reaction.emoji === emoji);
      if (!group.length) return [];
      const mine = group.some((reaction) => reaction.user_id === session.user.id);
      const who = group.map((reaction) => memberLabel(reaction.user_id)).join(", ");
      const item = document.createElement(messageFeatures.reactions === false ? "span" : "button");
      if (item.tagName === "BUTTON") item.type = "button";
      item.className = `message-reaction${mine ? " is-mine" : ""}`;
      item.textContent = group.length > 1 ? `${emoji} ${group.length}` : emoji;
      item.title = `${emoji} · ${who}`;
      item.setAttribute("aria-label", mine
        ? `${MESSAGES.labels.removeReaction} ${emoji}`
        : `${MESSAGES.labels.reactWith} ${emoji}`);
      if (item.tagName === "BUTTON") {
        item.setAttribute("aria-pressed", String(mine));
        item.addEventListener("click", (event) => { event.stopPropagation(); void toggleReaction(message, emoji, article); });
      }
      return [item];
    }));
  };
  const toggleReaction = async (message, emoji, article) => {
    if (messageFeatures.reactions === false || message.deleted_at) return;
    const key = String(message.id);
    const previous = messageReactions.get(key) || [];
    const own = previous.find((reaction) => reaction.user_id === session.user.id);
    const removing = own?.emoji === emoji;
    const next = removing
      ? previous.filter((reaction) => reaction.user_id !== session.user.id)
      : [...previous.filter((reaction) => reaction.user_id !== session.user.id),
        { message_id: message.id, user_id: session.user.id, emoji }];
    messageReactions.set(key, next);
    renderReactionRow(article, message);
    const { error } = removing
      ? await supabase.from(TABLES.directMessageReactions).delete()
        .eq("message_id", message.id).eq("user_id", session.user.id)
      : await supabase.from(TABLES.directMessageReactions).upsert(
        { message_id: message.id, user_id: session.user.id, emoji, updated_at: new Date().toISOString() },
        { onConflict: "message_id,user_id" },
      );
    if (error) {
      messageReactions.set(key, previous);
      renderReactionRow(article, message);
      status.textContent = MESSAGES.labels.reactionFailed;
      return;
    }
    article.dataset.sourceState = bubbleSourceState(message);
  };
  const loadMessageReactions = async (messages) => {
    const ids = messages.map((message) => message.id).filter((id) => id !== undefined);
    if (!ids.length) return;
    const { data, error } = await supabase.from(TABLES.directMessageReactions)
      .select("message_id,user_id,emoji").in("message_id", ids);
    if (error) { console.error("Message reactions could not be loaded.", error); return; }
    ids.forEach((id) => messageReactions.set(String(id), []));
    (data || []).forEach((reaction) => {
      const key = String(reaction.message_id);
      messageReactions.set(key, [...(messageReactions.get(key) || []), reaction]);
    });
  };
  const loadPinnedMessages = async (conversationId) => {
    if (!conversationId) { pinnedMessages = []; return; }
    const { data: pins, error } = await supabase.from(TABLES.directMessagePins)
      .select("conversation_id,message_id,pinned_by,created_at")
      .eq("conversation_id", conversationId).order("created_at", { ascending: true });
    if (error) { console.error("Pinned messages could not be loaded.", error); return; }
    if (conversationId !== currentId) return;
    if (!pins?.length) { pinnedMessages = []; return; }
    const { data: pinnedRows, error: messageError } = await supabase.from(TABLES.directMessages)
      .select("id,sender_id,body,created_at,deleted_at")
      .in("id", pins.map((pin) => pin.message_id));
    if (messageError) { console.error("Pinned message text could not be loaded.", messageError); return; }
    if (conversationId !== currentId) return;
    const byId = new Map((pinnedRows || []).map((row) => [String(row.id), row]));
    pinnedMessages = pins
      .map((pin) => ({ ...pin, message: byId.get(String(pin.message_id)) }))
      .filter((pin) => pin.message && !pin.message.deleted_at);
  };
  const syncPinButtons = () => {
    thread.querySelectorAll("[data-pin-message-id]").forEach((button) => {
      const pinned = isMessagePinned(button.dataset.pinMessageId);
      const label = pinned ? MESSAGES.labels.unpin : MESSAGES.labels.pin;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", String(pinned));
      button.classList.toggle("is-active", pinned);
    });
  };
  const jumpToPinnedMessage = async (messageId, notLoadedLabel = MESSAGES.labels.pinnedNotLoaded, maxAttempts = MESSAGES.pinnedJumpLoadAttempts) => {
    let bubble = thread.querySelector(`[data-message-id="${messageId}"]`);
    let attempts = 0;
    while (!bubble && hasOlderMessages && attempts < maxAttempts) {
      attempts += 1;
      await loadOlderMessages();
      bubble = thread.querySelector(`[data-message-id="${messageId}"]`);
    }
    if (!bubble) { status.textContent = notLoadedLabel; return; }
    bubble.scrollIntoView({ block: "center", behavior: "smooth" });
    bubble.classList.add("is-pinned-flash");
    window.setTimeout(() => bubble.classList.remove("is-pinned-flash"), MESSAGES.pinnedFlashMs);
  };
  // Copy pinned (MESSAGES.copyPinned): pinned texts with
  // sender labels as plain text, clipboard only, count-only
  // recording clamped server-side to the real pin count.
  const CP = MESSAGES.copyPinned ?? {};
  function buildCopyPinnedText(pins, cfg, labelFor) {
    const lines = (pins ?? [])
      .filter((pin) => pin?.message?.body)
      .map((pin) => (cfg.line ?? "{sender}: {text}")
        .replace("{sender}", labelFor(pin.message.sender_id))
        .replace("{text}", pin.message.body));
    return lines.length
      ? [cfg.heading ?? "", ...lines].filter(Boolean).join("\n")
      : "";
  }
  const renderPinnedBar = () => {
    syncPinButtons();
    if (!pinnedBar) return;
    pinnedBar.hidden = !currentId || !pinnedMessages.length;
    if (pinnedBar.hidden) { pinnedBar.replaceChildren(); return; }
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = MESSAGES.labels.pinned;
    const copyPinnedButton = document.createElement("button");
    copyPinnedButton.type = "button";
    copyPinnedButton.className = "pinned-jump";
    copyPinnedButton.textContent = CP.label ?? "";
    copyPinnedButton.hidden = messageFeatures.copyPinned === false;
    copyPinnedButton.addEventListener("click", async () => {
      const conversationId = currentId;
      const text = buildCopyPinnedText(
        pinnedMessages, CP, memberLabel);
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        copyPinnedButton.textContent = CP.failedLabel ?? "";
        return;
      }
      copyPinnedButton.textContent = CP.copiedLabel ?? "";
      setTimeout(() => {
        copyPinnedButton.textContent = CP.label ?? "";
      }, Number(CP.feedbackMs) || 2500);
      void supabase.rpc(RPCS.recordMessageCopyPinned, {
        p_conversation_id: conversationId,
        p_count: pinnedMessages.length,
      }).then(() => {}, () => {});
    });
    pinnedBar.replaceChildren(label, copyPinnedButton,
      ...pinnedMessages.map((pin) => {
      const item = document.createElement("span");
      item.className = "pinned-item";
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "pinned-jump";
      const sender = document.createElement("strong");
      sender.textContent = memberLabel(pin.message.sender_id);
      const text = document.createElement("span");
      text.textContent = pin.message.body;
      jump.append(sender, text);
      jump.addEventListener("click", () => void jumpToPinnedMessage(pin.message_id));
      const unpin = document.createElement("button");
      unpin.type = "button";
      unpin.className = "pinned-unpin";
      unpin.textContent = "×";
      unpin.title = MESSAGES.labels.unpin;
      unpin.setAttribute("aria-label", MESSAGES.labels.unpin);
      unpin.addEventListener("click", () => void togglePin(pin.message));
      item.append(jump, unpin);
      return item;
    }));
  };
  const syncStarButtons = () => {
    thread.querySelectorAll("[data-star-message-id]").forEach((button) => {
      const starred = isMessageStarred(button.dataset.starMessageId);
      const label = starred ? MESSAGES.starred.labels.unstar : MESSAGES.starred.labels.star;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", String(starred));
      button.classList.toggle("is-active", starred);
    });
  };
  const syncStarredToggle = () => {
    if (!starredToggle) return;
    starredToggle.textContent = MESSAGES.starred.labels.toggle;
    starredToggle.hidden = messageFeatures.starred === false && !starredMessages.length;
    starredToggle.setAttribute("aria-expanded", String(starredOpen && !starredToggle.hidden));
    if (starredList) starredList.hidden = !starredOpen || starredToggle.hidden;
  };
  const renderStarredList = () => {
    syncStarButtons();
    syncStarredToggle();
    if (!starredList || starredList.hidden) return;
    if (!starredMessages.length) {
      const empty = document.createElement("p");
      empty.className = "starred-empty";
      empty.textContent = MESSAGES.starred.labels.empty;
      starredList.replaceChildren(empty);
      return;
    }
    starredList.replaceChildren(...starredMessages.map((star) => {
      const item = document.createElement("span");
      item.className = "pinned-item";
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "pinned-jump";
      const sender = document.createElement("strong");
      const conversation = conversations.find((entry) => entry.conversation_id === star.conversation_id);
      sender.textContent = star.message.sender_id === session.user.id
        ? MESSAGES.labels.pinnedByYou
        : (isGroup(conversation) ? conversationLabel(conversation) : identityLabel(conversation));
      const text = document.createElement("span");
      text.textContent = star.message.body;
      jump.append(sender, text);
      jump.addEventListener("click", () => void jumpToStarredMessage(star));
      const unstar = document.createElement("button");
      unstar.type = "button";
      unstar.className = "pinned-unpin";
      unstar.textContent = "×";
      unstar.title = MESSAGES.starred.labels.unstar;
      unstar.setAttribute("aria-label", MESSAGES.starred.labels.unstar);
      unstar.addEventListener("click", () => void toggleStar(star.message, star.conversation_id));
      item.append(jump, unstar);
      return item;
    }));
  };
  const loadStarredMessages = async () => {
    const { data: stars, error } = await fetchAllRows((from, to) => supabase
      .from(TABLES.directMessageStars)
      .select("message_id,conversation_id,created_at")
      .eq("user_id", session.user.id)
      .order("created_at", { ascending: false })
      .range(from, to));
    if (error) { console.error("Starred messages could not be loaded.", error); return; }
    if (!stars?.length) { starredMessages = []; renderStarredList(); return; }
    const cutoff = new Date(Date.now() - messageRetentionDays * 86400000).toISOString();
    const { data: rows, error: messageError } = await fetchAllRows((from, to) => supabase
      .from(TABLES.directMessages)
      .select("id,sender_id,body,created_at,deleted_at")
      .in("id", stars.map((star) => star.message_id))
      .gte("created_at", cutoff)
      .range(from, to));
    if (messageError) { console.error("Starred message text could not be loaded.", messageError); return; }
    const byId = new Map((rows || []).map((row) => [String(row.id), row]));
    starredMessages = stars
      .map((star) => ({ ...star, message: byId.get(String(star.message_id)) }))
      .filter((star) => star.message && !star.message.deleted_at);
    renderStarredList();
  };
  const toggleStar = async (message, conversationId = currentId) => {
    if (!conversationId || message.deleted_at) return;
    const starred = isMessageStarred(message.id);
    if (!starred && messageFeatures.starred === false) return;
    const { error } = starred
      ? await supabase.from(TABLES.directMessageStars).delete()
        .eq("user_id", session.user.id).eq("message_id", message.id)
      : await supabase.from(TABLES.directMessageStars).insert({
        user_id: session.user.id, message_id: message.id, conversation_id: conversationId,
      });
    if (error) {
      status.textContent = starred ? MESSAGES.starred.labels.unstarFailed : MESSAGES.starred.labels.failed;
      return;
    }
    await loadStarredMessages();
    const bubble = thread.querySelector(`[data-message-id="${message.id}"]`);
    if (bubble) bubble.dataset.sourceState = bubbleSourceState(message);
  };
  const jumpToStarredMessage = async (star) => {
    if (star.conversation_id === currentId) {
      await jumpToPinnedMessage(star.message_id, MESSAGES.starred.labels.notLoaded, MESSAGES.starred.jumpLoadAttempts);
      return;
    }
    const row = [...list.children].find((item) => item.dataset.conversationId === star.conversation_id);
    const open = row?.querySelector(".conversation-open");
    if (!open) { status.textContent = MESSAGES.starred.labels.notLoaded; return; }
    pendingStarredJump = star.message_id;
    open.click();
  };
  if (starredToggle) starredToggle.addEventListener("click", () => {
    starredOpen = !starredOpen;
    renderStarredList();
  });

  // Saved replies (MESSAGES.savedReplies): own templates only,
  // plain-text rows above the composer; tapping one inserts its
  // text into the composer at the cursor and never sends it.
  const syncSavedRepliesToggle = () => {
    if (!savedRepliesToggle) return;
    savedRepliesToggle.textContent = MESSAGES.savedReplies.labels.toggle;
    savedRepliesToggle.hidden = !currentId
      || (messageFeatures.savedReplies === false && !savedReplies.length);
    savedRepliesToggle.setAttribute("aria-expanded",
      String(savedRepliesOpen && !savedRepliesToggle.hidden));
    if (savedRepliesPanel) {
      savedRepliesPanel.hidden = !savedRepliesOpen || savedRepliesToggle.hidden;
    }
  };
  const insertSavedReply = (reply) => {
    if (messageFeatures.savedReplies === false || body.disabled) return;
    const start = body.selectionStart ?? body.value.length;
    const end = body.selectionEnd ?? start;
    const room = Math.max(0, MESSAGES.editMaxLength
      - (body.value.length - (end - start)));
    const text = reply.body.slice(0, room);
    if (!text) return;
    body.value = body.value.slice(0, start) + text + body.value.slice(end);
    body.focus();
    body.setSelectionRange(start + text.length, start + text.length);
    resizeComposer();
    updateComposerState();
    saveConversationDraft();
    void supabase.rpc(RPCS.recordMessageSavedReplyUse, { p_id: reply.id });
  };
  const renderSavedReplies = () => {
    syncSavedRepliesToggle();
    if (!savedRepliesPanel || savedRepliesPanel.hidden) return;
    const labels = MESSAGES.savedReplies.labels;
    const hint = document.createElement("span");
    hint.className = "starred-empty";
    hint.textContent = messageFeatures.savedReplies === false
      ? labels.off : labels.hint;
    const rows = savedReplies.map((reply) => {
      const item = document.createElement("span");
      item.className = "pinned-item";
      const insert = document.createElement("button");
      insert.type = "button";
      insert.className = "pinned-jump";
      insert.disabled = messageFeatures.savedReplies === false;
      const text = document.createElement("span");
      text.textContent = reply.body;
      insert.append(text);
      insert.addEventListener("click", () => insertSavedReply(reply));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "pinned-unpin";
      remove.textContent = "\u00d7";
      remove.title = labels.delete;
      remove.setAttribute("aria-label", labels.delete);
      remove.addEventListener("click", async () => {
        if (savedReplyBusy) return;
        savedReplyBusy = true;
        const { error } = await supabase.rpc(
          RPCS.deleteMessageSavedReply, { p_id: reply.id });
        savedReplyBusy = false;
        if (error) { status.textContent = labels.deleteFailed; return; }
        savedReplies = savedReplies.filter((row) => row.id !== reply.id);
        renderSavedReplies();
      });
      item.append(insert, remove);
      return item;
    });
    const children = [hint];
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "starred-empty";
      empty.textContent = labels.empty;
      children.push(empty);
    } else children.push(...rows);
    if (messageFeatures.savedReplies !== false) {
      const input = document.createElement("input");
      input.type = "text";
      input.placeholder = labels.placeholder;
      input.maxLength = MESSAGES.savedReplies.maxLength;
      input.setAttribute("aria-label", labels.placeholder);
      const add = document.createElement("button");
      add.type = "button";
      add.className = "pinned-jump";
      add.textContent = labels.add;
      const save = async () => {
        if (savedReplyBusy) return;
        const text = input.value.trim();
        if (!text) { status.textContent = labels.enterText; return; }
        if (text.length > MESSAGES.savedReplies.maxLength) {
          status.textContent = labels.tooLong.replace(
            "{max}", String(MESSAGES.savedReplies.maxLength));
          return;
        }
        savedReplyBusy = true;
        add.disabled = true;
        add.textContent = labels.adding;
        const { data, error } = await supabase.rpc(
          RPCS.saveMessageSavedReply, { p_body: text });
        savedReplyBusy = false;
        if (error || !data?.id) {
          status.textContent = labels.failed;
          renderSavedReplies();
          return;
        }
        savedReplies = [...savedReplies, data];
        renderSavedReplies();
      };
      add.addEventListener("click", () => void save());
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); void save(); }
      });
      children.push(input, add);
    }
    savedRepliesPanel.replaceChildren(...children);
  };
  const loadSavedReplies = async () => {
    if (!session) return;
    const { data, error } = await supabase.rpc(RPCS.myMessageSavedReplies);
    if (error) { console.error("Saved replies could not be loaded.", error); return; }
    savedReplies = Array.isArray(data?.replies) ? data.replies : [];
    renderSavedReplies();
  };
  if (savedRepliesToggle) savedRepliesToggle.addEventListener("click", () => {
    savedRepliesOpen = !savedRepliesOpen;
    renderSavedReplies();
  });

  // Scheduled messages (MESSAGES.scheduled): schedule the text in
  // the composer for a future date/time, list your own pending
  // ones and cancel them. Only you see them until they send.
  const scheduledWhen = (value) => new Date(value)
    .toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const renderScheduled = () => {
    const labels = MESSAGES.scheduled.labels;
    const off = messageFeatures.scheduled === false;
    scheduledToggle.textContent = scheduledMessages.length
      ? labels.toggleCount.replace("{count}", String(scheduledMessages.length))
      : labels.toggle;
    // Off still shows the list while any are waiting, so they can
    // be seen and cancelled; new scheduling is hidden then.
    scheduledToggle.hidden = off && !scheduledMessages.length;
    scheduledToggle.setAttribute("aria-expanded",
      String(scheduledOpen && !scheduledToggle.hidden));
    scheduledPanel.hidden = !scheduledOpen || scheduledToggle.hidden;
    if (scheduledPanel.hidden) return;
    const hint = document.createElement("span");
    hint.className = "starred-empty";
    hint.textContent = off ? labels.off : labels.hint;
    const children = [hint];
    if (!off) {
      const when = document.createElement("input");
      when.type = "datetime-local";
      when.setAttribute("aria-label", labels.whenLabel);
      const soonest = new Date(Date.now() + 60 * 1000);
      when.min = new Date(soonest.getTime()
        - soonest.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      const schedule = document.createElement("button");
      schedule.type = "button";
      schedule.className = "pinned-jump";
      schedule.textContent = scheduledBusy ? labels.scheduling : labels.schedule;
      schedule.disabled = scheduledBusy || !currentId;
      schedule.addEventListener("click", async () => {
        if (scheduledBusy || !currentId) return;
        const text = body.value.trim();
        if (!text) { status.textContent = labels.enterText; body.focus(); return; }
        const sendAt = when.value ? new Date(when.value) : null;
        if (!sendAt || Number.isNaN(sendAt.getTime())
            || sendAt.getTime() <= Date.now()) {
          status.textContent = labels.pickTime; when.focus(); return;
        }
        if (sendAt.getTime() > Date.now()
            + MESSAGES.scheduled.maxDaysAhead * 24 * 60 * 60 * 1000) {
          status.textContent = labels.tooFar.replace(
            "{days}", String(MESSAGES.scheduled.maxDaysAhead));
          when.focus(); return;
        }
        scheduledBusy = true;
        renderScheduled();
        const { data, error } = await supabase.rpc(
          RPCS.scheduleDirectMessage,
          { p_conversation_id: currentId, p_body: text,
            p_send_at: sendAt.toISOString() });
        scheduledBusy = false;
        if (error || data?.status !== "scheduled") {
          status.textContent = data?.status === "disabled"
            ? labels.off : labels.failed;
          renderScheduled();
          return;
        }
        scheduledMessages = [...scheduledMessages, {
          id: data.id, conversationId: data.conversationId,
          body: data.body, sendAt: data.sendAt,
        }].sort((a, b) => Date.parse(a.sendAt) - Date.parse(b.sendAt));
        body.value = "";
        resizeComposer();
        discardConversationDraft(currentId);
        updateComposerState();
        status.textContent = labels.done
          .replace("{when}", scheduledWhen(data.sendAt));
        renderScheduled();
      });
      children.push(when, schedule);
    }
    if (!scheduledMessages.length) {
      const empty = document.createElement("p");
      empty.className = "starred-empty";
      empty.textContent = labels.empty;
      children.push(empty);
    }
    for (const item of scheduledMessages) {
      const row = document.createElement("span");
      row.className = "pinned-item";
      const text = document.createElement("span");
      const chat = conversations.find(
        (entry) => entry.conversation_id === item.conversationId);
      text.textContent = `${item.body} \u00b7 ${scheduledWhen(item.sendAt)}`
        + (chat ? ` \u00b7 ${labels.toChat.replace("{name}", identityLabel(chat))}` : "");
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "pinned-jump";
      cancel.textContent = labels.cancel;
      cancel.disabled = scheduledBusy;
      cancel.addEventListener("click", async () => {
        if (scheduledBusy) return;
        scheduledBusy = true;
        const { data, error } = await supabase.rpc(
          RPCS.cancelScheduledDirectMessage, { p_id: item.id });
        scheduledBusy = false;
        if (error || data?.status !== "cancelled") {
          status.textContent = labels.cancelFailed;
          renderScheduled();
          return;
        }
        scheduledMessages = scheduledMessages
          .filter((entry) => entry.id !== item.id);
        status.textContent = labels.cancelled;
        renderScheduled();
      });
      row.append(text, cancel);
      children.push(row);
    }
    scheduledPanel.replaceChildren(...children);
  };
  const loadScheduled = async () => {
    if (!session) return;
    const { data, error } = await supabase.rpc(
      RPCS.myScheduledDirectMessages);
    if (error) { console.error("Scheduled messages could not be loaded.", error); return; }
    scheduledMessages = Array.isArray(data?.messages) ? data.messages : [];
    renderScheduled();
  };
  // Sends whatever is due; the server claims rows so another open
  // tab/device cannot send the same message twice. nav.js runs
  // the same check on every page while the site is open.
  const sendDueScheduled = async () => {
    if (!session || scheduledSendBusy) return;
    if (!scheduledMessages.some(
      (item) => Date.parse(item.sendAt) <= Date.now())) return;
    scheduledSendBusy = true;
    const { data, error } = await supabase.rpc(
      RPCS.sendDueScheduledDirectMessages);
    scheduledSendBusy = false;
    if (error) return;
    const sent = Array.isArray(data?.sent) ? data.sent : [];
    if (sent.length || data?.failed) await loadScheduled();
    if (!sent.length) return;
    for (const item of sent)
      void sendPushEvent(supabase, { action: "message", messageId: item.messageId });
    status.textContent = MESSAGES.scheduled.labels.sent;
    void loadConversations(false);
    if (sent.some((item) => item.conversationId === currentId))
      void renderThread();
  };
  scheduledToggle.addEventListener("click", () => {
    scheduledOpen = !scheduledOpen;
    renderScheduled();
  });
  const syncThreadSearchBar = () => {
    if (!threadSearchBar) return;
    threadSearchBar.hidden = !currentId || messageFeatures.threadSearch === false;
  };
  const clearThreadSearch = () => {
    threadSearchSeq += 1;
    threadSearchMatches = [];
    threadSearchIndex = -1;
    threadSearchCountedKey = "";
    if (threadSearchInput) threadSearchInput.value = "";
    if (threadSearchCount) threadSearchCount.textContent = "";
    if (threadSearchOlder) threadSearchOlder.disabled = true;
    if (threadSearchNewer) threadSearchNewer.disabled = true;
    thread.querySelectorAll(".message-bubble.is-search-match")
      .forEach((bubble) => bubble.classList.remove("is-search-match"));
  };
  const syncThreadSearchControls = () => {
    const total = threadSearchMatches.length;
    if (threadSearchCount) {
      threadSearchCount.textContent = total
        ? MESSAGES.threadSearch.labels.count
          .replace("{current}", String(threadSearchIndex + 1))
          .replace("{total}", String(total))
        : MESSAGES.threadSearch.labels.noMatches;
    }
    if (threadSearchOlder) threadSearchOlder.disabled = threadSearchIndex <= 0;
    if (threadSearchNewer) threadSearchNewer.disabled = threadSearchIndex >= total - 1;
  };
  const jumpToThreadSearchMatch = async () => {
    const messageId = threadSearchMatches[threadSearchIndex];
    if (messageId === undefined) return;
    const conversationId = currentId;
    let bubble = thread.querySelector(`[data-message-id="${messageId}"]`);
    let attempts = 0;
    while (!bubble && hasOlderMessages && attempts < MESSAGES.threadSearch.loadAttempts) {
      attempts += 1;
      await loadOlderMessages();
      if (currentId !== conversationId) return;
      bubble = thread.querySelector(`[data-message-id="${messageId}"]`);
    }
    if (!bubble) { status.textContent = MESSAGES.threadSearch.labels.notLoaded; return; }
    thread.querySelectorAll(".message-bubble.is-search-match")
      .forEach((node) => node.classList.remove("is-search-match"));
    bubble.classList.add("is-search-match");
    bubble.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const stepThreadSearch = (delta) => {
    const next = threadSearchIndex + delta;
    if (next < 0 || next >= threadSearchMatches.length) return;
    threadSearchIndex = next;
    syncThreadSearchControls();
    void jumpToThreadSearchMatch();
  };
  const runThreadSearch = async () => {
    if (!currentId || messageFeatures.threadSearch === false || !threadSearchInput) return;
    const query = threadSearchInput.value.trim();
    if (query.length < MESSAGES.threadSearch.minChars) {
      threadSearchSeq += 1;
      threadSearchMatches = [];
      threadSearchIndex = -1;
      if (threadSearchCount) threadSearchCount.textContent = "";
      if (threadSearchOlder) threadSearchOlder.disabled = true;
      if (threadSearchNewer) threadSearchNewer.disabled = true;
      thread.querySelectorAll(".message-bubble.is-search-match")
        .forEach((bubble) => bubble.classList.remove("is-search-match"));
      return;
    }
    const conversationId = currentId;
    const seq = ++threadSearchSeq;
    // Escape LIKE wildcards so % and _ in the query match literally.
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    const cutoff = new Date(Date.now() - messageRetentionDays * 86400000).toISOString();
    const { data, error } = await fetchAllRows((from, to) => supabase
      .from(TABLES.directMessages)
      .select("id")
      .eq("conversation_id", conversationId)
      .is("deleted_at", null)
      .gte("created_at", cutoff)
      .ilike("body", pattern)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to));
    if (seq !== threadSearchSeq || currentId !== conversationId) return;
    if (error) { status.textContent = MESSAGES.threadSearch.labels.failed; return; }
    threadSearchMatches = (data || []).map((row) => row.id);
    threadSearchIndex = threadSearchMatches.length - 1;
    syncThreadSearchControls();
    // Count each settled search once; only the count is recorded,
    // never the query text.
    const countedKey = `${conversationId}:${query.toLocaleLowerCase()}`;
    if (countedKey !== threadSearchCountedKey) {
      threadSearchCountedKey = countedKey;
      void supabase.rpc(RPCS.recordMessageThreadSearch).then(() => {}, () => {});
    }
    if (threadSearchMatches.length) void jumpToThreadSearchMatch();
  };
  if (threadSearchInput) {
    threadSearchInput.placeholder = MESSAGES.threadSearch.labels.placeholder;
    threadSearchInput.setAttribute("aria-label", MESSAGES.threadSearch.labels.ariaLabel);
    threadSearchInput.addEventListener("input", debounce(() => void runThreadSearch(), TIMEOUTS.debounceMs));
    threadSearchInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); stepThreadSearch(-1); }
      if (event.key === "Escape") { clearThreadSearch(); }
    });
  }
  if (threadSearchOlder) {
    threadSearchOlder.textContent = MESSAGES.threadSearch.labels.older;
    threadSearchOlder.addEventListener("click", () => stepThreadSearch(-1));
  }
  if (threadSearchNewer) {
    threadSearchNewer.textContent = MESSAGES.threadSearch.labels.newer;
    threadSearchNewer.addEventListener("click", () => stepThreadSearch(1));
  }
  const togglePin = async (message) => {
    if (!currentId || message.deleted_at) return;
    const pinned = isMessagePinned(message.id);
    if (!pinned && messageFeatures.pinned === false) return;
    if (!pinned && pinnedMessages.length >= MESSAGES.pinnedMaxPerConversation) {
      status.textContent = MESSAGES.labels.pinLimit;
      return;
    }
    const { error } = pinned
      ? await supabase.from(TABLES.directMessagePins).delete()
        .eq("conversation_id", currentId).eq("message_id", message.id)
      : await supabase.from(TABLES.directMessagePins).insert({
        conversation_id: currentId, message_id: message.id, pinned_by: session.user.id,
      });
    if (error) {
      status.textContent = /Only 3 messages/.test(error.message)
        ? MESSAGES.labels.pinLimit
        : pinned ? MESSAGES.labels.unpinFailed : MESSAGES.labels.pinFailed;
      return;
    }
    await loadPinnedMessages(currentId);
    renderPinnedBar();
    const bubble = thread.querySelector(`[data-message-id="${message.id}"]`);
    if (bubble) bubble.dataset.sourceState = bubbleSourceState(message);
  };
  // Forward picker: plain-text rows (pinned pattern) above the
  // composer, one per other existing conversation, @username only.
  let forwardBusy = false;
  const closeForwardPicker = () => form.parentElement.querySelector(".forward-picker")?.remove();
  const forwardMessage = async (message, conversation, picker) => {
    if (forwardBusy) return;
    forwardBusy = true;
    picker.querySelectorAll("button").forEach((button) => { button.disabled = true; });
    const { data, error } = await supabase.rpc(RPCS.forwardDirectMessage, {
      p_message_id: message.id,
      p_conversation_id: conversation.conversation_id,
    });
    forwardBusy = false;
    if (error || data?.status !== "sent") {
      picker.querySelectorAll("button").forEach((button) => { button.disabled = false; });
      status.textContent = data?.status === "disabled"
        ? MESSAGES.forward.labels.off : MESSAGES.forward.labels.failed;
      return;
    }
    closeForwardPicker();
    status.textContent = MESSAGES.forward.labels.done
      .replace("{name}", conversationLabel(conversation));
    if (data.messageId) void sendPushEvent(supabase, { action: "message", messageId: data.messageId });
    void loadConversations(false);
  };
  const openForwardPicker = (message, hasAttachments) => {
    closeForwardPicker();
    const targets = conversations.filter((entry) => entry.conversation_id !== currentId);
    const picker = document.createElement("div");
    picker.className = "pinned-bar forward-picker";
    picker.setAttribute("role", "group");
    picker.setAttribute("aria-label", MESSAGES.forward.labels.pickerLabel);
    const heading = document.createElement("span");
    heading.className = "pinned-item";
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = MESSAGES.forward.labels.pickerLabel;
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "pinned-unpin";
    cancel.textContent = "×";
    cancel.title = MESSAGES.forward.labels.cancel;
    cancel.setAttribute("aria-label", MESSAGES.forward.labels.cancel);
    cancel.addEventListener("click", closeForwardPicker);
    heading.append(label, cancel);
    picker.append(heading);
    if (!targets.length) {
      const empty = document.createElement("p");
      empty.className = "starred-empty";
      empty.textContent = MESSAGES.forward.labels.empty;
      picker.append(empty);
    }
    targets.forEach((conversation) => {
      const item = document.createElement("span");
      item.className = "pinned-item";
      const choice = document.createElement("button");
      choice.type = "button";
      choice.className = "pinned-jump";
      const name = document.createElement("strong");
      name.textContent = conversationLabel(conversation);
      choice.append(name);
      choice.addEventListener("click", () => void forwardMessage(message, conversation, picker));
      item.append(choice);
      picker.append(item);
    });
    if (hasAttachments) {
      const note = document.createElement("p");
      note.className = "starred-empty";
      note.textContent = MESSAGES.forward.labels.textOnly;
      picker.append(note);
    }
    form.before(picker);
    picker.querySelector(".pinned-jump, .pinned-unpin")?.focus();
  };
  const createMessageBubble = (message, pending = false, peerLastReadAt = Number.NaN) => {
    const article = document.createElement("article");
    article.className = `message-bubble${message.sender_id === session.user.id ? " is-mine" : ""}`;
    if (message.id !== undefined) article.dataset.messageId = String(message.id);
    article.dataset.sourceState = bubbleSourceState(message);
    if (pending) article.dataset.pending = "true";
    if (isGroup(currentConversation()) && message.sender_id !== session.user.id && !message.deleted_at) {
      const sender = document.createElement("small");
      sender.className = "message-edited";
      sender.textContent = memberLabel(message.sender_id);
      article.append(sender);
    }
    const text = document.createElement("p");
    text.textContent = message.deleted_at ? "This message was deleted." : message.body;
    if (message.edited_at && !message.deleted_at) {
      const edited = document.createElement("small"); edited.className = "message-edited"; edited.textContent = "Edited"; text.append(" ", edited);
    }
    if (message.reply_to_id) {
      const quote = document.createElement("blockquote"); quote.className = "message-reply";
      const reply = message.replyContext;
      quote.textContent = reply
        ? `${reply.sender_id === session.user.id ? "You" : memberLabel(reply.sender_id)}: ${reply.deleted_at ? "Message deleted" : reply.body}`
        : "Original message is no longer available.";
      article.append(quote);
    }
    const time = document.createElement("time");
    time.dateTime = message.created_at;
    time.textContent = pending
      ? "Sending…"
      : new Date(message.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
    const meta = document.createElement("div");
    meta.className = "message-meta";
    meta.append(time);
    article.append(text);
    // Jam room link in a message (started from this chat or an
    // invite): one-tap plain-text Join under the message, using the
    // existing room link. Label is honest about your own room /
    // already being in it (this tab's saved room).
    if (!message.deleted_at && messageFeatures.jamInChat !== false) {
      const jamMatch = String(message.body || "").match(
        new RegExp(LISTENING.jamInChat.roomLinkPattern));
      if (jamMatch) {
        const code = jamMatch[1];
        let savedCode = null;
        try { savedCode = sessionStorage.getItem(STORAGE_KEYS.jamRoom); } catch {}
        const join = document.createElement("a");
        join.className = "pinned-jump";
        join.href = LISTENING.jamInChat.joinPath.replace("{code}", code);
        join.textContent = savedCode === code
          ? MESSAGES.jamInChat.labels.inThisRoom
          : message.sender_id === session.user.id
            ? MESSAGES.jamInChat.labels.openOwn
            : MESSAGES.jamInChat.labels.join;
        article.append(join);
      }
    }
    // Link preview cards (MESSAGES.linkPreview): plain-text
    // host + readable path under the message, on-device only,
    // nothing fetched. Jam room links already get Join above.
    if (!message.deleted_at && messageFeatures.linkPreview !== false) {
      const lp = MESSAGES.linkPreview ?? {};
      const rawUrls = String(message.body || "")
        .match(/https?:\/\/[^\s<>"']+/gi) ?? [];
      const seen = new Set();
      let shown = 0;
      for (const raw of rawUrls) {
        if (shown >= (lp.maxPerMessage ?? 3)) break;
        const cleaned = raw.replace(/[),.!?;:]+$/, "");
        let url;
        try { url = new URL(cleaned); } catch { continue; }
        if (!["http:", "https:"].includes(url.protocol)
            || !url.hostname.includes(".")) continue;
        if (url.pathname === "/listen" && url.searchParams.has("room")) continue;
        if (seen.has(url.href)) continue;
        seen.add(url.href);
        shown += 1;
        const card = document.createElement("a");
        card.className = "pinned-jump";
        card.href = url.href;
        card.target = "_blank";
        card.rel = "noopener noreferrer";
        const host = document.createElement("strong");
        host.textContent = url.hostname.replace(/^www\./, "");
        const path = document.createElement("span");
        let readable = "";
        try { readable = decodeURIComponent(url.pathname); } catch { readable = url.pathname; }
        readable = readable.replace(/^\/+|\/+$/g, "").replace(/[-_/]+/g, " ").trim();
        path.textContent = readable
          ? `${readable} \u00b7 ${lp.labels?.open ?? ""}`
          : (lp.labels?.open ?? "");
        card.append(host, path);
        card.addEventListener("click", () => {
          void supabase.rpc(RPCS.recordMessageLinkPreview, { p_kind: "open" });
        });
        article.append(card);
        // Copy link (MESSAGES.linkPreview.copy): plain text under
        // the card; copies on the device, link never sent anywhere,
        // only a successful copy is counted.
        if (messageFeatures.linkCopy !== false) {
          const copyCfg = lp.copy ?? {};
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "pinned-jump";
          const copyText = document.createElement("strong");
          copyText.textContent = copyCfg.labels?.copy ?? "";
          copyBtn.append(copyText);
          let copyTimer = null;
          copyBtn.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(url.href);
              copyText.textContent = copyCfg.labels?.copied ?? "";
              void supabase.rpc(RPCS.recordMessageLinkCopy);
            } catch {
              copyText.textContent = copyCfg.labels?.failed ?? "";
            }
            clearTimeout(copyTimer);
            copyTimer = setTimeout(() => {
              copyText.textContent = copyCfg.labels?.copy ?? "";
            }, copyCfg.feedbackMs ?? 1600);
          });
          article.append(copyBtn);
        }
        const shownKey = `${message.id ?? "pending"}:${url.href}`;
        if (message.id !== undefined && !linkPreviewShownKeys.has(shownKey)) {
          linkPreviewShownKeys.add(shownKey);
          void supabase.rpc(RPCS.recordMessageLinkPreview, { p_kind: "shown" });
        }
      }
    }
    const messageAttachments = message.attachments?.length
      ? message.attachments
      : (message.attachment_path ? [{ attachment_path: message.attachment_path, attachment_name: message.attachment_name, attachment_type: message.attachment_type }] : []);
    const hasImagesOnly = messageAttachments.length > 0
      && messageAttachments.every((file) => file.attachment_type?.startsWith("image/"))
      && (messageAttachments.length === 1
        ? message.body === messageAttachments[0].attachment_name
        : message.body === `${messageAttachments.length} attachments`);
    if (hasImagesOnly && !message.deleted_at) {
      text.hidden = true;
      article.classList.add("has-image-only");
    }
    if (!message.deleted_at) messageAttachments.forEach((file) => {
      const isImage = file.attachment_type?.startsWith("image/");
      const attachment = document.createElement("a"); attachment.className = "message-attachment";
      if (isImage) attachment.classList.add("is-image-attachment");
      else attachment.textContent = file.attachment_name || "Download attachment";
      attachment.target = "_blank"; attachment.rel = "noopener noreferrer";
      attachment.href = "#";
      attachment.setAttribute("aria-label", isImage ? "Open attached photo" : `Download attachment ${attachment.textContent}`);
      if (isImage) attachment.addEventListener("click", (event) => {
        const image = attachment.querySelector("img");
        if (!image || !attachment.href || attachment.getAttribute("aria-disabled") === "true") return;
        event.preventDefault(); openPhotoViewer(image);
      });
      if (isImage) { const ph = document.createElement("span"); ph.className = "message-photo-placeholder"; ph.setAttribute("aria-hidden", "true"); attachment.append(ph); }
      const applyUrl = (url) => {
        if (!url) { attachment.removeAttribute("href"); attachment.setAttribute("aria-disabled", "true"); return; }
        attachment.href = url;
        if (isImage && !attachment.querySelector("img")) { const image = document.createElement("img"); image.src = url; image.alt = file.attachment_name || "Attached photo"; image.loading = "eager"; image.decoding = "async"; image.fetchPriority = "high"; image.addEventListener("load", () => attachment.querySelector(".message-photo-placeholder")?.remove(), { once: true }); attachment.prepend(image); }
      };
      if (file.previewUrl) applyUrl(file.previewUrl);
      const cached = signedAttachmentUrls.get(file.attachment_path);
      if (!file.previewUrl && cached?.expiresAt > Date.now() + MESSAGES.signedUrlRefreshMarginMs) applyUrl(cached.url);
      else if (!file.previewUrl) void supabase.storage.from(BUCKETS.directMessageAttachments).createSignedUrl(file.attachment_path, attachmentUrlTtlSeconds).then(({ data }) => { if (data?.signedUrl) signedAttachmentUrls.set(file.attachment_path, { url: data.signedUrl, expiresAt: Date.now() + attachmentUrlTtlSeconds * 1000 }); applyUrl(data?.signedUrl); });
      article.append(attachment);
    });
    article.append(meta);
    if (message.id !== undefined && !pending) renderReactionRow(article, message);
    if (message.id !== undefined && !message.deleted_at && !pending) {
      const actions = document.createElement("div"); actions.className = "message-actions"; actions.setAttribute("role","toolbar"); actions.setAttribute("aria-label","Message actions");
      const icon = (paths) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
      const icons = {
        reply: icon('<path d="m9 17-5-5 5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>'),
        trash: icon('<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/>'),
        pencil: icon('<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>'),
        smile: icon('<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01M15 9h.01"/>'),
        pin: icon('<path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8L5 14h14l-2.9-1.4A2 2 0 0 1 15 10.8V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1Z"/>'),
        star: icon('<path d="m12 3 2.7 5.6 6.1.8-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.4l6.1-.8Z"/>'),
        forward: icon('<path d="m15 17 5-5-5-5"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/>'),
      };
      let hideActionsTimer = null;
      // One pill at a time: sweeping the mouse/tapping down the chat
      // used to leave Reply/Delete/Edit hanging on every message.
      const keepActions = () => {
        clearTimeout(hideActionsTimer);
        thread.querySelectorAll(".message-bubble.show-actions").forEach((other) => {
          if (other !== article) other.classList.remove("show-actions", "show-reaction-picker");
        });
        article.classList.add("show-actions");
      };
      const scheduleHideActions = (force = false) => { clearTimeout(hideActionsTimer); hideActionsTimer = setTimeout(() => { if (article.matches(":focus-within") || (!force && article.matches(":hover"))) { scheduleHideActions(force); return; } article.classList.remove("show-actions", "show-reaction-picker"); }, force ? TIMEOUTS.messageActionsTouchHideMs : TIMEOUTS.messageActionsHideMs); };
      const actionButton = (label, svg, callback, cls="") => { const b=document.createElement("button"); b.type="button"; b.className=cls; b.innerHTML=svg; b.title=label; b.setAttribute("aria-label",label); b.addEventListener("click",(e)=>{e.stopPropagation();callback(b,e);}); actions.append(b); return b; };
      if (messageFeatures.reactions !== false) {
        let picker = null;
        const reactButton = actionButton(MESSAGES.labels.react, icons.smile, (_button, event) => {
          if (!picker) {
            picker = document.createElement("div");
            picker.className = "reaction-picker";
            picker.setAttribute("role", "toolbar");
            picker.setAttribute("aria-label", MESSAGES.labels.react);
            picker.replaceChildren(...MESSAGES.reactionEmojis.map((emoji) => {
              const choice = document.createElement("button");
              choice.type = "button";
              choice.textContent = emoji;
              choice.title = `${MESSAGES.labels.reactWith} ${emoji}`;
              choice.setAttribute("aria-label", `${MESSAGES.labels.reactWith} ${emoji}`);
              choice.addEventListener("click", (event) => {
                event.stopPropagation();
                article.classList.remove("show-reaction-picker");
                reactButton.setAttribute("aria-expanded", "false");
                void toggleReaction(message, emoji, article);
                scheduleHideActions(true);
              });
              return choice;
            }));
            picker.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") keepActions(); });
            picker.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") keepActions(); });
            picker.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !article.contains(e.relatedTarget)) scheduleHideActions(); });
            article.append(picker);
          }
          const own = (messageReactions.get(String(message.id)) || [])
            .find((reaction) => reaction.user_id === session.user.id);
          picker.querySelectorAll("button").forEach((choice) => {
            choice.setAttribute("aria-pressed", String(choice.textContent === own?.emoji));
          });
          const opening = !article.classList.contains("show-reaction-picker");
          article.classList.toggle("show-reaction-picker", opening);
          reactButton.setAttribute("aria-expanded", String(opening));
          keepActions();
          // Touch gets the longer window to reach an emoji; a mouse
          // keeps the picker while hovering (non-force hide check).
          scheduleHideActions(event?.pointerType !== "mouse");
        });
        reactButton.setAttribute("aria-haspopup", "true");
        reactButton.setAttribute("aria-expanded", "false");
      }
      if (messageFeatures.pinned !== false) {
        const pinButton = actionButton(
          isMessagePinned(message.id) ? MESSAGES.labels.unpin : MESSAGES.labels.pin,
          icons.pin,
          () => { void togglePin(message); scheduleHideActions(true); },
        );
        pinButton.dataset.pinMessageId = String(message.id);
        pinButton.setAttribute("aria-pressed", String(isMessagePinned(message.id)));
        pinButton.classList.toggle("is-active", isMessagePinned(message.id));
      }
      if (messageFeatures.starred !== false || isMessageStarred(message.id)) {
        const starButton = actionButton(
          isMessageStarred(message.id) ? MESSAGES.starred.labels.unstar : MESSAGES.starred.labels.star,
          icons.star,
          () => { void toggleStar(message); scheduleHideActions(true); },
        );
        starButton.dataset.starMessageId = String(message.id);
        starButton.setAttribute("aria-pressed", String(isMessageStarred(message.id)));
        starButton.classList.toggle("is-active", isMessageStarred(message.id));
      }
      if (messageFeatures.replies !== false) actionButton("Reply", icons.reply, () => {
        replyToId = message.id;
        let preview = form.parentElement.querySelector(".reply-draft");
        if (!preview) { preview = document.createElement("div"); preview.className = "reply-draft"; preview.setAttribute("role", "status"); form.before(preview); }
        const replyLabel = message.body.slice(0, MESSAGES.replyPreviewChars);
        preview.replaceChildren(document.createTextNode(`Replying to: ${replyLabel}`));
        const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel"; cancel.addEventListener("click", () => { replyToId = null; preview.remove(); }); preview.append(" ", cancel); body.focus();
      });
      if (messageFeatures.forward !== false && !hasImagesOnly && message.body?.trim()) {
        actionButton(MESSAGES.forward.labels.forward, icons.forward, () => {
          openForwardPicker(message, messageAttachments.length > 0);
          scheduleHideActions(true);
        });
      }
      const canDeleteMessage = messageFeatures.deletion !== false && message.sender_id === session.user.id;
      if (canDeleteMessage) actionButton("Delete message", icons.trash, async () => {
        if (!window.confirm("Delete this message?")) return;
        const { data: savedAttachments } = await supabase.from(TABLES.directMessageAttachments).select("attachment_path").eq("message_id", message.id);
        const attachmentPaths = [...(savedAttachments || []).map((item) => item.attachment_path), ...(message.attachment_path ? [message.attachment_path] : [])];
        // Delete first and verify it landed; only then remove storage
        // files, so a failed delete never leaves a live message with
        // its photos gone.
        const { data: deletedRows, error } = await supabase.from(TABLES.directMessages).update({ body: "Message deleted", deleted_at: new Date().toISOString() }).eq("id", message.id).select("id");
        if (error || !deletedRows?.length) { status.textContent = `Message could not be deleted${error ? `: ${error.message}` : ". Please try again."}`; return; }
        if (attachmentPaths.length) await supabase.storage.from(BUCKETS.directMessageAttachments).remove(attachmentPaths);
        void renderThread();
        void loadConversations(false);
      }, "is-delete");
      const editAgeMs = Date.now() - Date.parse(message.created_at);
      if (message.sender_id === session.user.id && messageFeatures.editing !== false && !hasImagesOnly && editAgeMs <= messageEditWindowMinutes * 60000) actionButton("Edit message", icons.pencil, () => {
        if (article.querySelector(".message-edit-form")) return;
        const editor = document.createElement("form"); editor.className = "message-edit-form";
        const input = document.createElement("textarea"); input.value = message.body; input.maxLength = MESSAGES.editMaxLength; input.rows = 2; input.setAttribute("aria-label", "Edit message");
        const save = document.createElement("button"); save.type = "submit"; save.textContent = "Save";
        const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel";
        cancel.addEventListener("click", () => { editor.remove(); text.hidden = false; });
        editor.append(input, save, cancel);
        text.hidden = true; text.after(editor); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
        editor.addEventListener("submit", async (event) => {
          event.preventDefault();
          const nextBody = input.value.trim();
          if (!nextBody) { status.textContent = "Message cannot be empty."; return; }
          save.disabled = true;
          const { data: editedRows, error } = await supabase.from(TABLES.directMessages)
            .update({ body: nextBody, edited_at: new Date().toISOString() })
            .eq("id", message.id).eq("sender_id", session.user.id).select("id");
          if (error || !editedRows?.length) { save.disabled = false; status.textContent = error ? `Message could not be edited: ${error.message}` : "The edit window for this message has closed."; return; }
          void renderThread();
        });
      });
      article.append(actions);
      article.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") keepActions(); });
      article.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") keepActions(); });
      article.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !article.contains(e.relatedTarget)) scheduleHideActions(); });
      actions.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") keepActions(); });
      actions.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") keepActions(); });
      actions.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !article.contains(e.relatedTarget)) scheduleHideActions(); });
      article.addEventListener("focusin", keepActions);
      article.addEventListener("focusout", (e) => { if (!article.contains(e.relatedTarget)) scheduleHideActions(); });
      let pressTimer = null;
      let longPressed = false;
      article.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") return; longPressed = false; pressTimer = setTimeout(() => { longPressed = true; keepActions(); scheduleHideActions(true); }, MESSAGES.longPressMs); });
      ["pointerup","pointercancel","pointerleave"].forEach((ev) => article.addEventListener(ev, () => clearTimeout(pressTimer)));
      article.addEventListener("click", (e) => { if (longPressed) { longPressed = false; return; } if (window.matchMedia("(hover: none)").matches && !e.target.closest("button,a")) { if (article.classList.contains("show-actions")) article.classList.remove("show-actions", "show-reaction-picker"); else { keepActions(); scheduleHideActions(true); } } });
      article.addEventListener("keydown", (e) => { if (e.key === "Escape") article.classList.remove("show-reaction-picker"); });
    }
    if (message.sender_id === session.user.id && !pending) {
      setMessageReceipt(article, Date.parse(message.created_at) <= peerLastReadAt);
    }
    return article;
  };
  const carryPhotoPreviews = (oldBubble, newBubble) => {
    const oldImages = [...oldBubble.querySelectorAll(".message-attachment.is-image-attachment img")];
    const newImages = [...newBubble.querySelectorAll(".message-attachment.is-image-attachment img")];
    newImages.forEach((image, i) => {
      const preview = oldImages[i]?.src;
      if (!preview?.startsWith("blob:") || image.src === preview) return;
      const signed = image.src;
      image.src = preview;
      const swap = new Image();
      swap.onload = () => { if (image.isConnected) image.src = signed; URL.revokeObjectURL(preview); };
      swap.onerror = () => URL.revokeObjectURL(preview);
      swap.src = signed;
    });
  };
  const loadMessageAttachments = async (messages) => {
    if (!messages.length) return;
    const { data, error } = await supabase.from(TABLES.directMessageAttachments)
      .select("message_id,attachment_path,attachment_name,attachment_type,attachment_size")
      .in("message_id", messages.map((message) => message.id));
    if (error) console.error("Additional message attachments could not be loaded.", error);
    const grouped = new Map();
    (data || []).forEach((file) => grouped.set(String(file.message_id), [...(grouped.get(String(file.message_id)) || []), file]));
    messages.forEach((message) => {
      const linked = grouped.get(String(message.id)) || [];
      const legacyAttachment = message.attachment_path ? [{
        attachment_path: message.attachment_path,
        attachment_name: message.attachment_name,
        attachment_type: message.attachment_type,
        attachment_size: message.attachment_size,
      }] : [];
      message.attachments = [...legacyAttachment, ...linked.filter((file) => file.attachment_path !== message.attachment_path)];
    });
    await primeAttachmentUrls(messages);
  };
  const loadReplyContexts = async (messages) => {
    const ids = [...new Set(messages.map((message) => message.reply_to_id).filter(Boolean))];
    if (!ids.length) return;
    const { data, error } = await supabase.from(TABLES.directMessages).select("id,body,sender_id,deleted_at").in("id", ids);
    if (error) { console.error("Reply context could not be loaded.", error); return; }
    const contexts = new Map((data || []).map((message) => [String(message.id), message]));
    messages.forEach((message) => { message.replyContext = contexts.get(String(message.reply_to_id)) || null; });
  };
  const getMessageDateKey = (timestamp) => {
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  };
  const createMessageSeparator = (className, label) => {
    const separator = document.createElement("div");
    separator.className = `message-separator ${className}`;
    separator.setAttribute("role", "separator");
    separator.setAttribute("aria-label", label);
    const text = document.createElement("span");
    text.textContent = label;
    separator.append(text);
    return separator;
  };
  const createDateSeparator = (timestamp) => {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    let label = date.toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
    });
    if (getMessageDateKey(timestamp) === getMessageDateKey(today)) label = "Today";
    else if (getMessageDateKey(timestamp) === getMessageDateKey(yesterday)) label = "Yesterday";
    return createMessageSeparator("message-date-separator", label);
  };
  const appendMessageWithDate = (container, message, bubble) => {
    const lastItem = [...container.querySelectorAll(".message-bubble,.message-call-log")].pop();
    const lastTimestamp = lastItem?.querySelector("time")?.dateTime;
    if (!lastTimestamp || getMessageDateKey(lastTimestamp) !== getMessageDateKey(message.created_at)) {
      container.append(createDateSeparator(message.created_at));
    }
    container.append(bubble);
  };
  // Call history lives in the chat timeline itself: answered calls
  // with duration, plus missed/declined/cancelled/failed, for both
  // people. Rows come from direct_calls (participant-only RLS), so
  // no extra message row is written when a call ends.
  const callLogTimestamp = (call) => call.ended_at || call.created_at;
  const formatCallDuration = (call) => {
    if (!call.answered_at || !call.ended_at) return "";
    const seconds = Math.max(0, Math.round((Date.parse(call.ended_at) - Date.parse(call.answered_at)) / 1000));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = String(seconds % 60).padStart(2, "0");
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
  };
  const createCallLog = (call) => {
    if (call.group) {
      const kind = call.kind === "video" ? "Video" : "Voice";
      const labels = CALLS.logLabels;
      let label;
      if (call.status === "declined") label = labels[`groupDeclined${kind}`];
      else if (call.status === "missed" || (call.status === "ringing" && call.group_status === "cancelled")) label = labels[`groupMissed${kind}`];
      else if (call.status === "failed" || call.group_status === "failed") label = labels[`groupFailed${kind}`];
      else label = labels[`group${kind}`];
      if (call.participant_peak > 1) label = `${label} · ${call.participant_peak} ${CALLS.labels.groupPeople}`;
      const duration = formatCallDuration(call);
      if (duration) label = `${label} · ${duration}`;
      const article = document.createElement("article");
      article.className = "message-call-log";
      article.dataset.callId = String(call.id);
      article.dataset.status = call.status;
      const text = document.createElement("strong");
      text.textContent = label;
      const time = document.createElement("time");
      time.dateTime = callLogTimestamp(call);
      time.textContent = new Date(time.dateTime).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
      article.append(text, time);
      return article;
    }
    const outgoing = call.caller_id === session.user.id;
    const kind = call.kind === "video" ? "Video" : "Voice";
    const labels = CALLS.logLabels;
    let label;
    if (call.status === "ended" && call.answered_at) {
      label = labels[`${outgoing ? "outgoing" : "incoming"}${kind}`];
      const duration = formatCallDuration(call);
      if (duration) label = `${label} · ${duration}`;
    } else if (call.status === "declined") {
      label = labels[`declined${kind}`];
    } else if (call.status === "cancelled") {
      label = outgoing ? labels[`cancelled${kind}`] : labels[`missed${kind}`];
    } else if (call.status === "missed") {
      label = outgoing ? labels[`noAnswer${kind}`] : labels[`missed${kind}`];
    } else {
      label = labels[`failed${kind}`];
    }
    const article = document.createElement("article");
    article.className = "message-call-log";
    article.dataset.callId = String(call.id);
    article.dataset.status = call.status;
    const text = document.createElement("strong");
    text.textContent = label;
    const time = document.createElement("time");
    time.dateTime = callLogTimestamp(call);
    time.textContent = new Date(time.dateTime).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
    article.append(text, time);
    return article;
  };
  const syncCallLogs = (calls) => {
    let added = false;
    const existing = new Set([...thread.querySelectorAll(".message-call-log")].map((node) => node.dataset.callId));
    [...calls].sort((a, b) => Date.parse(callLogTimestamp(a)) - Date.parse(callLogTimestamp(b))).forEach((call) => {
      if (existing.has(String(call.id))) return;
      const node = createCallLog(call);
      const timestamp = Date.parse(callLogTimestamp(call));
      const timeline = [...thread.querySelectorAll(".message-bubble[data-message-id],.message-call-log")];
      const next = timeline.find((item) => Date.parse(item.querySelector("time")?.dateTime) > timestamp);
      const previous = [...timeline].reverse().find((item) => Date.parse(item.querySelector("time")?.dateTime) <= timestamp);
      const needsSeparator = !previous
        || getMessageDateKey(previous.querySelector("time").dateTime) !== getMessageDateKey(callLogTimestamp(call));
      if (next) {
        const beforeNext = next.previousElementSibling;
        const nextAlreadySeparated = beforeNext?.classList.contains("message-date-separator")
          && getMessageDateKey(callLogTimestamp(call)) === getMessageDateKey(next.querySelector("time").dateTime);
        if (needsSeparator && !nextAlreadySeparated) next.before(createDateSeparator(callLogTimestamp(call)));
        next.before(node);
      } else {
        if (needsSeparator) thread.append(createDateSeparator(callLogTimestamp(call)));
        thread.append(node);
      }
      existing.add(String(call.id));
      added = true;
    });
    return added;
  };
  const fetchGroupCallLogs = async (conversationId, peerId) => {
    if (messageFeatures.callLog === false) return [];
    const { data, error } = await fetchAllRows((from, to) => supabase
      .from(TABLES.groupCallParticipants)
      .select("group_call_id,user_id,invited_by,log_conversation_id,status,created_at,joined_at,left_at,updated_at,group_calls(id,host_id,kind,status,participant_peak,origin_conversation_id,created_at,started_at,ended_at)")
      .eq("user_id", session.user.id)
      .order("updated_at", { ascending: false })
      .range(from, to));
    if (error) {
      console.error("Could not load group call history.", error);
      return [];
    }
    return (data || []).flatMap((participant) => {
      const groupCall = Array.isArray(participant.group_calls)
        ? participant.group_calls[0]
        : participant.group_calls;
      if (!groupCall) return [];
      const mapped = participant.log_conversation_id === conversationId
        || (!participant.log_conversation_id
          && (groupCall.host_id === peerId || participant.invited_by === peerId));
      const finished = ["declined", "missed", "left", "failed"].includes(participant.status)
        || ["cancelled", "ended", "failed"].includes(groupCall.status);
      if (!mapped || !finished) return [];
      return [{
        id: `group:${groupCall.id}`,
        group: true,
        kind: groupCall.kind,
        status: participant.status,
        group_status: groupCall.status,
        participant_peak: groupCall.participant_peak,
        created_at: groupCall.created_at,
        answered_at: participant.joined_at || groupCall.started_at,
        ended_at: participant.left_at || groupCall.ended_at || participant.updated_at,
        origin_conversation_id: groupCall.origin_conversation_id,
        host_id: groupCall.host_id,
        started_at: groupCall.started_at,
      }];
    });
  };
  const withoutConvertedDirectLogs = (calls, groupLogs, conversationId) => calls.filter((call) => {
    if (call.group) return true;
    return !groupLogs.some((groupLog) => groupLog.origin_conversation_id === conversationId
      && groupLog.started_at
      && Date.parse(groupLog.started_at) >= Date.parse(call.created_at)
      && Date.parse(groupLog.started_at) <= Date.parse(callLogTimestamp(call)) + 5000);
  });
  const loadOlderMessages = async () => {
    if (!currentId || !hasOlderMessages || loadingOlder || !oldestLoadedAt) return;
    loadingOlder = true; olderButton.disabled = true; olderButton.textContent = "Loading older messages…";
    const conversationId = currentId;
    const oldHeight = thread.scrollHeight;
    const { data, error } = await supabase.from(TABLES.directMessages)
      .select("id,sender_id,body,created_at,edited_at,deleted_at,reply_to_id,attachment_path,attachment_name,attachment_type,attachment_size")
      .eq("conversation_id", conversationId).gte("created_at", new Date(Date.now() - messageRetentionDays * 86400000).toISOString())
      .or(`created_at.lt.${oldestLoadedAt},and(created_at.eq.${oldestLoadedAt},id.lt.${oldestLoadedId})`)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(messagePageSize);
    loadingOlder = false; olderButton.disabled = false; olderButton.textContent = "Load older messages";
    if (error) { status.textContent = `Could not load older messages: ${error.message}`; return; }
    if (currentId !== conversationId) return;
    const older = (data || []).reverse();
    await Promise.all([loadMessageAttachments(older), loadReplyContexts(older), loadMessageReactions(older)]);
    hasOlderMessages = older.length === messagePageSize;
    syncOlderButtonVisibility();
    if (!older.length) return;
    const existingIds = new Set([...thread.querySelectorAll(".message-bubble[data-message-id]")].map((node) => node.dataset.messageId));
    const nodes = [];
    let previousKey = null;
    older.forEach((message) => {
      if (existingIds.has(String(message.id))) return;
      const key = getMessageDateKey(message.created_at);
      if (key !== previousKey) { nodes.push(createDateSeparator(message.created_at)); previousKey = key; }
      nodes.push(createMessageBubble(message));
    });
    thread.prepend(...nodes);
    if (messageFeatures.callLog !== false) {
      const { data: olderCalls } = await fetchAllRows((from, to) => supabase.from(TABLES.directCalls)
        .select("id,caller_id,callee_id,kind,status,created_at,answered_at,ended_at")
        .eq("conversation_id", conversationId)
        .in("status", CALLS.terminalStatuses)
        .gte("created_at", older[0].created_at)
        .order("created_at", { ascending: true })
        .range(from, to));
      const olderGroupCalls = (await fetchGroupCallLogs(
        conversationId,
        conversations.find((item) => item.conversation_id === conversationId)?.peer_id,
      )).filter((call) => Date.parse(callLogTimestamp(call)) >= Date.parse(older[0].created_at));
      const combinedOlderCalls = [...withoutConvertedDirectLogs(olderCalls || [], olderGroupCalls, conversationId), ...olderGroupCalls];
      if (combinedOlderCalls.length) syncCallLogs(combinedOlderCalls);
    }
    oldestLoadedAt = older[0].created_at;
    oldestLoadedId = older[0].id;
    thread.scrollTop += thread.scrollHeight - oldHeight;
    syncOlderButtonVisibility();
  };
  const renderThread = async (unreadCountAtOpen = null) => {
    const conversation = conversations.find((item) => item.conversation_id === currentId);
    const unreadCount = unreadCountAtOpen ?? (Number(conversation?.unread_count) || 0);
    heading.textContent = conversation
      ? (isGroup(conversation)
        ? `${conversationLabel(conversation)} · ${MESSAGES.groups.labels.memberCount.replace("{count}", String(conversation.member_count || groupMembers.length || 0))}`
        : `${conversation.display_name ? `${conversation.display_name}${conversation.username ? ` · @${conversation.username}` : ""}` : identityLabel(conversation)}`)
      : "Choose a conversation";
    const headingStatus = conversation && !isGroup(conversation)
      ? profileStatusLabel(peerStatuses.get(conversation.peer_id)) : "";
    if (headingStatus) {
      const statusText = document.createElement("span");
      statusText.className = "thread-status";
      statusText.textContent = ` · ${headingStatus}`;
      heading.append(statusText);
    }
    updateComposerState();
    if (!conversation) {
      pinnedMessages = [];
      renderPinnedBar();
      clearThreadSearch();
      syncThreadSearchBar();
      syncMediaGallery();
      syncSharedList();
      syncSharedAlbums();
      syncPlanBoard();
      syncAnnouncements();
      syncSavedRepliesToggle();
      thread.replaceChildren();
      const emptyState = document.createElement("div"); emptyState.className = "empty-thread-state";
      const marker = document.createElement("span"); marker.className = "empty-thread-marker"; marker.setAttribute("aria-hidden", "true"); marker.textContent = "✦";
      const title = document.createElement("strong"); title.textContent = "Ready to start talking?";
      const description = document.createElement("p");
      description.textContent = conversations.length
        ? "Choose a conversation when you’re ready. Unread messages will stay unread until then."
        : "Find someone by username to start a conversation.";
      emptyState.append(marker, title, description);
      thread.append(emptyState);
      renderedConversationId = null;
      if (archiveButton) archiveButton.disabled = true;
      if (muteButton) muteButton.disabled = true;
      if (settingsButton) settingsButton.disabled = true;
      if (olderButton) olderButton.hidden = true;
      return;
    }
    const conversationId = currentId;
    const isSameConversation = renderedConversationId === conversationId;
    if (!isSameConversation) clearThreadSearch();
    syncThreadSearchBar();
    syncMediaGallery();
    syncSharedList();
    syncSharedAlbums();
    syncPlanBoard();
    syncAnnouncements();
    syncSavedRepliesToggle();
    const wasAtBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 48;
    const cutoff = new Date(Date.now() - messageRetentionDays * 86400000).toISOString();
    const [messagesResult, conversationResult, callsResult] = await Promise.all([
      supabase.from(TABLES.directMessages).select("id,sender_id,body,created_at,edited_at,deleted_at,reply_to_id,attachment_path,attachment_name,attachment_type,attachment_size,expires_at").eq("conversation_id", conversationId).gte("created_at", cutoff).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(messagePageSize),
      supabase.from(TABLES.directConversations).select("user_one,user_two,last_read_one_at,last_read_two_at,disappearing_seconds").eq("id", conversationId).maybeSingle(),
      messageFeatures.callLog === false
        ? Promise.resolve({ data: [], error: null })
        : fetchAllRows((from, to) => supabase.from(TABLES.directCalls)
          .select("id,caller_id,callee_id,kind,status,created_at,answered_at,ended_at")
          .eq("conversation_id", conversationId)
          .in("status", CALLS.terminalStatuses)
          .gte("created_at", cutoff)
          .order("created_at", { ascending: false })
          .range(from, to)),
    ]);
    if (messagesResult.error) { status.textContent = `Could not load messages: ${messagesResult.error.message}`; return; }
    if (conversationResult.error) {
      console.error("Could not load the conversation read receipt.", conversationResult.error);
    }
    if (callsResult.error) {
      console.error("Could not load call history.", callsResult.error);
    }
    const groupCallLogs = await fetchGroupCallLogs(conversationId, conversation.peer_id);
    if (isGroup(conversation)) await loadGroupMembers(conversationId);
    else { groupMembers = []; groupMembersFor = null; }
    if (groupPanelOpen) renderGroupPanel();
    if (currentId !== conversationId) return;
    disappearingSeconds = conversationResult.data?.disappearing_seconds ?? null;
    disappearingFor = conversationId;
    syncDisappearingControls();
    // Expired rows are already unreadable server-side; drop any that
    // expired in flight and re-render when the next one is due, so
    // an open chat disappears them on time without a reload.
    const messageRows = (messagesResult.data ?? []).filter((row) =>
      !row.expires_at || Date.parse(row.expires_at) > Date.now());
    if (disappearingExpiryTimer) clearTimeout(disappearingExpiryTimer);
    const nextExpiry = Math.min(...messageRows
      .map((row) => Date.parse(row.expires_at)).filter(Number.isFinite));
    if (Number.isFinite(nextExpiry)) {
      disappearingExpiryTimer = setTimeout(() => {
        if (currentId === conversationId) void renderThread();
      }, Math.min(Math.max(nextExpiry - Date.now(), 0) + 250, 2147483647));
    }
    await Promise.all([loadMessageAttachments(messageRows), loadReplyContexts(messageRows),
      loadMessageReactions(messageRows), loadPinnedMessages(conversationId)]);
    if (currentId !== conversationId) return;
    const messages = messageRows.reverse();
    // Only call logs inside the loaded message window: an older call
    // above a full page of newer messages would look out of context.
    const callLogs = [...withoutConvertedDirectLogs(callsResult.data || [], groupCallLogs, conversationId), ...groupCallLogs]
      .filter((call) => messages.length < messagePageSize
        || !messages[0]
        || Date.parse(callLogTimestamp(call)) >= Date.parse(messages[0].created_at))
      .sort((a, b) => Date.parse(callLogTimestamp(a)) - Date.parse(callLogTimestamp(b)));
    hasOlderMessages = messages.length === messagePageSize;
    if (!isSameConversation) { oldestLoadedAt = messages[0]?.created_at || null; oldestLoadedId = messages[0]?.id || null; }
    syncOlderButtonVisibility();
    const conversationState = conversationResult.data;
    const otherMemberReads = isGroup(conversation)
      ? groupMembers.filter((member) => member.user_id !== session.user.id)
        .map((member) => Date.parse(member.last_read_at)).filter(Number.isFinite)
      : [];
    const peerLastReadAt = isGroup(conversation)
      ? (otherMemberReads.length ? Math.min(...otherMemberReads) : Number.NaN)
      : (conversationState
        ? Date.parse(conversationState.user_one === session.user.id
          ? conversationState.last_read_two_at
          : conversationState.last_read_one_at)
        : Number.NaN);
    if (!isSameConversation) {
      const unreadMessages = unreadCount > 0
        ? messages.filter((message) => message.sender_id !== session.user.id).slice(-unreadCount)
        : [];
      const unreadBoundaryId = unreadMessages.length ? String(unreadMessages[0].id) : null;
      const nodes = [];
      let previousDateKey = null;
      const timeline = [
        ...messages.map((message) => ({ at: message.created_at, message })),
        ...callLogs.map((call) => ({ at: callLogTimestamp(call), call })),
      ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      timeline.forEach((item) => {
        const dateKey = getMessageDateKey(item.at);
        if (dateKey !== previousDateKey) {
          nodes.push(createDateSeparator(item.at));
          previousDateKey = dateKey;
        }
        if (item.call) {
          nodes.push(createCallLog(item.call));
          return;
        }
        if (String(item.message.id) === unreadBoundaryId) {
          nodes.push(createMessageSeparator("message-unread-separator", "Unread messages"));
        }
        nodes.push(createMessageBubble(item.message, false, peerLastReadAt));
      });
      [...thread.querySelectorAll(".message-bubble[data-pending='true']")].forEach((pendingBubble) => {
        const pendingTime = pendingBubble.querySelector("time")?.dateTime;
        const pendingBody = pendingBubble.querySelector("p")?.textContent;
        const alreadyLoaded = messages.some((message) => message.sender_id === session.user.id
          && message.body === pendingBody && Math.abs(Date.parse(message.created_at) - Date.parse(pendingTime)) < 60000);
        if (alreadyLoaded) { pendingBubble.remove(); return; }
        const dateKey = getMessageDateKey(pendingTime);
        if (dateKey !== previousDateKey) { nodes.push(createDateSeparator(pendingTime)); previousDateKey = dateKey; }
        nodes.push(pendingBubble);
      });
      thread.replaceChildren(...nodes);
      renderedConversationId = conversationId;
      renderPinnedBar();
      thread.scrollTop = thread.scrollHeight;
      if (pendingStarredJump !== null) {
        const jumpId = pendingStarredJump; pendingStarredJump = null;
        void jumpToPinnedMessage(jumpId, MESSAGES.starred.labels.notLoaded, MESSAGES.starred.jumpLoadAttempts);
      }
      syncOlderButtonVisibility();
      if (jumpButton) jumpButton.hidden = true;
      return;
    }

    const messageIds = new Set(messages.map((message) => String(message.id)));
    const existingMessages = new Map([...thread.querySelectorAll(".message-bubble[data-message-id]")]
      .map((bubble) => [bubble.dataset.messageId, bubble]));
    existingMessages.forEach((bubble, id) => {
      const timestamp = bubble.querySelector("time")?.dateTime;
      if (!messageIds.has(id) && (!oldestLoadedAt || timestamp >= oldestLoadedAt)) {
        bubble.remove();
        existingMessages.delete(id);
      }
    });
    let addedMessage = false;
    messages.forEach((message) => {
      const id = String(message.id);
      if (existingMessages.has(id)) {
        const existing = existingMessages.get(id);
        const sourceState = bubbleSourceState(message);
        if (existing.dataset.sourceState !== sourceState) {
          const replacement = createMessageBubble(message, false, peerLastReadAt);
          if (existing.classList.contains("show-actions")) replacement.classList.add("show-actions");
          carryPhotoPreviews(existing, replacement);
          existing.replaceWith(replacement); existingMessages.set(id, replacement);
        }
        return;
      }
      const pendingBubble = thread.querySelector(".message-bubble[data-pending='true']");
      if (pendingBubble?.classList.contains("is-mine") && pendingBubble.querySelector("p").textContent === message.body) {
        const promotedBubble = createMessageBubble(message, false, peerLastReadAt);
        carryPhotoPreviews(pendingBubble, promotedBubble);
        pendingBubble.replaceWith(promotedBubble);
        existingMessages.set(id, promotedBubble);
        addedMessage = true;
        return;
      }
      const bubble = createMessageBubble(message);
      appendMessageWithDate(thread, message, bubble);
      existingMessages.set(id, bubble);
      addedMessage = true;
    });
    messages.forEach((message) => {
      if (message.sender_id !== session.user.id) return;
      const bubble = existingMessages.get(String(message.id));
      if (bubble) setMessageReceipt(bubble, Date.parse(message.created_at) <= peerLastReadAt);
    });
    const addedCallLog = syncCallLogs(callLogs);
    renderPinnedBar();
    if (pendingStarredJump !== null) {
      const jumpId = pendingStarredJump; pendingStarredJump = null;
      void jumpToPinnedMessage(jumpId, MESSAGES.starred.labels.notLoaded, MESSAGES.starred.jumpLoadAttempts);
    }
    if ((addedMessage || addedCallLog) && wasAtBottom) thread.scrollTop = thread.scrollHeight;
    else if ((addedMessage || addedCallLog) && jumpButton) jumpButton.hidden = false;
  };
  if (!session) {
    status.textContent = "Loading…"; // nav guard handles signed-out -> /signin
  } else {
    const settingsResult = await supabase.from(TABLES.siteSettings).select("key,value").in("key", [SITE_SETTING_KEYS.privateMessagesEnabled, SITE_SETTING_KEYS.privateMessageRetentionDays, SITE_SETTING_KEYS.privateMessageHistoryPageSize, SITE_SETTING_KEYS.privateMessageAttachmentMaxBytes, SITE_SETTING_KEYS.privateMessageAttachmentMimeTypes, SITE_SETTING_KEYS.privateMessageMaxAttachmentsPerMessage, SITE_SETTING_KEYS.privateMessageEditWindowMinutes, SITE_SETTING_KEYS.privateMessageAttachmentUrlTtlSeconds, SITE_SETTING_KEYS.privateMessageAttachmentsEnabled, SITE_SETTING_KEYS.privateMessageRepliesEnabled, SITE_SETTING_KEYS.privateMessageEditingEnabled, SITE_SETTING_KEYS.privateMessageDeletionEnabled, SITE_SETTING_KEYS.privateMessageArchiveEnabled, SITE_SETTING_KEYS.privateMessageMuteEnabled, SITE_SETTING_KEYS.privateMessageMuteDurationsEnabled, SITE_SETTING_KEYS.privateMessageConversationDeletionEnabled, SITE_SETTING_KEYS.privateMessageInboxSearchEnabled, SITE_SETTING_KEYS.privateMessageCallsEnabled, SITE_SETTING_KEYS.privateMessageGroupCallsEnabled, SITE_SETTING_KEYS.privateMessageCallLogEnabled, SITE_SETTING_KEYS.privateMessageReactionsEnabled, SITE_SETTING_KEYS.privateMessagePinnedEnabled, SITE_SETTING_KEYS.privateMessageThreadSearchEnabled, SITE_SETTING_KEYS.privateMessageMediaGalleryEnabled, SITE_SETTING_KEYS.privateMessageMediaGalleryFilterEnabled, SITE_SETTING_KEYS.privateMessageStarredEnabled, SITE_SETTING_KEYS.privateMessageForwardEnabled, SITE_SETTING_KEYS.privateMessageGroupsEnabled, SITE_SETTING_KEYS.privateMessageGroupAdminsEnabled, SITE_SETTING_KEYS.privateMessageDraftsEnabled, SITE_SETTING_KEYS.privateMessageSavedRepliesEnabled, SITE_SETTING_KEYS.privateMessageExportEnabled, SITE_SETTING_KEYS.privateMessageDisappearingEnabled, SITE_SETTING_KEYS.privateMessageChatWallpaperEnabled, SITE_SETTING_KEYS.privateMessageLinkPreviewEnabled, SITE_SETTING_KEYS.privateMessageLinkCopyEnabled, SITE_SETTING_KEYS.privateMessagePinChatEnabled, SITE_SETTING_KEYS.privateMessagePinChatSearchEnabled, SITE_SETTING_KEYS.privateMessageChatFoldersEnabled, SITE_SETTING_KEYS.privateMessageScheduledEnabled, SITE_SETTING_KEYS.privateMessageCopyChatEnabled, SITE_SETTING_KEYS.privateMessageUnreadDigestEnabled, SITE_SETTING_KEYS.privateMessageChatActivityEnabled, SITE_SETTING_KEYS.privateMessageChatActivityCopyEnabled, SITE_SETTING_KEYS.privateMessageThreadInfoEnabled, SITE_SETTING_KEYS.privateMessageThreadInfoCopyEnabled, SITE_SETTING_KEYS.privateMessageCopyPinnedEnabled, SITE_SETTING_KEYS.privateMessageSharedListEnabled, SITE_SETTING_KEYS.privateMessageSharedAlbumEnabled, SITE_SETTING_KEYS.privateMessageSharedAlbumSearchEnabled, SITE_SETTING_KEYS.privateMessageGroupPlanBoardEnabled, SITE_SETTING_KEYS.privateMessageGroupAnnouncementsEnabled, SITE_SETTING_KEYS.privateMessageGroupAnnouncementSearchEnabled, SITE_SETTING_KEYS.jamInChatEnabled]);
    const messageSettings = Object.fromEntries((settingsResult.data || []).map((setting) => [setting.key, setting.value]));
    const enabledResult = { data: { value: messageSettings.private_messages_enabled } };
    messageRetentionDays = Math.max(1, Number(messageSettings.private_message_retention_days) || MESSAGES.defaults.retentionDays);
    messagePageSize = Math.max(MESSAGES.defaults.historyPageSizeMin, Number(messageSettings.private_message_history_page_size) || MESSAGES.defaults.historyPageSize);
    messageEditWindowMinutes = Math.max(1, Number(messageSettings.private_message_edit_window_minutes) || MESSAGES.defaults.editWindowMinutes);
    maxAttachmentCount = Math.max(1, Math.min(MESSAGES.defaults.maxAttachmentsMax, Number(messageSettings.private_message_max_attachments_per_message) || MESSAGES.defaults.maxAttachments));
    messageFeatures = {
      attachments: messageSettings.private_message_attachments_enabled !== "false",
      replies: messageSettings.private_message_replies_enabled !== "false",
      editing: messageSettings.private_message_editing_enabled !== "false",
      deletion: messageSettings.private_message_deletion_enabled !== "false",
      archive: messageSettings.private_message_archive_enabled !== "false",
      mute: messageSettings.private_message_mute_enabled !== "false",
      muteDurations: messageSettings.private_message_mute_durations_enabled !== "false",
      conversationDeletion: messageSettings.private_message_conversation_deletion_enabled !== "false",
      inboxSearch: messageSettings.private_message_inbox_search_enabled !== "false",
      calls: messageSettings.private_message_calls_enabled !== "false" && messageSettings.private_messages_enabled !== "false",
      groupCalls: messageSettings.private_message_calls_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false"
        && messageSettings.private_message_group_calls_enabled !== "false",
      callLog: messageSettings.private_message_call_log_enabled !== "false",
      reactions: messageSettings.private_message_reactions_enabled !== "false",
      pinned: messageSettings.private_message_pinned_enabled !== "false",
      threadSearch: messageSettings.private_message_thread_search_enabled !== "false",
      mediaGallery: messageSettings.private_message_media_gallery_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      mediaGalleryFilter: messageSettings.private_message_media_gallery_filter_enabled !== "false",
      starred: messageSettings.private_message_starred_enabled !== "false",
      forward: messageSettings.private_message_forward_enabled !== "false",
      groups: messageSettings.private_message_groups_enabled !== "false",
      groupAdmins: messageSettings.private_message_group_admins_enabled !== "false",
      drafts: messageSettings.private_message_drafts_enabled !== "false",
      savedReplies: messageSettings.private_message_saved_replies_enabled !== "false",
      export: messageSettings.private_message_export_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      disappearing: messageSettings.private_message_disappearing_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      chatWallpaper: messageSettings.private_message_chat_wallpaper_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      jamInChat: messageSettings.jam_in_chat_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      linkPreview: messageSettings.private_message_link_preview_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      pinChat: messageSettings.private_message_pin_chat_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      pinChatSearch: messageSettings.private_message_pin_chat_search_enabled !== "false"
        && messageSettings.private_message_pin_chat_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      chatFolders: messageSettings.private_message_chat_folders_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      scheduled: messageSettings.private_message_scheduled_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      copyChat: messageSettings.private_message_copy_chat_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      unreadDigest: messageSettings.private_message_unread_digest_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      chatActivity: messageSettings.private_message_chat_activity_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      chatActivityCopy: messageSettings.private_message_chat_activity_copy_enabled !== "false"
        && messageSettings.private_message_chat_activity_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      threadInfo: messageSettings.private_message_thread_info_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      threadInfoCopy: messageSettings.private_message_thread_info_copy_enabled !== "false"
        && messageSettings.private_message_thread_info_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      copyPinned: messageSettings.private_message_copy_pinned_enabled !== "false"
        && messageSettings.private_message_pinned_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      sharedList: messageSettings.private_message_shared_list_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      sharedAlbum: messageSettings.private_message_shared_album_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      sharedAlbumSearch: messageSettings.private_message_shared_album_search_enabled !== "false"
        && messageSettings.private_message_shared_album_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      sharedListCopy: messageSettings.private_message_shared_list_copy_enabled !== "false"
        && messageSettings.private_message_shared_list_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      groupPlanBoard: messageSettings.private_message_group_plan_board_enabled !== "false"
        && messageSettings.private_message_groups_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      groupAnnouncements: messageSettings.private_message_group_announcements_enabled !== "false"
        && messageSettings.private_message_groups_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      groupAnnouncementSearch: messageSettings.private_message_group_announcement_search_enabled !== "false"
        && messageSettings.private_message_group_announcements_enabled !== "false"
        && messageSettings.private_message_groups_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
      linkCopy: messageSettings.private_message_link_copy_enabled !== "false"
        && messageSettings.private_message_link_preview_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false",
    };
    attachmentUrlTtlSeconds = Math.max(MESSAGES.defaults.attachmentUrlTtlMinSeconds, Math.min(MESSAGES.defaults.attachmentUrlTtlMaxSeconds, Number(messageSettings.private_message_attachment_url_ttl_seconds) || MESSAGES.defaults.attachmentUrlTtlSeconds));
    const maxAttachmentBytes = Number(messageSettings.private_message_attachment_max_bytes) || MESSAGES.defaults.attachmentMaxBytes;
    const allowedAttachmentTypes = new Set((messageSettings.private_message_attachment_mime_types || MESSAGES.defaults.attachmentMimeTypes).split(",").map((item) => item.trim()).filter(Boolean));
    if (attachmentInput && allowedAttachmentTypes.size) attachmentInput.accept = [...allowedAttachmentTypes].join(",");
    const showRetryButton = (message) => {
      status.replaceChildren(document.createTextNode(`${message} `));
      const retry = document.createElement("button");
      retry.type = "button"; retry.className = "message-retry-button"; retry.textContent = "Retry";
      retry.addEventListener("click", () => form.requestSubmit());
      status.append(retry);
    };
    const uploadAttachmentWithProgress = async (path, file, index, total) => {
      const authResult = await supabase.auth.getSession();
      const activeSession = authResult.data?.session;
      if (!activeSession) return { error: { message: "Your session expired. Reload and try again." } };
      session = activeSession;
      const objectPath = path.split("/").map(encodeURIComponent).join("/");
      return new Promise((resolve) => {
        const request = new XMLHttpRequest();
        request.open("POST", `${supabase.supabaseUrl.replace(/\/$/, "")}/storage/v1/object/direct-message-attachments/${objectPath}`);
        request.setRequestHeader("apikey", supabase.supabaseKey);
        request.setRequestHeader("Authorization", `Bearer ${activeSession.access_token}`);
        request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        request.setRequestHeader("cache-control", "3600");
        request.setRequestHeader("x-upsert", "false");
        request.upload.addEventListener("progress", (progress) => {
          if (typeof index === "function") { index(progress.loaded, progress.total); return; }
          const percent = progress.lengthComputable ? ` · ${Math.round(progress.loaded / progress.total * 100)}%` : "";
          status.textContent = `Uploading attachment ${index + 1} of ${total}${percent}`;
        });
        request.addEventListener("load", () => {
          let result = {};
          try { result = JSON.parse(request.responseText || "{}"); } catch { /* Keep the HTTP status as the fallback. */ }
          resolve(request.status >= 200 && request.status < 300
            ? { error: null }
            : { error: { message: result.message || result.error || `Upload failed (${request.status}).` } });
        }, { once: true });
        request.addEventListener("error", () => resolve({ error: { message: "Network error while uploading the attachment." } }), { once: true });
        request.addEventListener("abort", () => resolve({ error: { message: "Attachment upload was interrupted." } }), { once: true });
        request.send(file);
      });
    };
    syncFeatureControls();
    messageCalls = initMessageCalls({
      supabase,
      session,
      statusEl: status,
      resolvePeer: (row) => conversations.find((item) => item.conversation_id === row.conversation_id)
        || conversations.find((item) => item.peer_id === row.caller_id)
        || null,
    });
    messageCalls.setEnabled(messageFeatures.calls);
    messageCalls.setConversation(conversations.find((item) => item.conversation_id === currentId) || null);
    canSendMessages = await ensureUsername({ supabase, user: session.user });
    profilePrompt.hidden = true;
    updateComposerState();
    if (enabledResult.data?.value === "false") { status.textContent = "Private messages are currently unavailable."; form.hidden = true; }
    else status.textContent = "";
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (sendInProgress) return;
      let uploadedAttachments = [];
      let pendingBubble = null;
      let textToSend = "";
      try {
      const value = body.value.trim();
      textToSend = value;
      if ((!value && !selectedAttachments.length) || !currentId) return;
      if (!canSendMessages) { profilePrompt.hidden = false; return; }
      sendInProgress = true;
      updateComposerState();
      const conversationId = currentId;
      const filesToSend = [...selectedAttachments];
      if (filesToSend.length > maxAttachmentCount) {
        status.textContent = `Choose up to ${maxAttachmentCount} attachments per message.`; sendInProgress = false; updateComposerState(); return;
      }
      if (filesToSend.length && messageFeatures.attachments === false) {
        status.textContent = "Attachments are currently unavailable."; sendInProgress = false; updateComposerState(); return;
      }
      if (filesToSend.some((file) => !allowedAttachmentTypes.has(file.type) || !maxAttachmentBytes || file.size > maxAttachmentBytes)) {
        status.textContent = "One or more files have a type or size that is not allowed."; sendInProgress = false; updateComposerState(); return;
      }
      const messageBody = value || (filesToSend.length === 1 ? filesToSend[0].name : `${filesToSend.length} attachments`);
      // Instant bubble with local photo previews BEFORE any upload starts.
      pendingBubble = createMessageBubble({
        sender_id: session.user.id,
        body: messageBody,
        created_at: new Date().toISOString(),
        attachments: filesToSend.map((file) => ({
          attachment_name: file.name,
          attachment_type: file.type,
          previewUrl: isImageFile(file) ? URL.createObjectURL(file) : null,
        })),
      }, true);
      appendMessageWithDate(thread, {
        created_at: pendingBubble.querySelector("time").dateTime,
      }, pendingBubble);
      thread.scrollTop = thread.scrollHeight;
      body.value = "";
      resizeComposer();
      clearTypingDraft();
      selectedAttachments = []; renderAttachmentChips();
      // Upload all attachments in parallel with aggregate progress.
      const totalBytes = filesToSend.reduce((sum, file) => sum + file.size, 0);
      const loadedBytes = filesToSend.map(() => 0);
      status.textContent = filesToSend.length ? "Uploading photo…" : "Sending message…";
      const uploadResults = await Promise.all(filesToSend.map(async (file, index) => {
        const attachmentPath = `${conversationId}/${session.user.id}/${crypto.randomUUID()}`;
        const { error: uploadError } = await uploadAttachmentWithProgress(attachmentPath, file, (loaded) => {
          loadedBytes[index] = loaded;
          const percent = totalBytes ? Math.round(loadedBytes.reduce((a, b) => a + b, 0) / totalBytes * 100) : 100;
          status.textContent = `Uploading photo… ${percent}%`;
        }, filesToSend.length);
        return { file, attachmentPath, uploadError };
      }));
      uploadedAttachments = uploadResults.filter((r) => !r.uploadError)
        .map((r) => ({ attachment_path: r.attachmentPath, attachment_name: r.file.name, attachment_type: r.file.type, attachment_size: r.file.size }));
      const failedUpload = uploadResults.find((r) => r.uploadError);
      if (failedUpload) {
        if (uploadedAttachments.length) await supabase.storage.from(BUCKETS.directMessageAttachments).remove(uploadedAttachments.map((item) => item.attachment_path));
        uploadedAttachments = [];
        pendingBubble.remove(); pendingBubble = null;
        if (!body.value) { body.value = value; resizeComposer(); }
        selectedAttachments = filesToSend; renderAttachmentChips();
        sendInProgress = false; updateComposerState();
        showRetryButton(`Attachment could not be uploaded: ${failedUpload.uploadError.message}`);
        return;
      }
      status.textContent = "Sending message…";
      const { data: sentMessage, error } = await supabase
        .from(TABLES.directMessages)
        .insert({
          conversation_id: conversationId,
          sender_id: session.user.id,
          body: messageBody,
          reply_to_id: replyToId,
          ...(uploadedAttachments[0] ? {
            attachment_path: uploadedAttachments[0].attachment_path,
            attachment_name: uploadedAttachments[0].attachment_name,
            attachment_type: uploadedAttachments[0].attachment_type,
            attachment_size: uploadedAttachments[0].attachment_size,
          } : {}),
        })
        .select("id,created_at")
        .single();
      if (!error && uploadedAttachments.length) {
        status.textContent = "Finishing attachment…";
        const attachmentRows = uploadedAttachments.slice(1).map((item) => ({ ...item, message_id: sentMessage.id, uploaded_by: session.user.id }));
        if (attachmentRows.length) {
          const { error: attachmentError } = await supabase.from(TABLES.directMessageAttachments).insert(attachmentRows);
          if (attachmentError) {
            await supabase.storage.from(BUCKETS.directMessageAttachments).remove(uploadedAttachments.map((item) => item.attachment_path));
            await supabase.from(TABLES.directMessages).update({ body: "Message deleted", deleted_at: new Date().toISOString() }).eq("id", sentMessage.id);
            if (!body.value) { body.value = value; resizeComposer(); saveConversationDraft(conversationId); }
            sendInProgress = false; updateComposerState();
            showRetryButton(`Attachments could not be linked to the message: ${attachmentError.message}`);
            void renderThread(); return;
          }
        }
      }
      sendInProgress = false;
      updateComposerState();
      if (error) {
        pendingBubble.remove();
        if (uploadedAttachments.length) await supabase.storage.from(BUCKETS.directMessageAttachments).remove(uploadedAttachments.map((item) => item.attachment_path));
        selectedAttachments = filesToSend; renderAttachmentChips();
        if (!body.value) {
          body.value = value;
          resizeComposer();
          recordTypingActivity();
        }
        updateComposerState();
        saveConversationDraft(conversationId);
        showRetryButton(`Message could not be sent: ${error.message}`);
        console.error("Direct message could not be sent.", error);
        return;
      }
      pendingBubble.removeAttribute("data-pending");
      pendingBubble.dataset.messageId = String(sentMessage.id);
      pendingBubble.dataset.sourceState = `pending|${messageBody}`;
      const sentTime = pendingBubble.querySelector("time");
      sentTime.dateTime = sentMessage.created_at;
      sentTime.textContent = new Date(sentMessage.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
      setMessageReceipt(pendingBubble, false);
      void renderThread();
      selectedAttachments = []; renderAttachmentChips();
      discardConversationDraft(conversationId);
      updateComposerState();
      replyToId = null; form.parentElement.querySelector(".reply-draft")?.remove();
      status.textContent = "Message sent.";
      void sendPushEvent(supabase, { action: "message", messageId: sentMessage.id });
      void loadConversations(false);
      } catch (error) {
        pendingBubble?.remove();
        try {
          if (uploadedAttachments.length) {
            const cleanup = await supabase.storage.from(BUCKETS.directMessageAttachments).remove(uploadedAttachments.map((item) => item.attachment_path));
            if (cleanup.error) console.error("Unsent chat attachments could not be cleaned up.", cleanup.error);
          }
        } catch (cleanupError) { console.error("Unsent chat attachments could not be cleaned up.", cleanupError); }
        if (textToSend && !body.value) { body.value = textToSend; resizeComposer(); }
        sendInProgress = false;
        updateComposerState();
        saveConversationDraft();
        showRetryButton(`Message could not be sent: ${error?.message || "Unexpected error. Please try again."}`);
        console.error("Unexpected error while sending a direct message.", error);
      }
    });
    body.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      if (body.value.trim() || selectedAttachments.length) form.requestSubmit();
    });
    await loadStarredMessages();
    await loadSavedReplies();
    await loadScheduled();
    void sendDueScheduled();
    window.setInterval(() => { void sendDueScheduled(); },
      MESSAGES.scheduled.checkIntervalMs);
    await loadConversations();
    renderStarredList();
    if (currentId) restoreConversationDraft(currentId);
    if (currentId && document.visibilityState === "visible") void markConversationRead(currentId);
    const messageChannel = supabase
      .channel(CHANNELS.directMessagesLive)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.directMessages }, ({ new: message }) => {
        if (message.conversation_id === currentId && document.visibilityState === "visible") {
          void renderThread();
          if (message.sender_id !== session.user.id) void markConversationRead(currentId);
        } else {
          void loadConversations(false);
        }
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: TABLES.directMessages }, ({ old: message }) => {
        if (message.conversation_id === currentId) void renderThread();
        void loadConversations(false);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.directMessages }, async ({ new: message }) => {
        if (message.conversation_id === currentId && document.visibilityState === "visible") {
          const bubble = thread.querySelector(`[data-message-id="${message.id}"]`);
          if (bubble) {
            const { data } = await supabase.from(TABLES.directMessages).select("id,conversation_id,sender_id,body,created_at,edited_at,deleted_at,reply_to_id,attachment_path,attachment_name,attachment_type,attachment_size").eq("id", message.id).maybeSingle();
            if (data && currentId === data.conversation_id) {
              await loadMessageAttachments([data]); await loadReplyContexts([data]); await loadMessageReactions([data]);
              const replacement = createMessageBubble(data);
              if (bubble.classList.contains("show-actions")) replacement.classList.add("show-actions");
              bubble.replaceWith(replacement);
            }
          }
          void renderThread();
        }
        else void loadConversations(false);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.directMessageReactions }, async ({ new: next, old: previous }) => {
        const messageId = next?.message_id ?? previous?.message_id;
        const bubble = messageId !== undefined
          ? thread.querySelector(`[data-message-id="${messageId}"]`) : null;
        if (!bubble || document.visibilityState !== "visible") return;
        const { data } = await supabase.from(TABLES.directMessages)
          .select("id,sender_id,body,created_at,edited_at,deleted_at,reply_to_id,attachment_path,attachment_name,attachment_type,attachment_size")
          .eq("id", messageId).maybeSingle();
        if (!data || !bubble.isConnected) return;
        await loadMessageAttachments([data]); await loadReplyContexts([data]); await loadMessageReactions([data]);
        if (!bubble.isConnected) return;
        const replacement = createMessageBubble(data);
        if (bubble.classList.contains("show-actions")) replacement.classList.add("show-actions");
        carryPhotoPreviews(bubble, replacement);
        bubble.replaceWith(replacement);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.conversationMembers }, async ({ new: next, old: previous }) => {
        const conversationId = next?.conversation_id ?? previous?.conversation_id;
        if (conversationId === currentId) {
          await loadGroupMembers(currentId);
          if (groupPanelOpen) renderGroupPanel();
          void renderThread();
        }
        void loadConversations(false);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.directMessagePins }, async ({ new: next, old: previous }) => {
        const conversationId = next?.conversation_id ?? previous?.conversation_id;
        if (conversationId !== currentId) return;
        await loadPinnedMessages(currentId);
        renderPinnedBar();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.directMessageSharedListItems }, ({ new: next, old: previous }) => {
        const conversationId = next?.conversation_id ?? previous?.conversation_id;
        if (conversationId !== currentId) return;
        void refreshSharedList();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.messageSharedAlbums }, ({ new: next, old: previous }) => {
        const conversationId = next?.conversation_id ?? previous?.conversation_id;
        if (conversationId !== currentId) return;
        void refreshSharedAlbums();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.messageSharedAlbumItems }, ({ new: next, old: previous }) => {
        const conversationId = next?.conversation_id ?? previous?.conversation_id;
        if (conversationId !== currentId) return;
        void refreshSharedAlbums();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.messageGroupPlanBoards }, ({ new: next, old: previous }) => {
        const conversationId = next?.conversation_id ?? previous?.conversation_id;
        if (conversationId !== currentId) return;
        void refreshPlanBoard();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.messageGroupPlanBoardItems }, () => {
        void refreshPlanBoard();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.messageGroupPlanBoardNotes }, () => {
        void refreshPlanBoard();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.messageGroupAnnouncements }, ({ new: next, old: previous }) => {
        const conversationId = next?.conversation_id ?? previous?.conversation_id;
        if (conversationId !== currentId) return;
        void refreshAnnouncements();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.messageGroupAnnouncementAcks }, () => {
        void refreshAnnouncements();
      })
      .subscribe((channelStatus) => {
        if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Direct message live updates are unavailable (${channelStatus}); periodic refresh remains enabled.`);
        }
      });
    const readReceiptChannel = supabase
      .channel(CHANNELS.directMessageReadReceipts)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.directConversations }, ({ new: conversation }) => {
        if (conversation.id === currentId) void renderThread();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.directMessageAttachments }, async ({ new: attachment }) => {
        const { data } = await supabase.from(TABLES.directMessages).select("conversation_id").eq("id", attachment.message_id).maybeSingle();
        if (data?.conversation_id === currentId && document.visibilityState === "visible") void renderThread();
      })
      .subscribe((channelStatus) => {
        if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Read receipt live updates are unavailable (${channelStatus}); periodic refresh remains enabled.`);
        }
      });
    const callLogChannel = supabase
      .channel(`${CHANNELS.directCallLogsLive}:${session.user.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.directCalls }, ({ new: call }) => {
        if (call.conversation_id === currentId && CALLS.terminalStatuses.includes(call.status)) {
          void renderThread();
        }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.groupCallParticipants }, ({ new: participant }) => {
        if (participant.user_id === session.user.id && currentId) void renderThread();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.groupCalls }, () => {
        if (currentId) void renderThread();
      })
      .subscribe((channelStatus) => {
        if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Call history live updates are unavailable (${channelStatus}); reopening the chat refreshes it.`);
        }
      });
    // Presence is realtime: a peer closing the app flips to Offline as
    // soon as their leave lands, not at the next poll. The expiry tick
    // covers the leave grace and heartbeat expiry with no event at all.
    const presenceChannel = subscribePresence(
      supabase,
      `${CHANNELS.userPresenceLive}:${session.user.id}`,
      (row) => {
        if (!conversations.some((item) => item.peer_id === row.user_id || (item.member_ids || []).includes(row.user_id))) return;
        presenceCache.set(row.user_id, row);
        repaintPresence();
      },
    );
    window.addEventListener("pagehide", () => {
      clearTypingDraft();
      if (typingChannel) void supabase.removeChannel(typingChannel);
      void supabase.removeChannel(messageChannel);
      void supabase.removeChannel(readReceiptChannel);
      void supabase.removeChannel(callLogChannel);
      void supabase.removeChannel(presenceChannel);
    }, { once: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") {
        publishTypingMode(null);
        return;
      }
      if (body.value.trim() && typingStartedAt) publishTypingMode(getCurrentTypingMode(), true);
      if (currentId) {
        const unreadCount = Number(conversations.find((item) => item.conversation_id === currentId)?.unread_count) || 0;
        void renderThread(unreadCount);
        void markConversationRead(currentId);
      } else {
        void loadConversations(false);
      }
    });
    if (new URLSearchParams(location.search).has("c")) {
      requestAnimationFrame(() => document.querySelector(".people-inbox")?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
    window.setInterval(() => { if (document.visibilityState === "visible") void loadConversations(); }, LIVE.conversationPollMs);
    window.setInterval(() => { if (document.visibilityState === "visible") void refreshPresence(); }, LIVE.presencePollMs);
    window.setInterval(() => { if (document.visibilityState === "visible") repaintPresence(); }, PRESENCE.expiryTickMs);
  }
}
