import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=20261225-clubannouncementsjamhistory408";
import { fetchProfileStatuses, getInitials, identityLabel, isSafeAvatarUrl, profileStatusLabel } from "./profile-utils.js?v=20261225-clubannouncementsjamhistory408";
import { TABLES, TIMEOUTS, MESSAGES, LISTENING, CALLS, PRESENCE, LIVE, RPCS, BUCKETS, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS } from "./config.js";
import { fetchPresence, isPresenceOnline, subscribePresence } from "./presence.js?v=20261225-clubannouncementsjamhistory408";
import { ensureUsername } from "./username-gate.js?v=20261225-clubannouncementsjamhistory408";
import { initMessageCalls } from "./message-calls.js?v=20261225-clubannouncementsjamhistory408";
import { debounce, fetchAllRows } from "./helpers.js?v=20261225-clubannouncementsjamhistory408";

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
  const starredList = document.querySelector("#starredList");
  const newGroupToggle = document.querySelector("#newGroupToggle");
  const groupCreatePanel = document.querySelector("#groupCreatePanel");
  const groupMembersBar = document.querySelector("#groupMembersBar");
  const groupMembersButton = document.querySelector("#groupMembersButton");
  const groupLeaveButton = document.querySelector("#groupLeaveButton");
  const jamInChatButton = document.querySelector("#jamInChatButton");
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
  // Group chats share the direct thread; members of the open group
  // drive sender/@username labels, presence and the members panel.
  let groupMembers = [];
  let groupMembersFor = null;
  let groupPanelOpen = false;
  let jamInChatBusy = false;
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
      const matchesFilter = filter === "archived" ? archived : filter === "unread" ? !archived && Number(conversation?.unread_count) > 0 : !archived;
      row.hidden = !matchesQuery || !matchesFilter;
    });
    let empty = list.querySelector(".conversation-filter-empty");
    if (!empty && conversations.length) { empty = document.createElement("p"); empty.className = "empty-conversations conversation-filter-empty"; list.append(empty); }
    if (empty) { empty.hidden = rows.some((row) => !row.hidden); empty.textContent = filter === "archived" ? "No archived conversations." : filter === "unread" ? "No unread conversations." : "No conversations match your search."; }
  };
  const syncFeatureControls = () => {
    const searchTools = document.querySelector(".conversation-tools");
    if (searchTools) searchTools.hidden = messageFeatures.inboxSearch === false;
    if (archiveButton) archiveButton.hidden = messageFeatures.archive === false;
    syncMuteControls();
    if (groupVoiceButton) groupVoiceButton.hidden = messageFeatures.groupCalls === false;
    if (groupVideoButton) groupVideoButton.hidden = messageFeatures.groupCalls === false;
    if (settingsButton) settingsButton.hidden = messageFeatures.archive === false
      && messageFeatures.mute === false && messageFeatures.groupCalls === false;
    list.querySelectorAll(".conversation-delete").forEach((button) => { button.hidden = messageFeatures.conversationDeletion === false; });
    const attachLabel = document.querySelector(".attachment-button");
    if (attachLabel) attachLabel.hidden = messageFeatures.attachments === false;
    syncThreadSearchBar();
    syncStarredToggle();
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
    if (settingsButton && messageFeatures.jamInChat !== false) {
      settingsButton.hidden = false;
    }
  };
  conversationSearch?.addEventListener("input", applyConversationFilters);
  conversationFilter?.addEventListener("change", applyConversationFilters);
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
    const { data, error } = await supabase.rpc(RPCS.listGroupMembers, { p_conversation_id: conversationId });
    if (error) { console.error("Group members could not be loaded.", error); return groupMembers; }
    if (currentId === conversationId) { groupMembers = data || []; groupMembersFor = conversationId; }
    return data || [];
  };
  const groupStatus = (text) => { status.textContent = text; };
  const renderGroupPanel = () => {
    if (!groupMembersBar) return;
    const conversation = currentConversation();
    groupMembersBar.hidden = !groupPanelOpen || !isGroup(conversation);
    if (groupMembersBar.hidden) { groupMembersBar.replaceChildren(); return; }
    const labels = MESSAGES.groups.labels;
    const title = document.createElement("span");
    title.className = "pinned-bar-label";
    title.textContent = `${labels.members} · ${labels.memberCount.replace("{count}", String(groupMembers.length))}`;
    const rows = groupMembers.map((member) => {
      const item = document.createElement("span");
      item.className = "pinned-item";
      const name = document.createElement("strong");
      name.textContent = member.user_id === session.user.id ? `${labels.you} (@${member.username})` : `@${member.username}`;
      const meta = document.createElement("span");
      const online = isPresenceOnline(presenceCache.get(member.user_id));
      meta.textContent = [member.role === "creator" ? labels.creator : "", online ? labels.online : labels.offline].filter(Boolean).join(" · ");
      item.append(name, meta);
      if (conversation.is_creator && member.user_id !== session.user.id) {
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
    if (conversation.is_creator && messageFeatures.groups !== false) {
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
    }
    groupMembersBar.replaceChildren(title, ...rows, ...controls);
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
      fetchAllRows((from, to) => supabase.from(TABLES.directConversationPreferences).select("conversation_id,is_archived,is_muted,muted_until").eq("user_id", session.user.id).range(from, to)),
      fetchProfileStatuses(supabase, conversations.filter((item) => !isGroup(item)).map((item) => item.peer_id)),
    ]);
    peerStatuses = statuses;
    if (!preferenceResult.error) conversationPreferences = new Map((preferenceResult.data || []).map((item) => [item.conversation_id, item]));
    list.replaceChildren();
    conversations.forEach((conversation) => {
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
      const name = document.createElement("strong"); name.textContent = displayName;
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
    repaintPresence();
    if (currentId && !conversations.some((c) => c.conversation_id === currentId)) currentId = "";
    syncGroupControls();
    const activePreference = conversationPreferences.get(currentId) || {};
    archiveButton.disabled = !currentId; if (settingsButton) settingsButton.disabled = !currentId;
    archiveButton.textContent = activePreference.is_archived ? "Unarchive" : "Archive";
    syncMuteControls();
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
  const renderPinnedBar = () => {
    syncPinButtons();
    if (!pinnedBar) return;
    pinnedBar.hidden = !currentId || !pinnedMessages.length;
    if (pinnedBar.hidden) { pinnedBar.replaceChildren(); return; }
    const label = document.createElement("span");
    label.className = "pinned-bar-label";
    label.textContent = MESSAGES.labels.pinned;
    pinnedBar.replaceChildren(label, ...pinnedMessages.map((pin) => {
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
    const wasAtBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 48;
    const cutoff = new Date(Date.now() - messageRetentionDays * 86400000).toISOString();
    const [messagesResult, conversationResult, callsResult] = await Promise.all([
      supabase.from(TABLES.directMessages).select("id,sender_id,body,created_at,edited_at,deleted_at,reply_to_id,attachment_path,attachment_name,attachment_type,attachment_size").eq("conversation_id", conversationId).gte("created_at", cutoff).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(messagePageSize),
      supabase.from(TABLES.directConversations).select("user_one,user_two,last_read_one_at,last_read_two_at").eq("id", conversationId).maybeSingle(),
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
    const messageRows = messagesResult.data ?? [];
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
    const settingsResult = await supabase.from(TABLES.siteSettings).select("key,value").in("key", [SITE_SETTING_KEYS.privateMessagesEnabled, SITE_SETTING_KEYS.privateMessageRetentionDays, SITE_SETTING_KEYS.privateMessageHistoryPageSize, SITE_SETTING_KEYS.privateMessageAttachmentMaxBytes, SITE_SETTING_KEYS.privateMessageAttachmentMimeTypes, SITE_SETTING_KEYS.privateMessageMaxAttachmentsPerMessage, SITE_SETTING_KEYS.privateMessageEditWindowMinutes, SITE_SETTING_KEYS.privateMessageAttachmentUrlTtlSeconds, SITE_SETTING_KEYS.privateMessageAttachmentsEnabled, SITE_SETTING_KEYS.privateMessageRepliesEnabled, SITE_SETTING_KEYS.privateMessageEditingEnabled, SITE_SETTING_KEYS.privateMessageDeletionEnabled, SITE_SETTING_KEYS.privateMessageArchiveEnabled, SITE_SETTING_KEYS.privateMessageMuteEnabled, SITE_SETTING_KEYS.privateMessageMuteDurationsEnabled, SITE_SETTING_KEYS.privateMessageConversationDeletionEnabled, SITE_SETTING_KEYS.privateMessageInboxSearchEnabled, SITE_SETTING_KEYS.privateMessageCallsEnabled, SITE_SETTING_KEYS.privateMessageGroupCallsEnabled, SITE_SETTING_KEYS.privateMessageCallLogEnabled, SITE_SETTING_KEYS.privateMessageReactionsEnabled, SITE_SETTING_KEYS.privateMessagePinnedEnabled, SITE_SETTING_KEYS.privateMessageThreadSearchEnabled, SITE_SETTING_KEYS.privateMessageStarredEnabled, SITE_SETTING_KEYS.privateMessageForwardEnabled, SITE_SETTING_KEYS.privateMessageGroupsEnabled, SITE_SETTING_KEYS.privateMessageDraftsEnabled, SITE_SETTING_KEYS.jamInChatEnabled]);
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
      starred: messageSettings.private_message_starred_enabled !== "false",
      forward: messageSettings.private_message_forward_enabled !== "false",
      groups: messageSettings.private_message_groups_enabled !== "false",
      drafts: messageSettings.private_message_drafts_enabled !== "false",
      jamInChat: messageSettings.jam_in_chat_enabled !== "false"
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
