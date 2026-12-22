import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=20261222-upgrades363";
import { getInitials, identityLabel, isSafeAvatarUrl } from "./profile-utils.js?v=20261222-upgrades363";
import { TABLES, TIMEOUTS, MESSAGES, CALLS, PRESENCE, RPCS, BUCKETS, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS } from "./config.js";
import { fetchPresence, isPresenceOnline, subscribePresence } from "./presence.js?v=20261222-upgrades363";
import { ensureUsername } from "./username-gate.js?v=20261222-upgrades363";
import { initMessageCalls } from "./message-calls.js?v=20261222-upgrades363";
import { fetchAllRows } from "./helpers.js?v=20261222-upgrades363";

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
  const groupVoiceButton = document.querySelector("#groupVoiceCall");
  const groupVideoButton = document.querySelector("#groupVideoCall");
  const settingsButton = document.querySelector("#threadSettings");
  const settingsMenu = document.querySelector("#threadSettingsMenu");
  const olderButton = document.querySelector("#loadOlderMessages");
  const jumpButton = document.querySelector("#jumpToLatest");
  const attachmentInput = document.querySelector("#messageAttachment");
  const attachmentName = document.querySelector("#attachmentName");
  const voiceButton = document.querySelector("#voiceNoteButton");
  const voiceBar = document.querySelector("#voiceNoteBar");
  const voiceStateLabel = document.querySelector("#voiceNoteState");
  const voiceTimerLabel = document.querySelector("#voiceNoteTimer");
  const voicePreviewSlot = document.querySelector("#voiceNotePreview");
  const voiceStopButton = document.querySelector("#voiceNoteStop");
  const voiceCancelButton = document.querySelector("#voiceNoteCancel");
  const voiceSendButton = document.querySelector("#voiceNoteSend");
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
  const voiceConfig = MESSAGES.voiceNotes || {
    maxSeconds: 120, minSeconds: 1,
    mimeTypes: ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"],
    labels: { record: "Record voice note", stop: "Stop", cancel: "Cancel", send: "Send voice note", recording: "Recording", permission: "Allow microphone access to record a voice note.", unsupported: "Voice notes are not supported in this browser.", tooShort: "Voice note was too short.", play: "Play voice note", pause: "Pause voice note", voiceNote: "Voice note", unavailable: "Voice notes are currently unavailable.", failed: "Voice note could not be sent." },
  };
  const voiceLabels = voiceConfig.labels;
  let voiceNotesEnabled = true;
  let voiceNoteMaxSeconds = voiceConfig.maxSeconds;
  let voiceRecorder = null;
  let voiceStream = null;
  let voiceChunks = [];
  let voiceStartedAt = 0;
  let voiceTimerId = null;
  let voiceDiscard = false;
  let voicePreview = null;
  let voiceConversationId = null;
  let voiceNoteSender = null;
  const sentVoicePreviewUrls = [];
  let messageCalls = null;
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
  const draftStorageKey = (conversationId) => `${STORAGE_KEYS.messageDraftPrefix}:${session?.user?.id || ""}:${conversationId}`;
  const saveConversationDraft = (conversationId = currentId) => {
    if (!conversationId || !session) return;
    const draft = body.value;
    if (selectedAttachments.length) attachmentDrafts.set(conversationId, [...selectedAttachments]);
    else attachmentDrafts.delete(conversationId);
    try {
      if (draft) localStorage.setItem(draftStorageKey(conversationId), draft);
      else localStorage.removeItem(draftStorageKey(conversationId));
    } catch (error) { console.warn("Message draft could not be saved.", error); }
  };
  const restoreConversationDraft = (conversationId) => {
    if (!conversationId || !session) return;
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
    if (voiceButton) {
      voiceButton.hidden = !voiceNotesEnabled;
      voiceButton.disabled = !hasConversation || !canSendMessages || sendInProgress || !voiceNotesEnabled || Boolean(voiceRecorder) || Boolean(voicePreview);
    }
    [voiceStopButton, voiceCancelButton, voiceSendButton].forEach((button) => { if (button) button.disabled = sendInProgress; });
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
      .flatMap(([, states]) => states)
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
    const senderName = identityLabel(conversation, "Someone");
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
      const matchesQuery = !query || `${conversation?.display_name || ""} ${conversation?.username || ""} ${conversation?.last_message || ""}`.toLocaleLowerCase().includes(query);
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
    if (muteButton) muteButton.hidden = messageFeatures.mute === false;
    if (groupVoiceButton) groupVoiceButton.hidden = messageFeatures.groupCalls === false;
    if (groupVideoButton) groupVideoButton.hidden = messageFeatures.groupCalls === false;
    if (settingsButton) settingsButton.hidden = messageFeatures.archive === false
      && messageFeatures.mute === false && messageFeatures.groupCalls === false;
    list.querySelectorAll(".conversation-delete").forEach((button) => { button.hidden = messageFeatures.conversationDeletion === false; });
    const attachLabel = document.querySelector(".attachment-button");
    if (attachLabel) attachLabel.hidden = messageFeatures.attachments === false;
    if (voiceButton) voiceButton.hidden = !voiceNotesEnabled;
  };
  conversationSearch?.addEventListener("input", applyConversationFilters);
  conversationFilter?.addEventListener("change", applyConversationFilters);
  const updateConversationPreference = async (key, value) => {
    if (!currentId || !session) return;
    const preference = { ...(conversationPreferences.get(currentId) || {}), [key]: value };
    const { error } = await supabase.from(TABLES.directConversationPreferences).upsert({
      conversation_id: currentId, user_id: session.user.id, ...preference,
    }, { onConflict: "conversation_id,user_id" });
    if (error) { status.textContent = `Could not update this conversation: ${error.message}`; return; }
    conversationPreferences.set(currentId, preference);
    archiveButton.textContent = preference.is_archived ? "Unarchive" : "Archive";
    muteButton.textContent = preference.is_muted ? "Unmute" : "Mute";
    if (key === "is_archived" && value && conversationFilter?.value !== "archived") {
      cancelVoiceNote();
      saveConversationDraft();
      currentId = ""; body.value = ""; selectedAttachments = []; renderAttachmentChips();
      setTypingConversation(""); history.replaceState(null, "", "/people"); syncMobileView(); void renderThread();
    }
    applyConversationFilters();
    void refreshPresence();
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
  muteButton?.addEventListener("click", () => { closeSettingsMenu(); void updateConversationPreference("is_muted", !conversationPreferences.get(currentId)?.is_muted); });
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
  const renderAttachmentChips = () => {
    attachmentPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    attachmentPreviewUrls = [];
    attachmentName.replaceChildren();
    selectedAttachments.forEach((file, index) => {
      const chip = document.createElement("span"); chip.className = "attachment-chip";
      if (file.type.startsWith("image/")) {
        chip.classList.add("has-image-preview");
        const preview = document.createElement("img");
        const previewUrl = URL.createObjectURL(file);
        attachmentPreviewUrls.push(previewUrl);
        preview.src = previewUrl;
        preview.alt = `Photo preview: ${file.name}`;
        preview.title = file.name;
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
    if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, MESSAGES.photoMaxDimension / Math.max(bitmap.width, bitmap.height));
      if (scale === 1 && file.size <= MESSAGES.photoCompressAboveBytes) { bitmap.close(); return file; }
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
    if (accepted.some((file) => file.type.startsWith("image/"))) status.textContent = "Preparing photo…";
    selectedAttachments.push(...await Promise.all(accepted.map(compressPhoto)));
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
    cancelVoiceNote();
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
  const refreshPresence = async () => {
    const presence = await fetchPresence(supabase, conversations.map((item) => item.peer_id));
    if (!presence) return;
    presence.forEach((row, peerId) => presenceCache.set(peerId, row));
    list.querySelectorAll(".presence-status").forEach((element) => {
      applyPresence(element, presenceCache.get(element.dataset.peerId));
    });
  };
  const repaintPresence = () => {
    list.querySelectorAll(".presence-status").forEach((element) => {
      applyPresence(element, presenceCache.get(element.dataset.peerId));
    });
  };
  const loadConversations = async (refreshThread = true) => {
    const { data, error } = await fetchAllRows((from, to) => supabase.rpc(RPCS.listDirectConversations).range(from, to));
    if (error) { status.textContent = `Messages are unavailable: ${error.message}`; return; }
    conversations = data ?? [];
    const preferenceResult = await fetchAllRows((from, to) => supabase.from(TABLES.directConversationPreferences).select("conversation_id,is_archived,is_muted").eq("user_id", session.user.id).range(from, to));
    if (!preferenceResult.error) conversationPreferences = new Map((preferenceResult.data || []).map((item) => [item.conversation_id, item]));
    list.replaceChildren();
    conversations.forEach((conversation) => {
      const row = document.createElement("div"); row.className = "conversation-item";
      row.dataset.conversationId = conversation.conversation_id;
      row.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      const displayName = identityLabel(conversation);
      const avatar = document.createElement("span");
      avatar.className = "conversation-avatar";
      avatar.setAttribute("aria-hidden", "true");
      const initials = getInitials(conversation.display_name, conversation.username);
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
      remove.setAttribute("aria-label", `Delete conversation with ${identityLabel(conversation)}`);
      remove.title = "Delete conversation";
      remove.textContent = "×";
      remove.addEventListener("click", async () => {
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
          cancelVoiceNote();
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
      const preview = document.createElement("small"); preview.textContent = conversation.last_message || "Start a conversation";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "conversation-open";
      open.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      open.append(nameLine, preview);
      open.addEventListener("click", () => {
        cancelVoiceNote();
        saveConversationDraft();
        const unreadCountAtOpen = Number(conversation.unread_count) || 0;
        currentId = conversation.conversation_id;
        restoreConversationDraft(currentId);
        const preference = conversationPreferences.get(currentId) || {};
        archiveButton.disabled = false; muteButton.disabled = false; if (settingsButton) settingsButton.disabled = false;
        archiveButton.textContent = preference.is_archived ? "Unarchive" : "Archive";
        muteButton.textContent = preference.is_muted ? "Unmute" : "Mute";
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
    if (currentId && !conversations.some((c) => c.conversation_id === currentId)) currentId = "";
    const activePreference = conversationPreferences.get(currentId) || {};
    archiveButton.disabled = !currentId; muteButton.disabled = !currentId; if (settingsButton) settingsButton.disabled = !currentId;
    archiveButton.textContent = activePreference.is_archived ? "Unarchive" : "Archive";
    muteButton.textContent = activePreference.is_muted ? "Unmute" : "Mute";
    setTypingConversation(currentId);
    messageCalls?.setConversation(conversations.find((item) => item.conversation_id === currentId) || null);
    syncMobileView();
    if (!currentId) { body.value = ""; selectedAttachments = []; renderAttachmentChips(); }
    if (refreshThread) void renderThread();
    void refreshPresence();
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
  // Voice notes: record in the composer, preview, then send through the
  // same storage bucket + attachment rows as photos (duration_seconds on
  // the attachment row; body stays the plain "Voice note" label so the
  // conversation list and reply quotes read sensibly).
  const formatVoiceDuration = (seconds) => {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const minutes = Math.floor(total / 60);
    return `${minutes}:${String(total % 60).padStart(2, "0")}`;
  };
  const voicePlayIcon = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
  const voicePauseIcon = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const createVoicePlayer = (durationSeconds) => {
    const wrap = document.createElement("div");
    wrap.className = "message-voice-note";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "voice-play";
    toggle.innerHTML = voicePlayIcon;
    toggle.title = voiceLabels.play;
    toggle.setAttribute("aria-label", voiceLabels.play);
    toggle.disabled = true;
    const progress = document.createElement("input");
    progress.type = "range";
    progress.className = "voice-progress";
    progress.min = "0"; progress.max = "1000"; progress.value = "0"; progress.step = "1";
    progress.setAttribute("aria-label", `${voiceLabels.voiceNote} progress`);
    progress.disabled = true;
    const time = document.createElement("span");
    time.className = "voice-time";
    const audio = document.createElement("audio");
    audio.className = "voice-audio";
    audio.preload = "metadata";
    // MediaRecorder WebM often reports an infinite duration; the stored
    // duration_seconds is the honest total and drives progress/seek.
    let totalSeconds = Number(durationSeconds) > 0 ? Number(durationSeconds) : 0;
    let scrubbing = false;
    const paintTime = () => {
      const current = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      time.textContent = totalSeconds
        ? `${formatVoiceDuration(current)} / ${formatVoiceDuration(totalSeconds)}`
        : formatVoiceDuration(current);
      if (!scrubbing && totalSeconds) progress.value = String(Math.round(Math.min(current, totalSeconds) / totalSeconds * 1000));
    };
    const paintToggle = () => {
      const playing = !audio.paused && !audio.ended;
      toggle.innerHTML = playing ? voicePauseIcon : voicePlayIcon;
      toggle.title = playing ? voiceLabels.pause : voiceLabels.play;
      toggle.setAttribute("aria-label", playing ? voiceLabels.pause : voiceLabels.play);
    };
    toggle.addEventListener("click", () => {
      if (audio.paused || audio.ended) {
        document.querySelectorAll("audio.voice-audio").forEach((other) => { if (other !== audio) other.pause(); });
        void audio.play().catch(() => { status.textContent = voiceLabels.failed; });
      } else {
        audio.pause();
      }
    });
    progress.addEventListener("input", () => {
      scrubbing = true;
      if (totalSeconds) time.textContent = `${formatVoiceDuration(Number(progress.value) / 1000 * totalSeconds)} / ${formatVoiceDuration(totalSeconds)}`;
    });
    progress.addEventListener("change", () => {
      scrubbing = false;
      if (totalSeconds && audio.src) {
        try { audio.currentTime = Number(progress.value) / 1000 * totalSeconds; } catch { /* Seek before metadata; playback still works. */ }
      }
      paintTime();
    });
    audio.addEventListener("loadedmetadata", () => {
      if (!totalSeconds && Number.isFinite(audio.duration) && audio.duration > 0) totalSeconds = audio.duration;
      paintTime();
    });
    audio.addEventListener("timeupdate", paintTime);
    audio.addEventListener("play", paintToggle);
    audio.addEventListener("pause", paintToggle);
    audio.addEventListener("ended", () => { paintToggle(); progress.value = "0"; paintTime(); });
    audio.addEventListener("error", () => { if (audio.src) { toggle.disabled = true; progress.disabled = true; } });
    paintTime();
    wrap.append(toggle, progress, time, audio);
    return {
      element: wrap,
      setSource: (url) => {
        if (!url) { toggle.disabled = true; progress.disabled = true; return; }
        if (audio.src !== url) audio.src = url;
        toggle.disabled = false;
        progress.disabled = false;
      },
    };
  };
  const syncVoiceBar = () => {
    if (!voiceBar) return;
    const recording = Boolean(voiceRecorder);
    voiceBar.hidden = !recording && !voicePreview;
    if (voiceBar.hidden) { voicePreviewSlot?.replaceChildren(); return; }
    voiceBar.classList.toggle("is-recording", recording);
    voiceStateLabel.textContent = recording ? voiceLabels.recording : voiceLabels.voiceNote;
    if (voiceStopButton) voiceStopButton.hidden = !recording;
    if (voiceSendButton) voiceSendButton.hidden = recording;
    if (!recording && voicePreview) {
      voiceTimerLabel.textContent = formatVoiceDuration(voicePreview.durationSeconds);
      if (voicePreviewSlot && voicePreviewSlot.firstChild !== voicePreview.player.element) {
        voicePreviewSlot.replaceChildren(voicePreview.player.element);
      }
    }
    if (voicePreviewSlot) voicePreviewSlot.hidden = recording;
    updateComposerState();
  };
  const stopVoiceTracks = () => {
    voiceStream?.getTracks().forEach((track) => track.stop());
    voiceStream = null;
  };
  const clearVoiceTimer = () => {
    if (voiceTimerId !== null) window.clearInterval(voiceTimerId);
    voiceTimerId = null;
  };
  const cancelVoiceNote = () => {
    if (voiceRecorder) {
      voiceDiscard = true;
      try { voiceRecorder.stop(); } catch { stopVoiceTracks(); voiceRecorder = null; clearVoiceTimer(); }
    }
    if (voicePreview) { URL.revokeObjectURL(voicePreview.url); voicePreview = null; }
    voiceConversationId = null;
    syncVoiceBar();
    updateComposerState();
  };
  const finishVoiceRecording = () => {
    clearVoiceTimer();
    stopVoiceTracks();
    const recorder = voiceRecorder;
    voiceRecorder = null;
    const durationSeconds = Math.min(voiceNoteMaxSeconds, (performance.now() - voiceStartedAt) / 1000);
    if (voiceDiscard) { voiceDiscard = false; voiceChunks = []; syncVoiceBar(); updateComposerState(); return; }
    const mimeType = (recorder?.mimeType || voiceChunks[0]?.type || "audio/webm").split(";")[0];
    const blob = new Blob(voiceChunks, { type: mimeType });
    voiceChunks = [];
    if (durationSeconds < voiceConfig.minSeconds || !blob.size) {
      status.textContent = voiceLabels.tooShort;
      voiceConversationId = null;
      syncVoiceBar();
      updateComposerState();
      return;
    }
    const url = URL.createObjectURL(blob);
    const player = createVoicePlayer(durationSeconds);
    player.setSource(url);
    voicePreview = { blob, url, mimeType, durationSeconds, player };
    status.textContent = "";
    syncVoiceBar();
    updateComposerState();
    voiceSendButton?.focus();
  };
  const stopVoiceRecording = () => {
    if (!voiceRecorder || voiceRecorder.state === "inactive") return;
    try { voiceRecorder.stop(); } catch { finishVoiceRecording(); }
  };
  const startVoiceRecording = async () => {
    if (!voiceNotesEnabled) { status.textContent = voiceLabels.unavailable; return; }
    if (!currentId || !canSendMessages || sendInProgress || voiceRecorder || voicePreview) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder !== "function") {
      status.textContent = voiceLabels.unsupported;
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      status.textContent = error?.name === "NotAllowedError" || error?.name === "SecurityError"
        ? voiceLabels.permission
        : voiceLabels.unsupported;
      return;
    }
    // The conversation may have changed while the permission prompt was up.
    if (!currentId || voiceRecorder || voicePreview) { stream.getTracks().forEach((track) => track.stop()); return; }
    const mimeType = voiceConfig.mimeTypes.find((type) => window.MediaRecorder.isTypeSupported?.(type));
    let recorder;
    try {
      recorder = mimeType ? new window.MediaRecorder(stream, { mimeType }) : new window.MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      status.textContent = voiceLabels.unsupported;
      return;
    }
    voiceStream = stream;
    voiceRecorder = recorder;
    voiceChunks = [];
    voiceDiscard = false;
    voiceConversationId = currentId;
    voiceStartedAt = performance.now();
    recorder.addEventListener("dataavailable", (event) => { if (event.data?.size) voiceChunks.push(event.data); });
    recorder.addEventListener("stop", finishVoiceRecording, { once: true });
    recorder.addEventListener("error", () => { voiceDiscard = true; status.textContent = voiceLabels.failed; stopVoiceRecording(); });
    status.textContent = "";
    voiceTimerLabel.textContent = formatVoiceDuration(0);
    syncVoiceBar();
    updateComposerState();
    voiceStopButton?.focus();
    try {
      recorder.start();
    } catch {
      voiceDiscard = true;
      finishVoiceRecording();
      status.textContent = voiceLabels.unsupported;
      return;
    }
    clearVoiceTimer();
    voiceTimerId = window.setInterval(() => {
      const elapsed = (performance.now() - voiceStartedAt) / 1000;
      voiceTimerLabel.textContent = formatVoiceDuration(Math.min(elapsed, voiceNoteMaxSeconds));
      if (elapsed >= voiceNoteMaxSeconds) stopVoiceRecording();
    }, 250);
  };
  if (voiceButton) {
    voiceButton.title = voiceLabels.record;
    voiceButton.setAttribute("aria-label", voiceLabels.record);
    voiceButton.addEventListener("click", () => void startVoiceRecording());
  }
  if (voiceStopButton) { voiceStopButton.textContent = voiceLabels.stop; voiceStopButton.addEventListener("click", stopVoiceRecording); }
  if (voiceCancelButton) { voiceCancelButton.textContent = voiceLabels.cancel; voiceCancelButton.addEventListener("click", () => { cancelVoiceNote(); voiceButton?.focus(); }); }
  if (voiceSendButton) {
    voiceSendButton.textContent = voiceLabels.send;
    voiceSendButton.addEventListener("click", () => {
      if (voiceNoteSender) void voiceNoteSender();
      else status.textContent = voiceLabels.unavailable;
    });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (voiceRecorder || voicePreview) && !sendInProgress) cancelVoiceNote();
  });
  window.addEventListener("pagehide", () => {
    if (voiceRecorder) { voiceDiscard = true; try { voiceRecorder.stop(); } catch { /* Page is going away. */ } }
    stopVoiceTracks();
    if (voicePreview) URL.revokeObjectURL(voicePreview.url);
    sentVoicePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  });
  const createMessageBubble = (message, pending = false, peerLastReadAt = Number.NaN) => {
    const article = document.createElement("article");
    article.className = `message-bubble${message.sender_id === session.user.id ? " is-mine" : ""}`;
    if (message.id !== undefined) article.dataset.messageId = String(message.id);
    const attachmentState = (message.attachments || []).map((file) => file.attachment_path).join(",") || message.attachment_path || "";
    article.dataset.sourceState = `${message.body}|${message.edited_at || ""}|${message.deleted_at || ""}|${attachmentState}`;
    if (pending) article.dataset.pending = "true";
    const text = document.createElement("p");
    text.textContent = message.deleted_at ? "This message was deleted." : message.body;
    if (message.edited_at && !message.deleted_at) {
      const edited = document.createElement("small"); edited.className = "message-edited"; edited.textContent = "Edited"; text.append(" ", edited);
    }
    if (message.reply_to_id) {
      const quote = document.createElement("blockquote"); quote.className = "message-reply";
      const reply = message.replyContext;
      quote.textContent = reply
        ? `${reply.sender_id === session.user.id ? "You" : identityLabel(conversations.find((item) => item.conversation_id === currentId))}: ${reply.deleted_at ? "Message deleted" : reply.body}`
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
    const hasVoiceOnly = messageAttachments.length > 0
      && messageAttachments.every((file) => file.attachment_type?.startsWith("audio/"))
      && message.body === voiceLabels.voiceNote;
    if (hasVoiceOnly && !message.deleted_at) {
      text.hidden = true;
      article.classList.add("has-voice-only");
    }
    if (!message.deleted_at) messageAttachments.forEach((file) => {
      if (file.attachment_type?.startsWith("audio/")) {
        const player = createVoicePlayer(file.duration_seconds);
        if (file.previewUrl) player.setSource(file.previewUrl);
        else {
          const cachedAudio = signedAttachmentUrls.get(file.attachment_path);
          if (cachedAudio?.expiresAt > Date.now() + MESSAGES.signedUrlRefreshMarginMs) player.setSource(cachedAudio.url);
          else void supabase.storage.from(BUCKETS.directMessageAttachments).createSignedUrl(file.attachment_path, attachmentUrlTtlSeconds).then(({ data }) => { if (data?.signedUrl) signedAttachmentUrls.set(file.attachment_path, { url: data.signedUrl, expiresAt: Date.now() + attachmentUrlTtlSeconds * 1000 }); player.setSource(data?.signedUrl); });
        }
        article.append(player.element);
        return;
      }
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
    if (message.id !== undefined && !message.deleted_at && !pending) {
      const actions = document.createElement("div"); actions.className = "message-actions"; actions.setAttribute("role","toolbar"); actions.setAttribute("aria-label","Message actions");
      const icon = (paths) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
      const icons = {
        reply: icon('<path d="m9 17-5-5 5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>'),
        trash: icon('<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/>'),
        pencil: icon('<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>'),
      };
      const actionButton = (label, svg, callback, cls="") => { const b=document.createElement("button"); b.type="button"; b.className=cls; b.innerHTML=svg; b.title=label; b.setAttribute("aria-label",label); b.addEventListener("click",(e)=>{e.stopPropagation();callback(b);}); actions.append(b); return b; };
      if (messageFeatures.replies !== false) actionButton("Reply", icons.reply, () => {
        replyToId = message.id;
        let preview = form.parentElement.querySelector(".reply-draft");
        if (!preview) { preview = document.createElement("div"); preview.className = "reply-draft"; preview.setAttribute("role", "status"); form.before(preview); }
        const voiceAttachment = (message.attachments || []).find((file) => file.attachment_type?.startsWith("audio/"));
        const replyLabel = voiceAttachment
          ? `${voiceLabels.voiceNote}${voiceAttachment.duration_seconds ? ` · ${formatVoiceDuration(voiceAttachment.duration_seconds)}` : ""}`
          : message.body.slice(0, MESSAGES.replyPreviewChars);
        preview.replaceChildren(document.createTextNode(`Replying to: ${replyLabel}`));
        const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel"; cancel.addEventListener("click", () => { replyToId = null; preview.remove(); }); preview.append(" ", cancel); body.focus();
      });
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
      if (message.sender_id === session.user.id && messageFeatures.editing !== false && !hasImagesOnly && !hasVoiceOnly && editAgeMs <= messageEditWindowMinutes * 60000) actionButton("Edit message", icons.pencil, () => {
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
      let hideActionsTimer = null;
      // One pill at a time: sweeping the mouse/tapping down the chat
      // used to leave Reply/Delete/Edit hanging on every message.
      const keepActions = () => {
        clearTimeout(hideActionsTimer);
        thread.querySelectorAll(".message-bubble.show-actions").forEach((other) => {
          if (other !== article) other.classList.remove("show-actions");
        });
        article.classList.add("show-actions");
      };
      const scheduleHideActions = (force = false) => { clearTimeout(hideActionsTimer); hideActionsTimer = setTimeout(() => { if (article.matches(":focus-within") || (!force && article.matches(":hover"))) { scheduleHideActions(force); return; } article.classList.remove("show-actions"); }, force ? TIMEOUTS.messageActionsTouchHideMs : TIMEOUTS.messageActionsHideMs); };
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
      article.addEventListener("click", (e) => { if (longPressed) { longPressed = false; return; } if (window.matchMedia("(hover: none)").matches && !e.target.closest("button,a")) { if (article.classList.contains("show-actions")) article.classList.remove("show-actions"); else { keepActions(); scheduleHideActions(true); } } });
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
    let { data, error } = await supabase.from(TABLES.directMessageAttachments)
      .select("message_id,attachment_path,attachment_name,attachment_type,attachment_size,duration_seconds")
      .in("message_id", messages.map((message) => message.id));
    if (error && /duration_seconds/.test(error.message || "")) {
      // Pre-migration database: photos must keep loading without the column.
      ({ data, error } = await supabase.from(TABLES.directMessageAttachments)
        .select("message_id,attachment_path,attachment_name,attachment_type,attachment_size")
        .in("message_id", messages.map((message) => message.id)));
    }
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
        duration_seconds: message.duration_seconds ?? null,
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
    await Promise.all([loadMessageAttachments(older), loadReplyContexts(older)]);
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
      ? `${conversation.display_name ? `${conversation.display_name}${conversation.username ? ` · @${conversation.username}` : ""}` : identityLabel(conversation)}`
      : "Choose a conversation";
    updateComposerState();
    if (!conversation) {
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
    if (currentId !== conversationId) return;
    const messageRows = messagesResult.data ?? [];
    await Promise.all([loadMessageAttachments(messageRows), loadReplyContexts(messageRows)]);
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
    const peerLastReadAt = conversationState
      ? Date.parse(conversationState.user_one === session.user.id
        ? conversationState.last_read_two_at
        : conversationState.last_read_one_at)
      : Number.NaN;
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
      thread.scrollTop = thread.scrollHeight;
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
        const attachmentState = (message.attachments || []).map((file) => file.attachment_path).join(",") || message.attachment_path || "";
        const sourceState = `${message.body}|${message.edited_at || ""}|${message.deleted_at || ""}|${attachmentState}`;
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
    if ((addedMessage || addedCallLog) && wasAtBottom) thread.scrollTop = thread.scrollHeight;
    else if ((addedMessage || addedCallLog) && jumpButton) jumpButton.hidden = false;
  };
  if (!session) {
    status.textContent = "Loading…"; // nav guard handles signed-out -> /signin
  } else {
    const settingsResult = await supabase.from(TABLES.siteSettings).select("key,value").in("key", [SITE_SETTING_KEYS.privateMessagesEnabled, SITE_SETTING_KEYS.privateMessageRetentionDays, SITE_SETTING_KEYS.privateMessageHistoryPageSize, SITE_SETTING_KEYS.privateMessageAttachmentMaxBytes, SITE_SETTING_KEYS.privateMessageAttachmentMimeTypes, SITE_SETTING_KEYS.privateMessageMaxAttachmentsPerMessage, SITE_SETTING_KEYS.privateMessageEditWindowMinutes, SITE_SETTING_KEYS.privateMessageAttachmentUrlTtlSeconds, SITE_SETTING_KEYS.privateMessageAttachmentsEnabled, SITE_SETTING_KEYS.privateMessageRepliesEnabled, SITE_SETTING_KEYS.privateMessageEditingEnabled, SITE_SETTING_KEYS.privateMessageDeletionEnabled, SITE_SETTING_KEYS.privateMessageArchiveEnabled, SITE_SETTING_KEYS.privateMessageMuteEnabled, SITE_SETTING_KEYS.privateMessageConversationDeletionEnabled, SITE_SETTING_KEYS.privateMessageInboxSearchEnabled, SITE_SETTING_KEYS.privateMessageCallsEnabled, SITE_SETTING_KEYS.privateMessageGroupCallsEnabled, SITE_SETTING_KEYS.privateMessageCallLogEnabled, SITE_SETTING_KEYS.privateMessageVoiceNotesEnabled, SITE_SETTING_KEYS.privateMessageVoiceNoteMaxSeconds]);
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
      conversationDeletion: messageSettings.private_message_conversation_deletion_enabled !== "false",
      inboxSearch: messageSettings.private_message_inbox_search_enabled !== "false",
      calls: messageSettings.private_message_calls_enabled !== "false" && messageSettings.private_messages_enabled !== "false",
      groupCalls: messageSettings.private_message_calls_enabled !== "false"
        && messageSettings.private_messages_enabled !== "false"
        && messageSettings.private_message_group_calls_enabled !== "false",
      callLog: messageSettings.private_message_call_log_enabled !== "false",
    };
    // Voice notes: enabled / config max until Admin settings exist.
    voiceNotesEnabled = messageSettings[SITE_SETTING_KEYS.privateMessageVoiceNotesEnabled] !== "false"
      && messageSettings.private_messages_enabled !== "false";
    voiceNoteMaxSeconds = Math.max(voiceConfig.minSeconds,
      Number(messageSettings[SITE_SETTING_KEYS.privateMessageVoiceNoteMaxSeconds]) || voiceConfig.maxSeconds);
    messageFeatures.voiceNotes = voiceNotesEnabled;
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
    voiceNoteSender = async () => {
      if (!voicePreview || sendInProgress) return;
      if (!voiceNotesEnabled) { status.textContent = voiceLabels.unavailable; return; }
      const conversationId = voiceConversationId || currentId;
      if (!conversationId || conversationId !== currentId) { cancelVoiceNote(); return; }
      if (!canSendMessages) { profilePrompt.hidden = false; return; }
      const preview = voicePreview;
      if (maxAttachmentBytes && preview.blob.size > maxAttachmentBytes) {
        status.textContent = "Voice note is too large to send.";
        return;
      }
      const extension = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg" }[preview.mimeType] || "webm";
      const file = new File([preview.blob], `voice-note.${extension}`, { type: preview.mimeType, lastModified: Date.now() });
      const durationSeconds = Math.round(preview.durationSeconds * 10) / 10;
      const replyId = replyToId;
      sendInProgress = true;
      updateComposerState();
      const pendingBubble = createMessageBubble({
        sender_id: session.user.id,
        body: voiceLabels.voiceNote,
        created_at: new Date().toISOString(),
        attachments: [{
          attachment_name: file.name,
          attachment_type: file.type,
          duration_seconds: durationSeconds,
          previewUrl: preview.url,
        }],
      }, true);
      appendMessageWithDate(thread, { created_at: pendingBubble.querySelector("time").dateTime }, pendingBubble);
      thread.scrollTop = thread.scrollHeight;
      const attachmentPath = `${conversationId}/${session.user.id}/${crypto.randomUUID()}`;
      let sentMessage = null;
      const failVoiceSend = async (message) => {
        pendingBubble.remove();
        await supabase.storage.from(BUCKETS.directMessageAttachments).remove([attachmentPath]);
        if (sentMessage) {
          await supabase.from(TABLES.directMessages)
            .update({ body: "Message deleted", deleted_at: new Date().toISOString() })
            .eq("id", sentMessage.id);
        }
        sendInProgress = false;
        syncVoiceBar();
        updateComposerState();
        status.textContent = message;
        void renderThread();
      };
      try {
        status.textContent = `Uploading ${voiceLabels.voiceNote.toLocaleLowerCase()}…`;
        const { error: uploadError } = await uploadAttachmentWithProgress(attachmentPath, file, (loaded, total) => {
          const percent = total ? Math.round(loaded / total * 100) : 100;
          status.textContent = `Uploading ${voiceLabels.voiceNote.toLocaleLowerCase()}… ${percent}%`;
        }, 1);
        if (uploadError) { await failVoiceSend(`${voiceLabels.failed} ${uploadError.message}`); return; }
        status.textContent = "Sending message…";
        const insertResult = await supabase
          .from(TABLES.directMessages)
          .insert({
            conversation_id: conversationId,
            sender_id: session.user.id,
            body: voiceLabels.voiceNote,
            reply_to_id: replyId,
          })
          .select("id,created_at")
          .single();
        if (insertResult.error) { await failVoiceSend(`${voiceLabels.failed} ${insertResult.error.message}`); return; }
        sentMessage = insertResult.data;
        // The attachment row (not the legacy message columns) carries
        // duration_seconds; delete/reply/signed-URL flows already read it.
        const attachmentRow = {
          message_id: sentMessage.id,
          uploaded_by: session.user.id,
          attachment_path: attachmentPath,
          attachment_name: file.name,
          attachment_type: file.type,
          attachment_size: file.size,
          duration_seconds: durationSeconds,
        };
        let { error: attachmentError } = await supabase.from(TABLES.directMessageAttachments).insert(attachmentRow);
        if (attachmentError && /duration_seconds/.test(attachmentError.message || "")) {
          const { duration_seconds: _duration, ...rowWithoutDuration } = attachmentRow;
          ({ error: attachmentError } = await supabase.from(TABLES.directMessageAttachments).insert(rowWithoutDuration));
        }
        if (attachmentError) { await failVoiceSend(`${voiceLabels.failed} ${attachmentError.message}`); return; }
      } catch (error) {
        await failVoiceSend(`${voiceLabels.failed} ${error?.message || "Please try again."}`);
        return;
      }
      sendInProgress = false;
      sentVoicePreviewUrls.push(preview.url);
      voicePreview = null;
      voiceConversationId = null;
      syncVoiceBar();
      pendingBubble.removeAttribute("data-pending");
      pendingBubble.dataset.messageId = String(sentMessage.id);
      pendingBubble.dataset.sourceState = `pending|${voiceLabels.voiceNote}`;
      const sentTime = pendingBubble.querySelector("time");
      sentTime.dateTime = sentMessage.created_at;
      sentTime.textContent = new Date(sentMessage.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
      setMessageReceipt(pendingBubble, false);
      replyToId = null;
      form.parentElement.querySelector(".reply-draft")?.remove();
      updateComposerState();
      status.textContent = "Message sent.";
      void sendPushEvent(supabase, { action: "message", messageId: sentMessage.id });
      void renderThread();
      void loadConversations(false);
    };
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
          previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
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
    await loadConversations();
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
              await loadMessageAttachments([data]); await loadReplyContexts([data]);
              const replacement = createMessageBubble(data);
              if (bubble.classList.contains("show-actions")) replacement.classList.add("show-actions");
              bubble.replaceWith(replacement);
            }
          }
          void renderThread();
        }
        else void loadConversations(false);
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
        if (!conversations.some((item) => item.peer_id === row.user_id)) return;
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
    window.setInterval(() => { if (document.visibilityState === "visible") void loadConversations(); }, MESSAGES.conversationPollMs);
    window.setInterval(() => { if (document.visibilityState === "visible") void refreshPresence(); }, PRESENCE.refreshMs);
    window.setInterval(() => { if (document.visibilityState === "visible") repaintPresence(); }, PRESENCE.expiryTickMs);
  }
}
