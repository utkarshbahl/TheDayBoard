import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=20261221-generic318";
import { getInitials, isSafeAvatarUrl } from "./profile-utils.js?v=20261221-username-labels";
import { TABLES } from "./config.js";
import { ensureUsername } from "./username-gate.js?v=20261221-username-labels";

const list = document.querySelector("#conversationList");
if (list) {
  const thread = document.querySelector("#messageList");
  thread?.addEventListener("click", (e) => { if (!e.target.closest(".message-bubble")) thread.querySelectorAll(".message-bubble.show-actions").forEach((el) => el.classList.remove("show-actions")); });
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
  const olderButton = document.querySelector("#loadOlderMessages");
  const jumpButton = document.querySelector("#jumpToLatest");
  const attachmentInput = document.querySelector("#messageAttachment");
  const attachmentName = document.querySelector("#attachmentName");
  let renderedConversationId = null;
  let sendInProgress = false;
  const recentlySentIds = new Map(); // id -> sent-at ms; a refresh that raced the insert must never delete the just-sent bubble
  let canSendMessages = false;
  const resizeComposer = () => {
    body.style.height = "auto";
    const maxHeight = 160;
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
  let messagePageSize = 50;
  let oldestLoadedAt = null;
  let oldestLoadedId = null;
  let hasOlderMessages = false;
  let loadingOlder = false;
  let messageRetentionDays = 7;
  let messageEditWindowMinutes = 15;
  let attachmentUrlTtlSeconds = 3600;
  let maxAttachmentCount = 5;
  let messageFeatures = {};
  const attachmentDrafts = new Map();
  const signedAttachmentUrls = new Map();
  const preloadedImages = new Set();
  const preloadImage = (url) => { if (!url || preloadedImages.has(url)) return; preloadedImages.add(url); const img = new Image(); img.decoding = "async"; img.src = url; };
  const pendingCompressions = new Set();
  const compressImageFile = async (file) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 350 * 1024) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: Date.now() });
    } catch { return file; }
  };
  const primeAttachmentUrls = async (messages) => {
    const files = messages.flatMap((m) => m.attachments || []);
    const now = Date.now();
    const missing = [...new Set(files.map((f) => f.attachment_path).filter((path) => path && !(signedAttachmentUrls.get(path)?.expiresAt > now + 60000)))];
    if (missing.length) {
      const { data } = await supabase.storage.from("direct-message-attachments").createSignedUrls(missing, attachmentUrlTtlSeconds);
      (data || []).forEach((item, i) => { if (item?.signedUrl) signedAttachmentUrls.set(item.path || missing[i], { url: item.signedUrl, expiresAt: now + attachmentUrlTtlSeconds * 1000 }); });
    }
    files.forEach((f) => { if (f.attachment_type?.startsWith("image/")) preloadImage(signedAttachmentUrls.get(f.attachment_path)?.url); });
  };
  const draftStorageKey = (conversationId) => `dayboard-message-draft-v1:${session?.user?.id || ""}:${conversationId}`;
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
    const hasDraft = Boolean(body.value.trim() || selectedAttachments.length);
    submit.disabled = !hasConversation || !canSendMessages || sendInProgress || !hasDraft;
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
    const senderName = conversation?.display_name || (conversation?.username ? `@${conversation.username}` : "Someone");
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
    rewriteCount >= 3 || Date.now() - typingStartedAt >= 7000 ? "overthinking" : "typing"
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
      }, 7000);
    }
    publishTypingMode(getCurrentTypingMode());
    if (typingIdleTimer !== null) window.clearTimeout(typingIdleTimer);
    typingIdleTimer = window.setTimeout(() => {
      publishTypingMode(null);
      typingStartedAt = 0;
      rewriteCount = 0;
      overthinkingTimer = null;
    }, 10000);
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
    list.querySelectorAll(".conversation-delete").forEach((button) => { button.hidden = messageFeatures.conversationDeletion === false; });
    const attachLabel = document.querySelector(".attachment-button");
    if (attachLabel) attachLabel.hidden = messageFeatures.attachments === false;
  };
  conversationSearch?.addEventListener("input", applyConversationFilters);
  conversationFilter?.addEventListener("change", applyConversationFilters);
  const updateConversationPreference = async (key, value) => {
    if (!currentId || !session) return;
    const preference = { ...(conversationPreferences.get(currentId) || {}), [key]: value };
    const { error } = await supabase.from("direct_conversation_preferences").upsert({
      conversation_id: currentId, user_id: session.user.id, ...preference,
    }, { onConflict: "conversation_id,user_id" });
    if (error) { status.textContent = `Could not update this conversation: ${error.message}`; return; }
    conversationPreferences.set(currentId, preference);
    archiveButton.textContent = preference.is_archived ? "Unarchive" : "Archive";
    muteButton.textContent = preference.is_muted ? "Unmute" : "Mute";
    if (key === "is_archived" && value && conversationFilter?.value !== "archived") {
      saveConversationDraft();
      currentId = ""; body.value = ""; selectedAttachments = []; renderAttachmentChips();
      setTypingConversation(""); history.replaceState(null, "", "/people"); syncMobileView(); void renderThread();
    }
    applyConversationFilters();
  };
  archiveButton?.addEventListener("click", () => updateConversationPreference("is_archived", !conversationPreferences.get(currentId)?.is_archived));
  muteButton?.addEventListener("click", () => updateConversationPreference("is_muted", !conversationPreferences.get(currentId)?.is_muted));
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
  const addSelectedFiles = (incoming) => {
    const uniqueIncoming = incoming.filter((file) => !selectedAttachments.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified));
    const availableSlots = Math.max(0, maxAttachmentCount - selectedAttachments.length);
    if (uniqueIncoming.length > availableSlots) status.textContent = `You can attach up to ${maxAttachmentCount} files to one message.`;
    const added = uniqueIncoming.slice(0, availableSlots);
    selectedAttachments.push(...added);
    added.forEach((file) => {
      const job = compressImageFile(file).then((compressed) => {
        const at = selectedAttachments.indexOf(file);
        if (at >= 0 && compressed !== file) { selectedAttachments[at] = compressed; renderAttachmentChips(); }
      }).finally(() => pendingCompressions.delete(job));
      pendingCompressions.add(job);
    });
    renderAttachmentChips();
    updateComposerState();
    return uniqueIncoming.length <= availableSlots;
  };
  attachmentInput?.addEventListener("change", () => {
    addSelectedFiles([...(attachmentInput.files || [])]);
    attachmentInput.value = "";
  });
  body.addEventListener("paste", (event) => {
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
    if (addSelectedFiles(pastedImages)) status.textContent = "Photo added. Send your message when you’re ready.";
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
    const { error } = await supabase.rpc("mark_direct_conversation_read", {
      p_conversation_id: conversationId,
    });
    if (error) {
      console.error("Could not mark the direct conversation as read.", error);
    } else {
      window.dispatchEvent(new Event("dayboard:unread-messages-changed"));
    }
    void loadConversations(false);
  };
  const loadConversations = async (refreshThread = true) => {
    const { data, error } = await supabase.rpc("list_direct_conversations");
    if (error) { status.textContent = `Messages are unavailable: ${error.message}`; return; }
    conversations = data ?? [];
    const preferenceResult = await supabase.from("direct_conversation_preferences").select("conversation_id,is_archived,is_muted").eq("user_id", session.user.id);
    if (!preferenceResult.error) conversationPreferences = new Map((preferenceResult.data || []).map((item) => [item.conversation_id, item]));
    list.replaceChildren();
    conversations.forEach((conversation) => {
      const row = document.createElement("div"); row.className = "conversation-item";
      row.dataset.conversationId = conversation.conversation_id;
      row.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      const displayName = conversation.display_name || (conversation.username ? `@${conversation.username}` : "Student");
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
      remove.setAttribute("aria-label", `Delete conversation with ${conversation.display_name || conversation.username || "Student"}`);
      remove.title = "Delete conversation";
      remove.textContent = "×";
      remove.addEventListener("click", async () => {
        const name = conversation.display_name || (conversation.username ? `@${conversation.username}` : "Student");
        if (!window.confirm(`Do you want to delete messages with ${name}?`)) return;
        if (!window.confirm(`This permanently deletes the entire conversation and all its messages for both people. Delete the conversation with ${name}?`)) return;
        remove.disabled = true;
        const { error } = await supabase.rpc("delete_direct_conversation", {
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
      const nameLine = document.createElement("span"); nameLine.className = "conversation-name-line";
      nameLine.append(name);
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
        saveConversationDraft();
        const unreadCountAtOpen = Number(conversation.unread_count) || 0;
        currentId = conversation.conversation_id;
        restoreConversationDraft(currentId);
        const preference = conversationPreferences.get(currentId) || {};
        archiveButton.disabled = false; muteButton.disabled = false;
        archiveButton.textContent = preference.is_archived ? "Unarchive" : "Archive";
        muteButton.textContent = preference.is_muted ? "Unmute" : "Mute";
        setTypingConversation(currentId);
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
    archiveButton.disabled = !currentId; muteButton.disabled = !currentId;
    archiveButton.textContent = activePreference.is_archived ? "Unarchive" : "Archive";
    muteButton.textContent = activePreference.is_muted ? "Unmute" : "Mute";
    setTypingConversation(currentId);
    syncMobileView();
    if (!currentId) { body.value = ""; selectedAttachments = []; renderAttachmentChips(); }
    if (refreshThread) void renderThread();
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
        ? `${reply.sender_id === session.user.id ? "You" : (conversations.find((item) => item.conversation_id === currentId)?.display_name || "Student")}: ${reply.deleted_at ? "Message deleted" : reply.body}`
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
      if (isImage && file.preview_url) {
        const image = document.createElement("img"); image.src = file.preview_url; image.alt = file.attachment_name || "Attached photo"; image.loading = "eager"; image.decoding = "async"; attachment.href = file.preview_url; attachment.append(image);
      } else if (isImage) { const ph = document.createElement("span"); ph.className = "message-photo-placeholder"; ph.setAttribute("aria-hidden", "true"); attachment.append(ph); }
      const applyUrl = (url) => {
        if (!url) { if (!file.preview_url) { attachment.removeAttribute("href"); attachment.setAttribute("aria-disabled", "true"); } return; }
        attachment.href = url;
        if (!isImage) return;
        const existing = attachment.querySelector("img");
        if (!existing) { const image = document.createElement("img"); image.src = url; image.alt = file.attachment_name || "Attached photo"; image.loading = "eager"; image.decoding = "async"; image.fetchPriority = "high"; image.addEventListener("load", () => attachment.querySelector(".message-photo-placeholder")?.remove(), { once: true }); attachment.prepend(image); }
        else if (existing.src !== url) { const swap = new Image(); swap.onload = () => { existing.src = url; }; swap.src = url; }
      };
      const cached = file.attachment_path ? signedAttachmentUrls.get(file.attachment_path) : null;
      if (cached?.expiresAt > Date.now() + 60000) applyUrl(cached.url);
      else if (file.attachment_path) void supabase.storage.from("direct-message-attachments").createSignedUrl(file.attachment_path, attachmentUrlTtlSeconds).then(({ data }) => { if (data?.signedUrl) signedAttachmentUrls.set(file.attachment_path, { url: data.signedUrl, expiresAt: Date.now() + attachmentUrlTtlSeconds * 1000 }); applyUrl(data?.signedUrl); });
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
      const actionButton = (label, svg, callback, cls="") => { const b=document.createElement("button"); b.type="button"; b.className=cls; b.innerHTML=svg; const text=document.createElement("span"); text.textContent=label.replace(" message",""); b.append(text); b.title=label; b.setAttribute("aria-label",label); b.addEventListener("click",(e)=>{e.stopPropagation();article.classList.remove("show-actions");callback(b);}); actions.append(b); return b; };
      if (messageFeatures.replies !== false) actionButton("Reply", icons.reply, () => {
        replyToId = message.id;
        let preview = form.parentElement.querySelector(".reply-draft");
        if (!preview) { preview = document.createElement("div"); preview.className = "reply-draft"; preview.setAttribute("role", "status"); form.before(preview); }
        preview.replaceChildren(document.createTextNode(`Replying to: ${message.body.slice(0, 90)}`));
        const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel"; cancel.addEventListener("click", () => { replyToId = null; preview.remove(); }); preview.append(" ", cancel); body.focus();
      });
      const withinEditWindow = Date.now() - Date.parse(message.created_at) < messageEditWindowMinutes * 60000;
      if (message.sender_id === session.user.id && messageFeatures.editing !== false && withinEditWindow && !hasImagesOnly) actionButton("Edit message", icons.pencil, () => {
        if (article.querySelector(".message-edit")) return;
        const form = document.createElement("form"); form.className = "message-edit";
        const input = document.createElement("textarea"); input.value = message.body; input.maxLength = 2000; input.rows = Math.min(6, Math.max(1, message.body.split("\n").length)); input.setAttribute("aria-label", "Edit message");
        const row = document.createElement("div"); row.className = "message-edit-row";
        const save = document.createElement("button"); save.type = "submit"; save.textContent = "Save";
        const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel";
        const close = () => { form.remove(); text.hidden = false; };
        cancel.addEventListener("click", close);
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); form.requestSubmit(); }
          if (event.key === "Escape") close();
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const next = input.value.trim();
          if (!next || next === message.body) { close(); return; }
          save.disabled = true; cancel.disabled = true;
          const { error } = await supabase.from("direct_messages").update({ body: next }).eq("id", message.id);
          if (error) { status.textContent = `Message could not be edited: ${error.message}`; save.disabled = false; cancel.disabled = false; return; }
          void renderThread();
        });
        row.append(save, cancel); form.append(input, row);
        text.hidden = true; text.after(form); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
      });
      if (message.sender_id === session.user.id && messageFeatures.deletion !== false) actionButton("Delete message", icons.trash, async () => {
        if (!window.confirm("Delete this message?")) return;
        const { data: savedAttachments } = await supabase.from("direct_message_attachments").select("attachment_path").eq("message_id", message.id);
        const attachmentPaths = [...(savedAttachments || []).map((item) => item.attachment_path), ...(message.attachment_path ? [message.attachment_path] : [])];
        if (attachmentPaths.length) { const { error: attachmentError } = await supabase.storage.from("direct-message-attachments").remove(attachmentPaths); if (attachmentError) { status.textContent = `Attachment could not be removed: ${attachmentError.message}`; return; } }
        const { error } = await supabase.from("direct_messages").update({ body: "Message deleted", deleted_at: new Date().toISOString() }).eq("id", message.id);
        if (error) status.textContent = `Message could not be deleted: ${error.message}`; else void renderThread();
      }, "is-delete");
      article.append(actions);
      let pressTimer = null, hideTimer = null;
      const showActions = (stickyMs) => { clearTimeout(hideTimer); thread.querySelectorAll(".message-bubble.show-actions").forEach((el) => { if (el !== article) el.classList.remove("show-actions"); }); article.classList.add("show-actions"); if (stickyMs) hideTimer = setTimeout(() => article.classList.remove("show-actions"), stickyMs); };
      const scheduleHide = () => { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (!article.matches(":hover") && !article.contains(document.activeElement)) article.classList.remove("show-actions"); }, 1200); };
      article.addEventListener("mouseenter", () => showActions(0));
      article.addEventListener("mouseleave", scheduleHide);
      actions.addEventListener("mouseenter", () => { clearTimeout(hideTimer); article.classList.add("show-actions"); });
      actions.addEventListener("mouseleave", scheduleHide);
      article.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") return; pressTimer = setTimeout(() => showActions(8000), 400); });
      ["pointerup","pointercancel","pointerleave"].forEach((ev) => article.addEventListener(ev, () => clearTimeout(pressTimer)));
      article.addEventListener("click", (e) => { if (window.matchMedia("(hover: none)").matches && !e.target.closest("button,a")) { if (article.classList.contains("show-actions")) article.classList.remove("show-actions"); else showActions(8000); } });
    }
    if (message.sender_id === session.user.id && !pending) {
      setMessageReceipt(article, Date.parse(message.created_at) <= peerLastReadAt);
    }
    return article;
  };
  const loadMessageAttachments = async (messages) => {
    if (!messages.length) return;
    const { data, error } = await supabase.from("direct_message_attachments")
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
    const { data, error } = await supabase.from("direct_messages").select("id,body,sender_id,deleted_at").in("id", ids);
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
    const lastMessage = [...container.querySelectorAll(".message-bubble")].pop();
    const lastTimestamp = lastMessage?.querySelector("time")?.dateTime;
    if (!lastTimestamp || getMessageDateKey(lastTimestamp) !== getMessageDateKey(message.created_at)) {
      container.append(createDateSeparator(message.created_at));
    }
    container.append(bubble);
  };
  const loadOlderMessages = async () => {
    if (!currentId || !hasOlderMessages || loadingOlder || !oldestLoadedAt) return;
    loadingOlder = true; olderButton.disabled = true; olderButton.textContent = "Loading older messages…";
    const conversationId = currentId;
    const oldHeight = thread.scrollHeight;
    const { data, error } = await supabase.from("direct_messages")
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
    oldestLoadedAt = older[0].created_at;
    oldestLoadedId = older[0].id;
    thread.scrollTop += thread.scrollHeight - oldHeight;
    syncOlderButtonVisibility();
  };
  const renderThread = async (unreadCountAtOpen = null) => {
    const conversation = conversations.find((item) => item.conversation_id === currentId);
    const unreadCount = unreadCountAtOpen ?? (Number(conversation?.unread_count) || 0);
    heading.textContent = conversation
      ? `${conversation.display_name || (conversation.username ? `@${conversation.username}` : "Student")}${conversation.username ? ` · @${conversation.username}` : ""}`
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
      if (olderButton) olderButton.hidden = true;
      return;
    }
    const conversationId = currentId;
    const isSameConversation = renderedConversationId === conversationId;
    const wasAtBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 48;
    const cutoff = new Date(Date.now() - messageRetentionDays * 86400000).toISOString();
    const [messagesResult, conversationResult] = await Promise.all([
      supabase.from("direct_messages").select("id,sender_id,body,created_at,edited_at,deleted_at,reply_to_id,attachment_path,attachment_name,attachment_type,attachment_size").eq("conversation_id", conversationId).gte("created_at", cutoff).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(messagePageSize),
      supabase.from("direct_conversations").select("user_one,user_two,last_read_one_at,last_read_two_at").eq("id", conversationId).maybeSingle(),
    ]);
    if (messagesResult.error) { status.textContent = `Could not load messages: ${messagesResult.error.message}`; return; }
    if (conversationResult.error) {
      console.error("Could not load the conversation read receipt.", conversationResult.error);
    }
    if (currentId !== conversationId) return;
    const messageRows = messagesResult.data ?? [];
    await Promise.all([loadMessageAttachments(messageRows), loadReplyContexts(messageRows)]);
    const messages = messageRows.reverse();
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
      messages.forEach((message) => {
        const dateKey = getMessageDateKey(message.created_at);
        if (dateKey !== previousDateKey) {
          nodes.push(createDateSeparator(message.created_at));
          previousDateKey = dateKey;
        }
        if (String(message.id) === unreadBoundaryId) {
          nodes.push(createMessageSeparator("message-unread-separator", "Unread messages"));
        }
        nodes.push(createMessageBubble(message, false, peerLastReadAt));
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
      const justSentAt = recentlySentIds.get(id);
      if (justSentAt && Date.now() - justSentAt < 60000 && !messageIds.has(id)) return; // fetch raced the insert; keep the bubble, next refresh reconciles
      if (justSentAt && messageIds.has(id)) recentlySentIds.delete(id);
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
          existing.replaceWith(replacement); existingMessages.set(id, replacement);
        }
        return;
      }
      const pendingBubble = thread.querySelector(".message-bubble[data-pending='true']");
      if (pendingBubble?.classList.contains("is-mine") && pendingBubble.querySelector("p").textContent === message.body) {
        // Promote the optimistic bubble in place — replacing the node
        // made the sent message vanish and reappear.
        const preview = pendingBubble.querySelector(".is-image-attachment img")?.src;
        if (preview?.startsWith("blob:") && message.attachments?.[0]) message.attachments[0].preview_url = preview;
        const realBubble = createMessageBubble(message, false, peerLastReadAt);
        pendingBubble.replaceWith(realBubble);
        recentlySentIds.set(id, Date.now());
        existingMessages.set(id, realBubble);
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
    if (addedMessage && wasAtBottom) thread.scrollTop = thread.scrollHeight;
    else if (addedMessage && jumpButton) jumpButton.hidden = false;
  };
  if (!session) {
    status.textContent = "Loading…"; // nav guard handles signed-out -> /signin
  } else {
    const settingsResult = await supabase.from(TABLES.siteSettings).select("key,value").in("key", ["private_messages_enabled", "private_message_retention_days", "private_message_history_page_size", "private_message_attachment_max_bytes", "private_message_attachment_mime_types", "private_message_max_attachments_per_message", "private_message_edit_window_minutes", "private_message_attachment_url_ttl_seconds", "private_message_attachments_enabled", "private_message_replies_enabled", "private_message_editing_enabled", "private_message_deletion_enabled", "private_message_archive_enabled", "private_message_mute_enabled", "private_message_conversation_deletion_enabled", "private_message_inbox_search_enabled"]);
    const messageSettings = Object.fromEntries((settingsResult.data || []).map((setting) => [setting.key, setting.value]));
    const enabledResult = { data: { value: messageSettings.private_messages_enabled } };
    messageRetentionDays = Math.max(1, Number(messageSettings.private_message_retention_days) || 7);
    messagePageSize = Math.max(10, Math.min(200, Number(messageSettings.private_message_history_page_size) || 50));
    messageEditWindowMinutes = Math.max(1, Number(messageSettings.private_message_edit_window_minutes) || 15);
    maxAttachmentCount = Math.max(1, Math.min(20, Number(messageSettings.private_message_max_attachments_per_message) || 5));
    messageFeatures = {
      attachments: messageSettings.private_message_attachments_enabled !== "false",
      replies: messageSettings.private_message_replies_enabled !== "false",
      editing: messageSettings.private_message_editing_enabled !== "false",
      deletion: messageSettings.private_message_deletion_enabled !== "false",
      archive: messageSettings.private_message_archive_enabled !== "false",
      mute: messageSettings.private_message_mute_enabled !== "false",
      conversationDeletion: messageSettings.private_message_conversation_deletion_enabled !== "false",
      inboxSearch: messageSettings.private_message_inbox_search_enabled !== "false",
    };
    attachmentUrlTtlSeconds = Math.max(300, Math.min(604800, Number(messageSettings.private_message_attachment_url_ttl_seconds) || 3600));
    const maxAttachmentBytes = Number(messageSettings.private_message_attachment_max_bytes) || 10 * 1024 * 1024;
    const allowedAttachmentTypes = new Set((messageSettings.private_message_attachment_mime_types || "image/jpeg,image/png,image/webp,application/pdf").split(",").map((item) => item.trim()).filter(Boolean));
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
      await Promise.all([...pendingCompressions]);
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
      const previewUrls = filesToSend.map((file) => file.type.startsWith("image/") ? URL.createObjectURL(file) : null);
      const messageBody = value || (filesToSend.length === 1 ? filesToSend[0].name : `${filesToSend.length} attachments`);
      // Instant bubble with the local photo preview — never a blank
      // blue box while the upload runs.
      pendingBubble = createMessageBubble({
        sender_id: session.user.id,
        body: messageBody,
        created_at: new Date().toISOString(),
        attachments: filesToSend.map((file, i) => ({ attachment_name: file.name, attachment_type: file.type, preview_url: previewUrls[i] })),
      }, true);
      appendMessageWithDate(thread, { created_at: pendingBubble.querySelector("time").dateTime }, pendingBubble);
      thread.scrollTop = thread.scrollHeight;
      body.value = "";
      resizeComposer();
      clearTypingDraft();
      status.textContent = filesToSend.length ? "Sending photo…" : "Sending message…";
      const uploads = await Promise.all(filesToSend.map(async (file, index) => {
        const attachmentPath = `${conversationId}/${session.user.id}/${crypto.randomUUID()}`;
        const { error: uploadError } = await uploadAttachmentWithProgress(attachmentPath, file, index, filesToSend.length);
        return { file, index, attachmentPath, uploadError };
      }));
      const failed = uploads.find((item) => item.uploadError);
      uploadedAttachments = uploads.filter((item) => !item.uploadError)
        .map((item) => ({ attachment_path: item.attachmentPath, attachment_name: item.file.name, attachment_type: item.file.type, attachment_size: item.file.size, preview_url: previewUrls[item.index] }));
      if (failed) {
        pendingBubble.remove(); pendingBubble = null;
        if (uploadedAttachments.length) await supabase.storage.from("direct-message-attachments").remove(uploadedAttachments.map((item) => item.attachment_path));
        if (!body.value) { body.value = value; resizeComposer(); }
        sendInProgress = false; updateComposerState(); saveConversationDraft(conversationId);
        showRetryButton(`Attachment could not be uploaded: ${failed.uploadError.message}`);
        return;
      }
      const { data: sentMessage, error } = await supabase
        .from("direct_messages")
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
        const attachmentRows = uploadedAttachments.slice(1).map(({ preview_url, ...item }) => ({ ...item, message_id: sentMessage.id, uploaded_by: session.user.id }));
        if (attachmentRows.length) {
          const { error: attachmentError } = await supabase.from("direct_message_attachments").insert(attachmentRows);
          if (attachmentError) {
            await supabase.storage.from("direct-message-attachments").remove(uploadedAttachments.map((item) => item.attachment_path));
            await supabase.from("direct_messages").update({ body: "Message deleted", deleted_at: new Date().toISOString() }).eq("id", sentMessage.id);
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
        if (uploadedAttachments.length) await supabase.storage.from("direct-message-attachments").remove(uploadedAttachments.map((item) => item.attachment_path));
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
      recentlySentIds.set(String(sentMessage.id), Date.now());
      // Rebuild as a real bubble (pending ones have no actions, so
      // Edit never appeared on just-sent messages). Local photo
      // preview rides along, so nothing flickers or goes blank.
      const realBubble = createMessageBubble({
        id: sentMessage.id, sender_id: session.user.id, body: messageBody,
        created_at: sentMessage.created_at, reply_to_id: replyToId,
        attachments: uploadedAttachments,
      }, false, Number.NaN);
      pendingBubble.replaceWith(realBubble);
      pendingBubble = realBubble;
      // No renderThread here: the bubble is already correct in place.
      // A refresh racing the insert was deleting it for a second.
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
            const cleanup = await supabase.storage.from("direct-message-attachments").remove(uploadedAttachments.map((item) => item.attachment_path));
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
      .channel("direct-messages-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages" }, ({ new: message }) => {
        if (message.conversation_id === currentId && document.visibilityState === "visible") {
          void renderThread();
          if (message.sender_id !== session.user.id) void markConversationRead(currentId);
        } else {
          void loadConversations(false);
        }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "direct_messages" }, async ({ new: message }) => {
        if (message.conversation_id === currentId && document.visibilityState === "visible") {
          const bubble = thread.querySelector(`[data-message-id="${message.id}"]`);
          if (bubble) {
            const { data } = await supabase.from("direct_messages").select("id,conversation_id,sender_id,body,created_at,edited_at,deleted_at,reply_to_id,attachment_path,attachment_name,attachment_type,attachment_size").eq("id", message.id).maybeSingle();
            if (data && currentId === data.conversation_id) {
              await loadMessageAttachments([data]); await loadReplyContexts([data]);
              bubble.replaceWith(createMessageBubble(data));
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
      .channel("direct-message-read-receipts")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "direct_conversations" }, ({ new: conversation }) => {
        if (conversation.id === currentId) void renderThread();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_message_attachments" }, async ({ new: attachment }) => {
        const { data } = await supabase.from("direct_messages").select("conversation_id").eq("id", attachment.message_id).maybeSingle();
        if (data?.conversation_id === currentId && document.visibilityState === "visible") void renderThread();
      })
      .subscribe((channelStatus) => {
        if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Read receipt live updates are unavailable (${channelStatus}); periodic refresh remains enabled.`);
        }
      });
    window.addEventListener("pagehide", () => {
      clearTypingDraft();
      if (typingChannel) void supabase.removeChannel(typingChannel);
      void supabase.removeChannel(messageChannel);
      void supabase.removeChannel(readReceiptChannel);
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
    window.setInterval(() => { if (document.visibilityState === "visible") void loadConversations(); }, 30000);
  }
}
