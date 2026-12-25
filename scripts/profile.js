import { SITE_ORIGIN, TABLES, WALLPAPER_THEMES, RPCS, BUCKETS, SITE_SETTING_KEYS, TIMEOUTS, PROFILE, PROFILE_STATUS, PEOPLE } from "./config.js";
import {
  applyPersonalWallpaperTheme,
  cachedPersonalWallpaperTheme,
  cachedSiteWallpaperTheme,
  loadSiteCustomisation,
  normalizePersonalWallpaperTheme,
} from "./site-customisation.js?v=20261225-closefriends399";
import { supabase } from "./supabase.js";
import { signOutGoogle, startGoogleOAuth } from "./google-auth.js?v=20261225-closefriends399";
import {
  clearCachedProfile,
  getInitials,
  isSafeAvatarUrl,
  normalizeProfileStatus,
  normalizeUsername,
  profileStatusLabel,
  readCachedProfile,
  suggestUsernames,
  validateDisplayName,
  validateUsername,
  writeCachedProfile,
} from "./profile-utils.js?v=20261225-closefriends399";

const MAX_UPLOAD_BYTES = PROFILE.maxUploadBytes;
const CROP_STAGE_SIZE = PROFILE.cropStagePx;
const EXPORT_AVATAR_SIZE = PROFILE.exportAvatarPx;

const el = {
  authGate: document.querySelector("#profileAuthGate"),
  googleSignInBtn: document.querySelector("#profileGoogleSignIn"),
  gateMessage: document.querySelector("#profileGateMessage"),
  studio: document.querySelector("#profileStudio"),
  kicker: document.querySelector("#profileKicker"),
  backLink: document.querySelector("#profileBackLink"),
  syncState: document.querySelector("#profileSyncState"),
  previewAvatarImg: document.querySelector("#previewAvatarImg"),
  previewAvatarInitials: document.querySelector("#previewAvatarInitials"),
  previewDisplayName: document.querySelector("#previewDisplayName"),
  previewUsername: document.querySelector("#previewUsername"),
  previewStatus: document.querySelector("#previewStatus"),
  statusSection: document.querySelector("#profileStatusSection"),
  statusTitle: document.querySelector("#statusSectionTitle"),
  statusNote: document.querySelector("#statusSectionNote"),
  statusIntro: document.querySelector("#statusIntro"),
  statusEmojis: document.querySelector("#profileStatusEmojis"),
  statusLabel: document.querySelector("#profileStatusLabel"),
  statusInput: document.querySelector("#profileStatusInput"),
  statusCount: document.querySelector("#profileStatusCount"),
  saveStatusBtn: document.querySelector("#saveStatusBtn"),
  clearStatusBtn: document.querySelector("#clearStatusBtn"),
  statusMessage: document.querySelector("#profileStatusMessage"),
  closeFriendsSection: document.querySelector("#closeFriendsSection"),
  closeFriendsTitle: document.querySelector("#closeFriendsSectionTitle"),
  closeFriendsNote: document.querySelector("#closeFriendsSectionNote"),
  closeFriendsIntro: document.querySelector("#closeFriendsIntro"),
  closeFriendsVisibilityBtn: document.querySelector("#closeFriendsVisibilityBtn"),
  closeFriendsManageLink: document.querySelector("#closeFriendsManageLink"),
  closeFriendsMessage: document.querySelector("#closeFriendsMessage"),
  previewGreetingName: document.querySelector("#previewGreetingName"),
  previewMiniAvatarImg: document.querySelector("#previewMiniAvatarImg"),
  previewMiniAvatarInitials: document.querySelector("#previewMiniAvatarInitials"),
  previewNavName: document.querySelector("#previewNavName"),
  email: document.querySelector("#profileEmail"),
  signOutBtn: document.querySelector("#profileSignOut"),
  form: document.querySelector("#profileForm"),
  avatarDropzone: document.querySelector("#avatarDropzone"),
  avatarFileInput: document.querySelector("#avatarFileInput"),
  formAvatarImg: document.querySelector("#formAvatarImg"),
  formAvatarInitials: document.querySelector("#formAvatarInitials"),
  useGooglePhotoBtn: document.querySelector("#useGooglePhotoBtn"),
  removeAvatarBtn: document.querySelector("#removeAvatarBtn"),
  displayNameInput: document.querySelector("#displayNameInput"),
  displayNameCount: document.querySelector("#displayNameCount"),
  displayNameFeedback: document.querySelector("#displayNameFeedback"),
  codeforcesHandleInput: document.querySelector("#codeforcesHandleInput"),
  leetcodeUsernameInput: document.querySelector("#leetcodeUsernameInput"),
  usernameInput: document.querySelector("#usernameInput"),
  usernameStatusBadge: document.querySelector("#usernameStatusBadge"),
  usernameFeedback: document.querySelector("#usernameFeedback"),
  usernameSuggestions: document.querySelector("#usernameSuggestions"),
  usernameSuggestionsList: document.querySelector("#usernameSuggestionsList"),
  wallpaperGrid: document.querySelector("#profileWallpaperGrid"),
  wallpaperMessage: document.querySelector("#profileWallpaperMessage"),
  saveBtn: document.querySelector("#saveProfileBtn"),
  saveMessage: document.querySelector("#profileSaveMessage"),
  cropModal: document.querySelector("#avatarCropModal"),
  cropCanvas: document.querySelector("#cropCanvas"),
  cropZoomInput: document.querySelector("#cropZoomInput"),
  cropCloseBtn: document.querySelector("#cropCloseBtn"),
  cropCancelBtn: document.querySelector("#cropCancelBtn"),
  cropApplyBtn: document.querySelector("#cropApplyBtn"),
};

const params = new URLSearchParams(window.location.search);
const requestedReturn = params.get("return");
const safeReturnPath = (() => {
  if (!requestedReturn || /[\\\u0000-\u001f]/.test(requestedReturn)) return "";
  try {
    const parsed = new URL(requestedReturn, location.origin);
    if (parsed.origin !== location.origin) return "";
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return /^\/profile(?:\.html)?(?:$|\?)/i.test(path) ? "" : path;
  } catch { return ""; }
})();

if (safeReturnPath && el.backLink) {
  el.backLink.href = safeReturnPath;
  el.backLink.textContent = "← Continue";
}
if (params.get("setup") === "1" && el.kicker) {
  el.kicker.textContent = "COMPLETE YOUR PROFILE";
}

let currentSession = null;
let googleAvatarUrl = "";
let savedState = { displayName: "", username: "", avatarUrl: "" };
let draftState = {
  displayName: "",
  username: "",
  avatarUrl: "",
  pendingAvatarBlob: null,
  pendingAvatarDataUrl: "",
};
let usernameState = { state: "idle", checkedUsername: "" };
let usernameCheckTimer = null;
let usernameCheckSeq = 0;
let profileStatusEnabled = true;
let savedStatus = { emoji: "", text: "" };
let draftStatusEmoji = "";
let personalWallpaperTheme = cachedPersonalWallpaperTheme();
let siteWallpaperTheme = cachedSiteWallpaperTheme();

let cropSession = null;

function setAvatarVisual(imgNode, initialsNode, avatarUrl, initials) {
  initialsNode.textContent = initials;
  if (avatarUrl && isSafeAvatarUrl(avatarUrl)) {
    imgNode.src = avatarUrl;
    imgNode.hidden = false;
    initialsNode.hidden = true;
  } else {
    imgNode.removeAttribute("src");
    imgNode.hidden = true;
    initialsNode.hidden = false;
  }
}

function isDirty() {
  return (
    draftState.displayName.trim() !== savedState.displayName ||
    normalizeUsername(draftState.username) !== savedState.username ||
    draftState.avatarUrl !== savedState.avatarUrl ||
    Boolean(draftState.pendingAvatarBlob)
  );
}

function refreshPreview() {
  const email = currentSession?.user?.email || "";
  const cleanName = draftState.displayName.replace(/\s+/g, " ").trim();
  const cleanHandle = normalizeUsername(draftState.username);
  const initials = getInitials(cleanName, cleanHandle, email);

  setAvatarVisual(el.previewAvatarImg, el.previewAvatarInitials, draftState.avatarUrl, initials);
  setAvatarVisual(el.previewMiniAvatarImg, el.previewMiniAvatarInitials, draftState.avatarUrl, initials);
  setAvatarVisual(el.formAvatarImg, el.formAvatarInitials, draftState.avatarUrl, initials);

  el.previewDisplayName.textContent = cleanName || "Your Name";
  el.previewUsername.textContent = cleanHandle ? `@${cleanHandle}` : "@username";
  el.previewGreetingName.textContent = cleanName || cleanHandle || "there";
  el.previewNavName.textContent = cleanName || (cleanHandle ? `@${cleanHandle}` : "Profile");
  el.displayNameCount.textContent = `${draftState.displayName.length} / 40`;

  const dirty = isDirty();
  el.syncState.textContent = dirty ? "Unsaved changes" : "Saved";
  el.syncState.dataset.dirty = String(dirty);

}

function renderUsernameSuggestions(preferredBase = "") {
  if (!el.usernameSuggestions || !el.usernameSuggestionsList) return;
  const email = currentSession?.user?.email || "";
  const suggestions = suggestUsernames(draftState.displayName, email, preferredBase);
  el.usernameSuggestionsList.innerHTML = "";

  if (!suggestions.length) {
    el.usernameSuggestions.hidden = true;
    return;
  }

  suggestions.forEach((handle) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "suggestion-chip";
    chip.textContent = `@${handle}`;
    chip.addEventListener("click", () => {
      el.usernameInput.value = handle;
      draftState.username = handle;
      refreshPreview();
      scheduleUsernameCheck(true);
    });
    el.usernameSuggestionsList.append(chip);
  });
  el.usernameSuggestions.hidden = false;
}

function setUsernameStatus(state, badgeText, message, tone = "neutral") {
  usernameState.state = state;
  el.usernameStatusBadge.dataset.state = state;
  el.usernameStatusBadge.textContent = badgeText;
  el.usernameFeedback.textContent = message;
  el.usernameFeedback.dataset.tone = tone;
}

async function checkUsernameAvailability(normalized) {
  const seq = ++usernameCheckSeq;
  setUsernameStatus("checking", "Checking...", `Checking @${normalized}...`);

  const { data, error } = await supabase.rpc(RPCS.checkUsernameAvailable, { candidate: normalized });
  if (seq !== usernameCheckSeq) return;

  if (!error && data && typeof data.available === "boolean") {
    usernameState.checkedUsername = normalized;
    if (data.available) {
      setUsernameStatus("available", "Available", `@${normalized} is available.`, "success");
      el.usernameSuggestions.hidden = true;
    } else {
      const isFormatError = !validateUsername(normalized).valid;
      setUsernameStatus(
        isFormatError ? "invalid" : "taken",
        isFormatError ? "Invalid" : "Taken",
        data.reason || `@${normalized} is not available.`,
        "error",
      );
      renderUsernameSuggestions(normalized);
    }
    return;
  }

  // Fallback when migration RPC is not yet deployed: check directly if column exists
  const fallback = await supabase
    .from(TABLES.userProfiles)
    .select("id")
    .ilike("username", normalized)
    .neq("id", currentSession?.user?.id || "")
    .limit(1);
  if (seq !== usernameCheckSeq) return;

  if (fallback.error) {
    setUsernameStatus(
      "idle",
      "Check skipped",
      "Username format looks good. Availability will be verified when saving.",
      "neutral",
    );
    return;
  }

  usernameState.checkedUsername = normalized;
  if (fallback.data && fallback.data.length > 0) {
    setUsernameStatus("taken", "Taken", `@${normalized} is already taken.`, "error");
    renderUsernameSuggestions(normalized);
  } else {
    setUsernameStatus("available", "Available", `@${normalized} is available.`, "success");
    el.usernameSuggestions.hidden = true;
  }
}

function scheduleUsernameCheck(immediate = false) {
  window.clearTimeout(usernameCheckTimer);
  const check = validateUsername(draftState.username);

  if (!check.normalized) {
    usernameCheckSeq += 1;
    setUsernameStatus(
      "idle",
      "Required",
      "3–24 characters: lowercase letters, numbers, and single dots, underscores, or hyphens.",
    );
    renderUsernameSuggestions();
    return;
  }

  if (!check.valid) {
    usernameCheckSeq += 1;
    setUsernameStatus("invalid", "Invalid", check.error, "error");
    el.usernameSuggestions.hidden = true;
    return;
  }

  if (savedState.username && check.normalized === savedState.username) {
    usernameCheckSeq += 1;
    usernameState.checkedUsername = check.normalized;
    setUsernameStatus("available", "Yours", `@${check.normalized} is your current handle.`, "success");
    el.usernameSuggestions.hidden = true;
    return;
  }

  if (immediate) {
    void checkUsernameAvailability(check.normalized);
    return;
  }

  setUsernameStatus("checking", "Checking...", `Checking @${check.normalized}...`);
  usernameCheckTimer = window.setTimeout(() => {
    void checkUsernameAvailability(check.normalized);
  }, TIMEOUTS.usernameCheckDebounceMs);
}

function validateNameField() {
  const result = validateDisplayName(draftState.displayName);
  if (!result.valid && draftState.displayName.length > 0) {
    el.displayNameFeedback.textContent = result.error;
    el.displayNameFeedback.dataset.tone = "error";
    return false;
  }
  el.displayNameFeedback.textContent = "Shown in your DayBoard greeting and header badge.";
  el.displayNameFeedback.dataset.tone = "neutral";
  return result.valid;
}

// --- Image Cropper ---

function clampCropOffsets() {
  if (!cropSession) return;
  const { img, zoom } = cropSession;
  const baseScale = Math.max(CROP_STAGE_SIZE / img.width, CROP_STAGE_SIZE / img.height);
  const drawWidth = img.width * baseScale * zoom;
  const drawHeight = img.height * baseScale * zoom;
  const maxX = Math.max(0, (drawWidth - CROP_STAGE_SIZE) / 2);
  const maxY = Math.max(0, (drawHeight - CROP_STAGE_SIZE) / 2);
  cropSession.offsetX = Math.min(maxX, Math.max(-maxX, cropSession.offsetX));
  cropSession.offsetY = Math.min(maxY, Math.max(-maxY, cropSession.offsetY));
}

function renderCropCanvas() {
  if (!cropSession || !el.cropCanvas) return;
  const ctx = el.cropCanvas.getContext("2d");
  if (!ctx) return;
  clampCropOffsets();
  const { img, zoom, offsetX, offsetY } = cropSession;
  const baseScale = Math.max(CROP_STAGE_SIZE / img.width, CROP_STAGE_SIZE / img.height);
  const drawWidth = img.width * baseScale * zoom;
  const drawHeight = img.height * baseScale * zoom;
  const x = (CROP_STAGE_SIZE - drawWidth) / 2 + offsetX;
  const y = (CROP_STAGE_SIZE - drawHeight) / 2 + offsetY;

  ctx.clearRect(0, 0, CROP_STAGE_SIZE, CROP_STAGE_SIZE);
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--profile-dark").trim();
  ctx.fillRect(0, 0, CROP_STAGE_SIZE, CROP_STAGE_SIZE);
  ctx.drawImage(img, x, y, drawWidth, drawHeight);
}

function closeCropModal() {
  if (cropSession?.objectUrl) {
    URL.revokeObjectURL(cropSession.objectUrl);
  }
  cropSession = null;
  el.cropModal.hidden = true;
  el.avatarFileInput.value = "";
}

function openCropModal(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp|gif|heic|heif)$/i.test(file.type)) {
    el.saveMessage.textContent = "Please choose a PNG, JPG, WEBP, or GIF image.";
    el.saveMessage.dataset.tone = "error";
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    el.saveMessage.textContent = "Image must be 5 MB or smaller.";
    el.saveMessage.dataset.tone = "error";
    return;
  }

  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    cropSession = {
      img,
      objectUrl,
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      dragging: false,
      lastX: 0,
      lastY: 0,
    };
    el.cropZoomInput.value = "1";
    el.cropModal.hidden = false;
    renderCropCanvas();
  };
  img.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    el.saveMessage.textContent = "That image file could not be opened.";
    el.saveMessage.dataset.tone = "error";
  };
  img.src = objectUrl;
}

async function exportCroppedAvatar() {
  if (!cropSession) return;
  const out = document.createElement("canvas");
  out.width = EXPORT_AVATAR_SIZE;
  out.height = EXPORT_AVATAR_SIZE;
  const ctx = out.getContext("2d");
  if (!ctx) return;

  clampCropOffsets();
  const { img, zoom, offsetX, offsetY } = cropSession;
  const ratio = EXPORT_AVATAR_SIZE / CROP_STAGE_SIZE;
  const baseScale = Math.max(EXPORT_AVATAR_SIZE / img.width, EXPORT_AVATAR_SIZE / img.height);
  const drawWidth = img.width * baseScale * zoom;
  const drawHeight = img.height * baseScale * zoom;
  const x = (EXPORT_AVATAR_SIZE - drawWidth) / 2 + offsetX * ratio;
  const y = (EXPORT_AVATAR_SIZE - drawHeight) / 2 + offsetY * ratio;

  ctx.drawImage(img, x, y, drawWidth, drawHeight);

  const webpDataUrl = out.toDataURL("image/webp", 0.86);
  const dataUrl = webpDataUrl.startsWith("data:image/webp")
    ? webpDataUrl
    : out.toDataURL("image/jpeg", 0.86);
  const mimeType = dataUrl.startsWith("data:image/webp") ? "image/webp" : "image/jpeg";

  const blob = await new Promise((resolve) => {
    out.toBlob((result) => resolve(result), mimeType, 0.86);
  });

  draftState.avatarUrl = dataUrl;
  draftState.pendingAvatarBlob = blob;
  draftState.pendingAvatarDataUrl = dataUrl;
  closeCropModal();
  refreshPreview();
  el.saveMessage.textContent = "Photo ready — click Save profile to apply.";
  el.saveMessage.dataset.tone = "neutral";
}

function wireCropperEvents() {
  const stage = el.cropCanvas?.parentElement;
  if (!stage) return;

  stage.addEventListener("pointerdown", (event) => {
    if (!cropSession) return;
    cropSession.dragging = true;
    cropSession.lastX = event.clientX;
    cropSession.lastY = event.clientY;
    stage.setPointerCapture?.(event.pointerId);
  });

  stage.addEventListener("pointermove", (event) => {
    if (!cropSession?.dragging) return;
    cropSession.offsetX += event.clientX - cropSession.lastX;
    cropSession.offsetY += event.clientY - cropSession.lastY;
    cropSession.lastX = event.clientX;
    cropSession.lastY = event.clientY;
    renderCropCanvas();
  });

  const endDrag = () => {
    if (cropSession) cropSession.dragging = false;
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  el.cropZoomInput?.addEventListener("input", () => {
    if (!cropSession) return;
    cropSession.zoom = Number(el.cropZoomInput.value) || 1;
    renderCropCanvas();
  });

  el.cropCloseBtn?.addEventListener("click", closeCropModal);
  el.cropCancelBtn?.addEventListener("click", closeCropModal);
  el.cropApplyBtn?.addEventListener("click", () => {
    void exportCroppedAvatar();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.cropModal.hidden) {
      closeCropModal();
    }
  });
}

// --- Session & Profile Loading ---

async function uploadAvatarIfPending(userId) {
  if (!draftState.pendingAvatarBlob) return draftState.avatarUrl;
  const blob = draftState.pendingAvatarBlob;
  const ext = blob.type === "image/webp" ? "webp" : "jpg";
  const path = `${userId}/avatar-${Date.now()}.${ext}`;

  const upload = await supabase.storage.from(BUCKETS.avatars).upload(path, blob, {
    upsert: true,
    contentType: blob.type || "image/webp",
    cacheControl: "3600",
  });

  if (!upload.error) {
    const { data } = supabase.storage.from(BUCKETS.avatars).getPublicUrl(path);
    if (data?.publicUrl) return data.publicUrl;
  }

  console.warn("Avatar storage upload unavailable, storing compact inline image instead.", upload.error);
  return draftState.pendingAvatarDataUrl || draftState.avatarUrl;
}

function renderWallpaperPicker() {
  if (!el.wallpaperGrid) return;
  const choices = [
    { id: null, label: "Site default", swatch: siteWallpaperTheme },
    ...WALLPAPER_THEMES.map((theme) => ({ id: theme.id, label: theme.label, swatch: theme.id })),
  ];
  el.wallpaperGrid.replaceChildren(...choices.map((choice) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "wallpaper-theme-choice";
    button.setAttribute("aria-pressed", String(personalWallpaperTheme === choice.id));
    const swatch = document.createElement("span");
    swatch.className = "wallpaper-theme-swatch";
    swatch.dataset.wallpaperSwatch = choice.swatch;
    const label = document.createElement("span");
    label.textContent = choice.label;
    button.append(swatch, label);
    button.addEventListener("click", () => void choosePersonalWallpaper(choice.id));
    return button;
  }));
}

async function choosePersonalWallpaper(themeId) {
  if (!currentSession || themeId === personalWallpaperTheme) return;
  const previous = personalWallpaperTheme;
  personalWallpaperTheme = applyPersonalWallpaperTheme(themeId);
  renderWallpaperPicker();
  if (el.wallpaperMessage) el.wallpaperMessage.textContent = "Saving…";
  let { data, error } = await supabase
    .from(TABLES.userProfiles)
    .update({ wallpaper_theme: personalWallpaperTheme })
    .eq("id", currentSession.user.id)
    .select("id")
    .maybeSingle();
  if (!error && !data) {
    ({ error } = await supabase.from(TABLES.userProfiles).upsert({
      id: currentSession.user.id,
      email: currentSession.user.email || null,
      wallpaper_theme: personalWallpaperTheme,
    }, { onConflict: "id" }));
  }
  if (error) {
    personalWallpaperTheme = applyPersonalWallpaperTheme(previous);
    renderWallpaperPicker();
    if (el.wallpaperMessage) el.wallpaperMessage.textContent = `Could not save wallpaper: ${error.message}`;
    return;
  }
  if (el.wallpaperMessage) {
    el.wallpaperMessage.textContent = personalWallpaperTheme
      ? "Your wallpaper is saved — only you see it."
      : "Using the site default wallpaper.";
  }
}

// --- Profile status ---
// Own section with its own Save/Clear (like the wallpaper picker), so
// it never blocks or is blocked by the main profile form. Copy and
// presets come from PROFILE_STATUS in config.js.

function renderProfileStatus() {
  const labels = PROFILE_STATUS.labels;
  if (el.previewStatus) {
    const line = profileStatusEnabled
      ? profileStatusLabel({ status_emoji: savedStatus.emoji, status_text: savedStatus.text })
      : "";
    el.previewStatus.textContent = line;
    el.previewStatus.hidden = !line;
  }
  if (!el.statusSection) return;
  el.statusSection.hidden = !profileStatusEnabled;
  if (!profileStatusEnabled) return;
  el.statusTitle.textContent = labels.title;
  el.statusNote.textContent = labels.note;
  el.statusIntro.textContent = labels.intro;
  el.statusLabel.textContent = labels.textLabel;
  el.statusInput.placeholder = labels.placeholder;
  el.statusInput.maxLength = PROFILE_STATUS.maxLength;
  el.saveStatusBtn.textContent = labels.save;
  el.clearStatusBtn.textContent = labels.clear;
  el.clearStatusBtn.disabled = !savedStatus.emoji && !savedStatus.text;
  el.statusCount.textContent =
    `${el.statusInput.value.length} / ${PROFILE_STATUS.maxLength}`;
  el.statusEmojis.setAttribute("aria-label", labels.emojiLabel);
  el.statusEmojis.replaceChildren(
    ...["", ...PROFILE_STATUS.emojis].map((emoji) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "profile-status-emoji";
      button.textContent = emoji || "✕";
      button.setAttribute("aria-label", emoji
        ? `${labels.emojiLabel}: ${emoji}` : labels.noEmoji);
      button.title = emoji ? "" : labels.noEmoji;
      button.setAttribute("aria-pressed", String(draftStatusEmoji === emoji));
      button.addEventListener("click", () => {
        draftStatusEmoji = emoji;
        renderProfileStatus();
      });
      return button;
    }),
  );
}

async function saveProfileStatus(next) {
  if (!currentSession) return;
  const labels = PROFILE_STATUS.labels;
  el.saveStatusBtn.disabled = true;
  el.clearStatusBtn.disabled = true;
  el.statusMessage.textContent = labels.saving;
  el.statusMessage.dataset.tone = "neutral";
  const payload = {
    status_emoji: next.emoji || null,
    status_text: next.text || null,
  };
  let { data, error } = await supabase
    .from(TABLES.userProfiles)
    .update(payload)
    .eq("id", currentSession.user.id)
    .select("status_emoji, status_text")
    .maybeSingle();
  if (!error && !data) {
    ({ data, error } = await supabase.from(TABLES.userProfiles).upsert({
      id: currentSession.user.id,
      email: currentSession.user.email || null,
      ...payload,
    }, { onConflict: "id" }).select("status_emoji, status_text").maybeSingle());
  }
  el.saveStatusBtn.disabled = false;
  if (error) {
    el.statusMessage.textContent = labels.saveFailed;
    el.statusMessage.dataset.tone = "error";
    renderProfileStatus();
    return;
  }
  savedStatus = normalizeProfileStatus(data?.status_emoji, data?.status_text);
  draftStatusEmoji = savedStatus.emoji;
  el.statusInput.value = savedStatus.text;
  el.statusMessage.textContent = savedStatus.emoji || savedStatus.text
    ? labels.saved : labels.cleared;
  el.statusMessage.dataset.tone = "success";
  renderProfileStatus();
}

// --- Close friends visibility (circle itself lives in People) ---
let closeFriendsOnly = false;
function renderCloseFriends(enabled) {
  const labels = PEOPLE.closeFriends.labels;
  if (!el.closeFriendsSection) return;
  el.closeFriendsSection.hidden = !enabled;
  if (!enabled) return;
  el.closeFriendsTitle.textContent = labels.title;
  el.closeFriendsNote.textContent = PROFILE_STATUS.labels.note;
  el.closeFriendsIntro.textContent = labels.visibilityDetail;
  el.closeFriendsVisibilityBtn.textContent =
    `${labels.visibilityTitle}: ${closeFriendsOnly ? "On" : "Off"}`;
  el.closeFriendsVisibilityBtn.setAttribute(
    "aria-pressed", String(closeFriendsOnly));
  el.closeFriendsManageLink.textContent = labels.title;
}
async function loadCloseFriends() {
  if (!currentSession || !el.closeFriendsSection) return;
  const { data, error } = await supabase.rpc(RPCS.myCloseFriends);
  if (error || !data) { el.closeFriendsSection.hidden = true; return; }
  closeFriendsOnly = Boolean(data.closeFriendsOnly);
  renderCloseFriends(Boolean(data.enabled));
}
el.closeFriendsVisibilityBtn?.addEventListener("click", async () => {
  const labels = PEOPLE.closeFriends.labels;
  el.closeFriendsVisibilityBtn.disabled = true;
  const next = !closeFriendsOnly;
  const { error } = await supabase.rpc(RPCS.setCloseFriendsVisibility,
    { p_close_friends_only: next });
  el.closeFriendsVisibilityBtn.disabled = false;
  if (error) {
    el.closeFriendsMessage.textContent = labels.visibilityFailed;
    el.closeFriendsMessage.dataset.tone = "error";
    return;
  }
  closeFriendsOnly = next;
  renderCloseFriends(true);
  el.closeFriendsMessage.textContent = next
    ? labels.visibilityOn : labels.visibilityOff;
  el.closeFriendsMessage.dataset.tone = "success";
});

async function loadProfileForSession(session) {
  currentSession = session;
  if (!session) {
    el.authGate.hidden = false;
    el.studio.hidden = true;
    return;
  }

  el.authGate.hidden = true;
  el.studio.hidden = false;
  el.email.textContent = session.user.email || "Signed in";

  const metadata = session.user.user_metadata ?? {};
  googleAvatarUrl = metadata.avatar_url || metadata.picture || "";
  if (el.useGooglePhotoBtn) {
    el.useGooglePhotoBtn.hidden = !googleAvatarUrl;
  }

  const cached = readCachedProfile(session.user.id);
  let dbProfile = null;
  let error = null;
  for (const columns of [
    "id, email, display_name, username, avatar_url, is_discoverable, wallpaper_theme, status_emoji, status_text, updated_at",
    "id, email, display_name, username, avatar_url, is_discoverable, wallpaper_theme, updated_at",
    "id, email, display_name, username, avatar_url, wallpaper_theme, updated_at",
    "id, email, display_name, username, avatar_url, updated_at",
  ]) {
    ({ data: dbProfile, error } = await supabase
      .from(TABLES.userProfiles)
      .select(columns)
      .eq("id", session.user.id)
      .maybeSingle());
    if (!error || error.code !== "42703") break;
  }

  if (error) {
    console.warn("Could not load profile from database.", error);
  }

  const source = dbProfile || cached || {};
  const defaultName =
    source.display_name ||
    metadata.full_name ||
    metadata.name ||
    session.user.email?.split("@")[0] ||
    "";
  const defaultUsername = source.username || "";
  const defaultAvatar =
    source.avatar_url !== undefined && source.avatar_url !== null
      ? source.avatar_url
      : googleAvatarUrl;

  savedState = {
    displayName: dbProfile?.display_name || "",
    username: dbProfile?.username ? normalizeUsername(dbProfile.username) : "",
    avatarUrl: dbProfile?.avatar_url || "",
  };

  draftState = {
    displayName: defaultName,
    username: defaultUsername,
    avatarUrl: defaultAvatar,
    pendingAvatarBlob: null,
    pendingAvatarDataUrl: "",
  };

  el.displayNameInput.value = draftState.displayName;
  el.usernameInput.value = draftState.username;
  const { data: codingProfile, error: codingProfileError } = await supabase
    .from(TABLES.codingProfiles)
    .select("codeforces_handle, leetcode_username")
    .eq("user_id", session.user.id)
    .maybeSingle();
  if (codingProfileError) console.warn("Could not load coding handles.", codingProfileError);
  if (el.codeforcesHandleInput) el.codeforcesHandleInput.value = codingProfile?.codeforces_handle || "";
  if (el.leetcodeUsernameInput) el.leetcodeUsernameInput.value = codingProfile?.leetcode_username || "";
  if (dbProfile && "wallpaper_theme" in dbProfile) {
    personalWallpaperTheme = applyPersonalWallpaperTheme(normalizePersonalWallpaperTheme(dbProfile.wallpaper_theme));
  }
  savedStatus = normalizeProfileStatus(dbProfile?.status_emoji, dbProfile?.status_text);
  draftStatusEmoji = savedStatus.emoji;
  if (el.statusInput) el.statusInput.value = savedStatus.text;
  if (el.statusMessage) el.statusMessage.textContent = "";
  renderProfileStatus();
  void loadCloseFriends();
  renderWallpaperPicker();
  void loadSiteCustomisation(supabase).then((loaded) => {
    if (loaded) siteWallpaperTheme = loaded.wallpaperTheme;
    renderWallpaperPicker();
  }).catch(() => {});
  el.saveMessage.textContent = "";
  refreshPreview();
  scheduleUsernameCheck(true);

  if (dbProfile) {
    writeCachedProfile(session.user.id, dbProfile);
  }

}

function normalizeCodingProfileInput(value, platform) {
  const input = String(value || "").trim();
  if (!input) return { valid: true, handle: "" };

  const isUrl = /^https?:\/\//i.test(input) || /^www\./i.test(input) || /^(?:codeforces\.com|leetcode\.com)\//i.test(input);
  let handle = input;
  if (isUrl) {
    try {
      const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      const segments = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
      if (platform === "codeforces") {
        if (host !== "codeforces.com" || segments.length !== 2 || segments[0].toLowerCase() !== "profile") return { valid: false };
        handle = segments[1];
      } else {
        if (host !== "leetcode.com" || segments.length !== 2 || segments[0].toLowerCase() !== "u") return { valid: false };
        handle = segments[1];
      }
    } catch {
      return { valid: false };
    }
  } else if (/[/:?#\s]/.test(input)) {
    return { valid: false };
  }

  return /^[A-Za-z0-9_.-]{1,40}$/.test(handle)
    ? { valid: true, handle }
    : { valid: false };
}

async function handleSave(event) {
  event.preventDefault();
  if (!currentSession) return;

  const nameCheck = validateDisplayName(draftState.displayName);
  if (!nameCheck.valid) {
    el.displayNameFeedback.textContent = nameCheck.error;
    el.displayNameFeedback.dataset.tone = "error";
    el.displayNameInput.focus();
    return;
  }

  const handleCheck = validateUsername(draftState.username);
  if (!handleCheck.valid) {
    setUsernameStatus("invalid", "Invalid", handleCheck.error, "error");
    el.usernameInput.focus();
    return;
  }

  if (
    usernameState.state === "taken" &&
    usernameState.checkedUsername === handleCheck.normalized
  ) {
    el.usernameInput.focus();
    return;
  }

  const codeforcesInput = normalizeCodingProfileInput(el.codeforcesHandleInput?.value, "codeforces");
  const leetcodeInput = normalizeCodingProfileInput(el.leetcodeUsernameInput?.value, "leetcode");
  if (!codeforcesInput.valid || !leetcodeInput.valid) {
    el.saveMessage.textContent = "Enter a valid handle or the matching platform profile link.";
    el.saveMessage.dataset.tone = "error";
    (!codeforcesInput.valid ? el.codeforcesHandleInput : el.leetcodeUsernameInput)?.focus();
    return;
  }
  const codeforcesHandle = codeforcesInput.handle;
  const leetcodeUsername = leetcodeInput.handle;

  el.saveBtn.disabled = true;
  el.saveBtn.textContent = "Saving...";
  el.saveMessage.textContent = "";
  el.saveMessage.dataset.tone = "neutral";

  try {
    if (handleCheck.normalized !== savedState.username && usernameState.checkedUsername !== handleCheck.normalized) {
      await checkUsernameAvailability(handleCheck.normalized);
      if (usernameState.state === "taken" || usernameState.state === "invalid") {
        el.usernameInput.focus();
        return;
      }
    }

    const finalAvatarUrl = await uploadAvatarIfPending(currentSession.user.id);
    const payload = {
      id: currentSession.user.id,
      email: currentSession.user.email || null,
      display_name: nameCheck.normalized,
      username: handleCheck.normalized,
      avatar_url: finalAvatarUrl || null,
    };

    let { data, error } = await supabase
      .from(TABLES.userProfiles)
      .upsert(payload, { onConflict: "id" })
      .select("id, email, display_name, username, avatar_url, updated_at")
      .single();

    if (error) {
      if (error.code === "23505") {
        setUsernameStatus("taken", "Taken", `@${handleCheck.normalized} was just claimed. Try another.`, "error");
        renderUsernameSuggestions(handleCheck.normalized);
        el.usernameInput.focus();
        return;
      }
      throw error;
    }

    const { error: codingSaveError } = await supabase.from(TABLES.codingProfiles).upsert({
      user_id: currentSession.user.id,
      codeforces_handle: codeforcesHandle || null,
      leetcode_username: leetcodeUsername || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    if (codingSaveError) throw new Error(`Profile saved, but coding handles could not be saved: ${codingSaveError.message}`);

    savedState = {
      displayName: data.display_name || nameCheck.normalized,
      username: normalizeUsername(data.username || handleCheck.normalized),
      avatarUrl: data.avatar_url || "",
    };
    draftState = {
      displayName: savedState.displayName,
      username: savedState.username,
      avatarUrl: savedState.avatarUrl,
      pendingAvatarBlob: null,
      pendingAvatarDataUrl: "",
    };

    el.displayNameInput.value = savedState.displayName;
    el.usernameInput.value = savedState.username;

    writeCachedProfile(currentSession.user.id, data);
    window.dispatchEvent(new CustomEvent("dayboard:profile-updated", { detail: data }));

    refreshPreview();
    scheduleUsernameCheck(true);
    el.saveMessage.textContent = "Profile saved!";
    el.saveMessage.dataset.tone = "success";
  } catch (error) {
    console.error("Profile could not be saved.", error);
    el.saveMessage.textContent = error?.message || "Profile could not be saved. Make sure the latest database migration has been run.";
    el.saveMessage.dataset.tone = "error";
  } finally {
    el.saveBtn.disabled = false;
    el.saveBtn.textContent = "Save profile";
  }
}

// --- Event Wiring ---

wireCropperEvents();

el.googleSignInBtn?.addEventListener("click", async () => {
  el.googleSignInBtn.disabled = true;
  el.gateMessage.textContent = "";
  const returnQuery = safeReturnPath ? `?return=${encodeURIComponent(safeReturnPath)}` : "";
  const { error } = await startGoogleOAuth(supabase, `${SITE_ORIGIN}/profile${returnQuery}`);
  if (error) {
    el.googleSignInBtn.disabled = false;
    el.gateMessage.textContent = error.message || "Google sign-in could not be started.";
  }
});

el.signOutBtn?.addEventListener("click", async () => {
  const { error } = await signOutGoogle(supabase);
  if (error) {
    el.saveMessage.textContent = error.message || "Sign out failed.";
    el.saveMessage.dataset.tone = "error";
    return;
  }
  clearCachedProfile();
  currentSession = null;
  el.authGate.hidden = false;
  el.studio.hidden = true;
});

el.avatarDropzone?.addEventListener("click", () => el.avatarFileInput?.click());
el.avatarDropzone?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    el.avatarFileInput?.click();
  }
});
el.avatarDropzone?.addEventListener("dragover", (event) => {
  event.preventDefault();
  el.avatarDropzone.classList.add("is-dragover");
});
el.avatarDropzone?.addEventListener("dragleave", () => {
  el.avatarDropzone.classList.remove("is-dragover");
});
el.avatarDropzone?.addEventListener("drop", (event) => {
  event.preventDefault();
  el.avatarDropzone.classList.remove("is-dragover");
  const file = event.dataTransfer?.files?.[0];
  if (file) openCropModal(file);
});

el.avatarFileInput?.addEventListener("change", () => {
  const file = el.avatarFileInput.files?.[0];
  if (file) openCropModal(file);
});

el.useGooglePhotoBtn?.addEventListener("click", () => {
  if (!googleAvatarUrl) return;
  draftState.avatarUrl = googleAvatarUrl;
  draftState.pendingAvatarBlob = null;
  draftState.pendingAvatarDataUrl = "";
  refreshPreview();
});

el.removeAvatarBtn?.addEventListener("click", () => {
  draftState.avatarUrl = "";
  draftState.pendingAvatarBlob = null;
  draftState.pendingAvatarDataUrl = "";
  refreshPreview();
});

el.displayNameInput?.addEventListener("input", () => {
  draftState.displayName = el.displayNameInput.value;
  validateNameField();
  refreshPreview();
});

el.usernameInput?.addEventListener("input", () => {
  const cleaned = normalizeUsername(el.usernameInput.value);
  if (el.usernameInput.value !== cleaned && el.usernameInput.value.startsWith("@")) {
    el.usernameInput.value = cleaned;
  }
  draftState.username = el.usernameInput.value;
  refreshPreview();
  scheduleUsernameCheck(false);
});

el.statusInput?.addEventListener("input", () => {
  el.statusCount.textContent =
    `${el.statusInput.value.length} / ${PROFILE_STATUS.maxLength}`;
});

el.saveStatusBtn?.addEventListener("click", () => {
  const next = normalizeProfileStatus(draftStatusEmoji, el.statusInput.value);
  if (!next.emoji && !next.text) {
    el.statusMessage.textContent = PROFILE_STATUS.labels.empty;
    el.statusMessage.dataset.tone = "error";
    el.statusInput.focus();
    return;
  }
  void saveProfileStatus(next);
});

el.clearStatusBtn?.addEventListener("click", () => {
  void saveProfileStatus({ emoji: "", text: "" });
});

el.form?.addEventListener("submit", handleSave);

if (window.location.hash.includes("access_token") || window.location.search.includes("code=")) {
  history.replaceState(null, "", `${window.location.pathname}${safeReturnPath ? `?return=${encodeURIComponent(safeReturnPath)}` : ""}`);
}

const [{ data: { session } }, { data: uploadSetting }, { data: statusSetting }] = await Promise.all([
  supabase.auth.getSession(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileAvatarUploadsEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileStatusEnabled).maybeSingle(),
]);
profileStatusEnabled = statusSetting?.value !== "false";
if (uploadSetting?.value === "false" && el.avatarDropzone) {
  el.avatarDropzone.hidden = true;
  const note = document.querySelector(".profile-section-note");
  if (note) note.textContent = "Custom uploads disabled by admin · Use your Google photo or initials";
}
await loadProfileForSession(session);

supabase.auth.onAuthStateChange((event, nextSession) => {
  if (event === "SIGNED_OUT") {
    clearCachedProfile();
    void loadProfileForSession(null);
  } else if (nextSession && (event === "SIGNED_IN" || event === "TOKEN_REFRESHED")) {
    if (!currentSession || currentSession.user.id !== nextSession.user.id) {
      void loadProfileForSession(nextSession);
    }
  }
});
