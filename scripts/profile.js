import { SITE_ORIGIN, TABLES, WALLPAPER_THEMES, RPCS, BUCKETS, SITE_SETTING_KEYS, TIMEOUTS, PROFILE, PROFILE_STATUS, PEOPLE, HOME } from "./config.js";
import {
  applyPersonalWallpaperTheme,
  cachedPersonalWallpaperTheme,
  cachedSiteWallpaperTheme,
  loadSiteCustomisation,
  normalizePersonalWallpaperTheme,
} from "./site-customisation.js?v=20261226-grouptripsearchgroupplanstatus725";
import { supabase } from "./supabase.js";
import { FEATURE_SECTIONS } from "./site-sections.js";
import { signOutGoogle, startGoogleOAuth } from "./google-auth.js?v=20261226-grouptripsearchgroupplanstatus725";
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
} from "./profile-utils.js?v=20261226-grouptripsearchgroupplanstatus725";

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
  statusPresets: document.querySelector("#profileStatusPresets"),
  statusLabel: document.querySelector("#profileStatusLabel"),
  statusInput: document.querySelector("#profileStatusInput"),
  statusCount: document.querySelector("#profileStatusCount"),
  saveStatusBtn: document.querySelector("#saveStatusBtn"),
  clearStatusBtn: document.querySelector("#clearStatusBtn"),
  copyHandleStatusBtn: document.querySelector("#copyHandleStatusBtn"),
  statusMessage: document.querySelector("#profileStatusMessage"),
  bestsSection: document.querySelector("#profileBestsSection"),
  bestsTitle: document.querySelector("#bestsSectionTitle"),
  bestsNote: document.querySelector("#bestsSectionNote"),
  bestsIntro: document.querySelector("#bestsIntro"),
  bestsToggle: document.querySelector("#profileBestsPublic"),
  bestsToggleLabel: document.querySelector("#bestsToggleLabel"),
  bestsMessage: document.querySelector("#profileBestsMessage"),
  recapSection: document.querySelector("#profileRecapSection"),
  recapTitle: document.querySelector("#recapSectionTitle"),
  recapNote: document.querySelector("#recapSectionNote"),
  recapIntro: document.querySelector("#recapIntro"),
  recapPeriods: document.querySelector("#profileRecapPeriods"),
  recapLines: document.querySelector("#profileRecapLines"),
  recapCopyBtn: document.querySelector("#profileRecapCopyBtn"),
  recapCopyStatus: document.querySelector("#profileRecapCopyStatus"),
  groupSummarySection: document.querySelector("#profileGroupSummarySection"),
  groupSummaryTitle: document.querySelector("#groupSummarySectionTitle"),
  groupSummaryNote: document.querySelector("#groupSummarySectionNote"),
  groupSummaryIntro: document.querySelector("#groupSummaryIntro"),
  groupSummaryLines: document.querySelector("#profileGroupSummaryLines"),
  groupSummaryCopyBtn: document.querySelector("#profileGroupSummaryCopyBtn"),
  groupSummaryCopyStatus: document.querySelector("#profileGroupSummaryCopyStatus"),
  shortcutsSection: document.querySelector("#profileShortcutsSection"),
  shortcutsTitle: document.querySelector("#shortcutsSectionTitle"),
  shortcutsNote: document.querySelector("#shortcutsSectionNote"),
  shortcutsIntro: document.querySelector("#shortcutsIntro"),
  shortcutsLines: document.querySelector("#profileShortcutsLines"),
  shortcutsSearchHint: document.querySelector("#shortcutsSearchHint"),
  shortcutsSearchLabel: document.querySelector("#shortcutsSearchLabel"),
  shortcutsSearch: document.querySelector("#profileShortcutsSearch"),
  shortcutsResults: document.querySelector("#profileShortcutsResults"),
  shortcutsCopyBtn: document.querySelector("#profileShortcutsCopyBtn"),
  shortcutsCopyStatus: document.querySelector("#profileShortcutsCopyStatus"),
  shortcutsCodes: document.querySelector("#profileShortcutsCodes"),
  shortcutsCodesTitle: document.querySelector("#shortcutsCodesTitle"),
  shortcutsCodesIntro: document.querySelector("#shortcutsCodesIntro"),
  shortcutsExportBtn: document.querySelector("#profileShortcutsExportBtn"),
  shortcutsCodesLabel: document.querySelector("#shortcutsCodesLabel"),
  shortcutsCodesInput: document.querySelector("#profileShortcutsCodesInput"),
  shortcutsImportBtn: document.querySelector("#profileShortcutsImportBtn"),
  shortcutsCodesStatus: document.querySelector("#profileShortcutsCodesStatus"),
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
let profileStatusPresetsEnabled = true;
let profileCopyHandleStatusEnabled = true;
let profilePagesEnabled = true;
let profileRecapEnabled = true;
let profileRecapCopyEnabled = true;
let profileGroupSummaryEnabled = true;
let profileGroupSummaryCopyEnabled = true;
let profileShortcutsEnabled = true;
let profileShortcutsCopyEnabled = true;
let profileShortcutsCodesEnabled = true;
let usernameCheckEnabled = true;
const usernameCheckCountedFor = new Set();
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
  const labels = PROFILE.usernameCheck.labels;
  if (!usernameCheckEnabled) {
    usernameCheckSeq += 1;
    usernameState.checkedUsername = "";
    setUsernameStatus("idle", labels.offBadge, labels.off);
    return;
  }
  const seq = ++usernameCheckSeq;
  setUsernameStatus("checking", labels.checkingBadge,
    labels.checking.replace("{username}", normalized));

  const { data, error } = await supabase.rpc(RPCS.checkUsernameAvailable, { candidate: normalized });
  if (seq !== usernameCheckSeq) return;

  if (!error && data && typeof data.available === "boolean") {
    usernameState.checkedUsername = normalized;
    if (!usernameCheckCountedFor.has(normalized)) {
      usernameCheckCountedFor.add(normalized);
      void supabase.rpc(RPCS.recordProfileUsernameCheck);
    }
    if (data.available) {
      setUsernameStatus("available", labels.availableBadge,
        labels.available.replace("{username}", normalized), "success");
      el.usernameSuggestions.hidden = true;
    } else {
      const isFormatError = !validateUsername(normalized).valid;
      setUsernameStatus(
        isFormatError ? "invalid" : "taken",
        isFormatError ? labels.invalidBadge : labels.takenBadge,
        data.reason || labels.notAvailable.replace("{username}", normalized),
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
    setUsernameStatus("idle", labels.skippedBadge, labels.skipped, "neutral");
    return;
  }

  usernameState.checkedUsername = normalized;
  if (fallback.data && fallback.data.length > 0) {
    setUsernameStatus("taken", labels.takenBadge,
      labels.taken.replace("{username}", normalized), "error");
    renderUsernameSuggestions(normalized);
  } else {
    setUsernameStatus("available", labels.availableBadge,
      labels.available.replace("{username}", normalized), "success");
    el.usernameSuggestions.hidden = true;
  }
}

function scheduleUsernameCheck(immediate = false) {
  const labels = PROFILE.usernameCheck.labels;
  window.clearTimeout(usernameCheckTimer);
  const check = validateUsername(draftState.username);

  if (!check.normalized) {
    usernameCheckSeq += 1;
    setUsernameStatus("idle", labels.requiredBadge, labels.hint);
    renderUsernameSuggestions();
    return;
  }

  if (!check.valid) {
    usernameCheckSeq += 1;
    setUsernameStatus("invalid", labels.invalidBadge, check.error, "error");
    el.usernameSuggestions.hidden = true;
    return;
  }

  if (savedState.username && check.normalized === savedState.username) {
    usernameCheckSeq += 1;
    usernameState.checkedUsername = check.normalized;
    setUsernameStatus("available", labels.yoursBadge,
      labels.yours.replace("{username}", check.normalized), "success");
    el.usernameSuggestions.hidden = true;
    return;
  }

  if (!usernameCheckEnabled) {
    usernameCheckSeq += 1;
    usernameState.checkedUsername = "";
    setUsernameStatus("idle", labels.offBadge, labels.off);
    el.usernameSuggestions.hidden = true;
    return;
  }
  if (immediate) {
    void checkUsernameAvailability(check.normalized);
    return;
  }

  setUsernameStatus("checking", labels.checkingBadge,
    labels.checking.replace("{username}", check.normalized));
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
  if (el.copyHandleStatusBtn) {
    el.copyHandleStatusBtn.hidden = !profileCopyHandleStatusEnabled;
    el.copyHandleStatusBtn.textContent =
      PROFILE_STATUS.copy?.buttonLabel ?? "";
  }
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
  // Quick status presets (PROFILE_STATUS.presets): plain text on
  // your own Profile only; a tap fills the box, Save still decides.
  if (el.statusPresets) {
    const presets = PROFILE_STATUS.presets ?? {};
    el.statusPresets.hidden = !profileStatusPresetsEnabled;
    el.statusPresets.setAttribute("aria-label", presets.label ?? "");
    if (profileStatusPresetsEnabled) {
      const label = document.createElement("span");
      label.className = "profile-status-presets-label";
      label.textContent = presets.label ?? "";
      el.statusPresets.replaceChildren(label,
        ...(presets.items ?? []).map((item) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "profile-status-preset";
          button.textContent = item;
          button.setAttribute("aria-pressed",
            String(el.statusInput.value.trim() === item));
          button.addEventListener("click", () => {
            el.statusInput.value = item;
            el.statusCount.textContent =
              `${item.length} / ${PROFILE_STATUS.maxLength}`;
            if (RPCS.recordProfileStatusPreset)
              void supabase.rpc(RPCS.recordProfileStatusPreset)
                .then(() => {}, () => {});
            renderProfileStatus();
          });
          return button;
        }));
    }
  }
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

// Owner privacy toggle for Jam/Games bests on the plain People
// profile (PEOPLE.profilePages). Off by default; server enforces.
function renderProfileBests(publicValue) {
  const labels = PEOPLE.profilePages;
  if (!el.bestsSection) return;
  el.bestsSection.hidden = !profilePagesEnabled;
  if (!profilePagesEnabled) return;
  el.bestsTitle.textContent = labels.ownToggleTitle;
  el.bestsNote.textContent = labels.ownToggleNote;
  el.bestsIntro.textContent = labels.ownToggleIntro;
  el.bestsToggleLabel.textContent = labels.ownToggleLabel;
  if (typeof publicValue === "boolean") el.bestsToggle.checked = publicValue;
}


// Personal recap (PROFILE.recap): own semester / year /
// all-time activity as plain lines, own Profile only.
const recapState = { period: PROFILE.recap?.defaultPeriod ?? "semester",
  data: null, loading: false, failed: false, seq: 0 };
// Pure line builder (unit-tested by extraction).
function buildRecapLines(data, copy) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value)), text ?? "");
  const amount = (value) => Math.abs(Number(value) || 0)
    .toLocaleString("en-IN",
      { maximumFractionDigits: Number(value) % 1 ? 2 : 0 });
  const lines = [];
  if (data.startDate && data.endDate) {
    const fmt = (iso) => new Date(`${iso}T00:00:00Z`)
      .toLocaleDateString("en-IN", { timeZone: "UTC",
        day: "numeric", month: "short", year: "numeric" });
    lines.push(fill(copy.rangeLine,
      { start: fmt(data.startDate), end: fmt(data.endDate) }));
  } else {
    lines.push(copy.allRange);
  }
  const body = [];
  if (data.jam) {
    body.push(fill(copy.jamLine, data.jam));
    if (data.jam.topSong && Number(data.jam.topSongCount) > 0)
      body.push(fill(copy.jamTopLine,
        { song: data.jam.topSong, count: data.jam.topSongCount }));
  }
  if (data.games) body.push(fill(copy.gamesLine, data.games));
  if (data.coding) body.push(fill(copy.codingLine, data.coding));
  if (data.study) body.push(fill(copy.studyLine, data.study));
  if (data.split) body.push(fill(copy.splitLine, {
    count: data.split.count, paid: amount(data.split.paid),
    received: amount(data.split.received) }));
  if (data.clubs) body.push(fill(copy.clubsLine, data.clubs));
  if (data.messages) body.push(fill(copy.messagesLine, data.messages));
  const active = [data.jam?.plays, data.games?.plays,
    data.coding?.problems, data.study?.sessions,
    data.split?.count, data.clubs?.entries,
    data.messages?.sent].some((n) => Number(n) > 0);
  return [...lines, ...(active ? body : [copy.emptyLine])];
}
function renderProfileRecap() {
  const copy = PROFILE.recap;
  if (!el.recapSection || !copy) return;
  el.recapSection.hidden = !profileRecapEnabled;
  if (!profileRecapEnabled) return;
  el.recapTitle.textContent = copy.title;
  el.recapNote.textContent = copy.note;
  el.recapIntro.textContent = copy.intro;
  el.recapPeriods.setAttribute("aria-label", copy.title);
  el.recapPeriods.replaceChildren(...copy.periods.map((period) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "profile-status-preset";
    button.textContent = period.label;
    button.setAttribute("aria-pressed",
      String(recapState.period === period.id));
    button.addEventListener("click", () => {
      if (recapState.period === period.id) return;
      recapState.period = period.id;
      void loadProfileRecap();
    });
    return button;
  }));
  if (el.recapCopyBtn) {
    el.recapCopyBtn.hidden = !(profileRecapCopyEnabled
      && copy.copy && recapState.data && !recapState.loading
      && !recapState.failed);
    el.recapCopyBtn.textContent = copy.copy?.buttonLabel ?? "";
  }
  const lines = recapState.loading && !recapState.data
    ? [copy.loading]
    : recapState.failed ? [copy.failed]
    : recapState.data ? buildRecapLines(recapState.data, copy)
    : [copy.loading];
  el.recapLines.replaceChildren(...lines.map((line) => {
    const p = document.createElement("p");
    p.className = "field-feedback";
    p.textContent = line;
    return p;
  }));
}
async function loadProfileRecap() {
  if (!currentSession || !profileRecapEnabled) {
    renderProfileRecap();
    return;
  }
  const seq = ++recapState.seq;
  recapState.loading = true;
  recapState.failed = false;
  renderProfileRecap();
  const { data, error } = await supabase.rpc(RPCS.myProfileRecap,
    { p_period: recapState.period });
  if (seq !== recapState.seq) return;
  recapState.loading = false;
  if (error || !data || data.enabled === false) {
    if (data?.enabled === false) profileRecapEnabled = false;
    else recapState.failed = true;
    renderProfileRecap();
    return;
  }
  recapState.data = data;
  renderProfileRecap();
  const rows = buildRecapLines(data, PROFILE.recap).length;
  void supabase.rpc(RPCS.recordProfileRecapView,
    { p_period: recapState.period, p_rows: rows })
    .then(() => {}, () => {});
}

// Copy recap (PROFILE.recap.copy): selected period's lines to
// the clipboard only, no link; count-only record.
el.recapCopyBtn?.addEventListener("click", async () => {
  const copy = PROFILE.recap?.copy;
  if (!copy || !recapState.data || !profileRecapCopyEnabled) return;
  const period = PROFILE.recap.periods
    .find((item) => item.id === recapState.period);
  const lines = buildRecapLines(recapState.data, PROFILE.recap);
  const text = [copy.heading.replace("{period}",
    period?.label ?? recapState.period), ...lines].join("\n");
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (el.recapCopyStatus) el.recapCopyStatus.textContent = copy.failed;
    return;
  }
  if (el.recapCopyStatus) el.recapCopyStatus.textContent = copy.copied;
  void supabase.rpc(RPCS.recordProfileRecapCopy,
    { p_period: recapState.period, p_lines: lines.length })
    .then(() => {}, () => {});
});

// Group plans recap (PROFILE.groupSummary): own active
// group plans, clubs joined, next upcoming and own
// contribution/session totals as plain lines linking to
// each section; kind labels/links from HOME.groupPlans.
const groupSummaryState = { data: null, loading: false,
  failed: false, seq: 0, counted: false };
// Pure line builder (unit-tested by extraction).
function buildGroupSummaryLines(data, copy, kinds) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`,
      String(value)), text ?? "");
  const amount = (value) => Math.abs(Number(value) || 0)
    .toLocaleString("en-IN",
      { maximumFractionDigits: Number(value) % 1 ? 2 : 0 });
  const active = Number(data.active) || 0;
  const contributions = data.contributions ?? {};
  const sessions = data.sessions ?? {};
  if (!active && !(Number(contributions.count) > 0)
      && !(Number(sessions.logs) > 0))
    return [{ text: copy.emptyLine }];
  const lines = [
    { text: fill(copy.activeLine, { count: active }) },
    { text: fill(copy.clubsLine,
      { count: Number(data.clubs) || 0 }) },
  ];
  if (data.next) {
    const kind = kinds?.[data.next.kind] ?? {};
    const when = [data.next.date, data.next.time]
      .filter(Boolean).join(" ");
    const parts = [fill(copy.nextLine, {
      label: kind.label ?? data.next.kind ?? "",
      title: data.next.title || kind.label
        || data.next.kind || "" })];
    if (when) parts.push(when);
    if (data.next.subtitle) parts.push(data.next.subtitle);
    lines.push({ text: parts.join(" \u00b7 "),
      href: kind.href ?? "/" });
  } else {
    lines.push({ text: copy.nextEmptyLine });
  }
  lines.push({ text: fill(copy.contributionsLine, {
    amount: amount(contributions.amount),
    count: Number(contributions.count) || 0 }) });
  lines.push({ text: fill(copy.sessionsLine, {
    logs: Number(sessions.logs) || 0,
    listeningMinutes: Number(sessions.listeningMinutes) || 0,
    revisionMinutes: Number(sessions.revisionMinutes) || 0,
    problems: Number(sessions.problems) || 0,
    plays: Number(sessions.plays) || 0 }) });
  const byKind = Array.isArray(data.byKind) ? data.byKind : [];
  Object.keys(kinds ?? {}).forEach((kindId) => {
    const row = byKind.find((item) => item.kind === kindId);
    if (!row || !(Number(row.count) > 0)) return;
    lines.push({ text: fill(copy.kindLine, {
      label: kinds[kindId].label, count: Number(row.count) }),
      href: kinds[kindId].href });
  });
  return lines;
}
function renderProfileGroupSummary() {
  const copy = PROFILE.groupSummary;
  if (!el.groupSummarySection || !copy) return;
  el.groupSummarySection.hidden = !profileGroupSummaryEnabled;
  if (!profileGroupSummaryEnabled) return;
  el.groupSummaryTitle.textContent = copy.title;
  el.groupSummaryNote.textContent = copy.note;
  el.groupSummaryIntro.textContent = copy.intro;
  if (el.groupSummaryCopyBtn) {
    el.groupSummaryCopyBtn.hidden =
      !(profileGroupSummaryCopyEnabled && copy.copy
        && groupSummaryState.data && !groupSummaryState.loading
        && !groupSummaryState.failed
        && groupSummaryState.data.copyEnabled !== false);
    el.groupSummaryCopyBtn.textContent =
      copy.copy?.buttonLabel ?? "";
  }
  const lines = groupSummaryState.loading
      && !groupSummaryState.data
    ? [{ text: copy.loading }]
    : groupSummaryState.failed ? [{ text: copy.failed }]
    : groupSummaryState.data
      ? buildGroupSummaryLines(groupSummaryState.data, copy,
          HOME.groupPlans?.kinds)
      : [{ text: copy.loading }];
  el.groupSummaryLines.replaceChildren(...lines.map((line) => {
    const p = document.createElement("p");
    p.className = "field-feedback";
    if (line.href) {
      const link = document.createElement("a");
      link.href = line.href;
      link.textContent = line.text;
      p.append(link);
    } else {
      p.textContent = line.text;
    }
    return p;
  }));
}
async function loadProfileGroupSummary() {
  if (!currentSession || !profileGroupSummaryEnabled) {
    renderProfileGroupSummary();
    return;
  }
  const seq = ++groupSummaryState.seq;
  groupSummaryState.loading = true;
  groupSummaryState.failed = false;
  renderProfileGroupSummary();
  const { data, error } = await supabase.rpc(
    RPCS.myProfileGroupSummary,
    { p_count_view: !groupSummaryState.counted });
  if (seq !== groupSummaryState.seq) return;
  groupSummaryState.loading = false;
  if (error || !data || data.enabled === false) {
    if (data?.enabled === false)
      profileGroupSummaryEnabled = false;
    else if (!groupSummaryState.data)
      groupSummaryState.failed = true;
    renderProfileGroupSummary();
    return;
  }
  groupSummaryState.counted = true;
  groupSummaryState.data = data;
  renderProfileGroupSummary();
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && currentSession
      && profileGroupSummaryEnabled)
    void loadProfileGroupSummary();
});

// Copy group summary (PROFILE.groupSummary.copy): the
// lines on screen to the clipboard only, no link;
// count-only record from the real summary.
el.groupSummaryCopyBtn?.addEventListener("click", async () => {
  const copy = PROFILE.groupSummary?.copy;
  if (!copy || !groupSummaryState.data
      || !profileGroupSummaryCopyEnabled) return;
  const lines = buildGroupSummaryLines(groupSummaryState.data,
    PROFILE.groupSummary, HOME.groupPlans?.kinds);
  const text = [copy.heading,
    ...lines.map((line) => line.text)].join("\n");
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (el.groupSummaryCopyStatus)
      el.groupSummaryCopyStatus.textContent = copy.failed;
    return;
  }
  if (el.groupSummaryCopyStatus)
    el.groupSummaryCopyStatus.textContent = copy.copied;
  void supabase.rpc(RPCS.recordProfileGroupSummaryCopy)
    .then(() => {}, () => {});
});

// Feature shortcuts manager (PROFILE.shortcutsManager,
// v568 BIG): reorder/unpin pinned features, add from a
// directory search over the central registry, recent list.
// Copy my shortcuts (v568 SMALL) copies pinned + recent
// lines clipboard-only. Own data only.
const shortcutsState = { data: null, loading: false,
  failed: false, seq: 0, counted: false, query: "",
  status: "", signature: "", lastSearch: "",
  codesStatus: "", importing: false };
let shortcutsSearchTimer = null;
// Pure row resolve (unit-tested by extraction).
function resolveManagerRows(rows, sections) {
  const byIdMap = new Map(sections.map((s) => [s.id, s]));
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const section = byIdMap.get(row?.section);
      if (!section || !section.features.includes(row?.feature))
        return null;
      return { section: section.id, feature: row.feature,
        label: section.label, path: section.path,
        visibilityKey: section.visibilityKey };
    }).filter(Boolean);
}
// Pure directory search (unit-tested by extraction): query
// matches feature or section label; empty query shows none.
function filterManagerDirectory(sections, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return [];
  const out = [];
  for (const section of sections) {
    const sectionHit = section.label.toLowerCase().includes(q);
    for (const feature of section.features) {
      if (sectionHit || feature.toLowerCase().includes(q))
        out.push({ section: section.id, feature,
          label: section.label, path: section.path,
          visibilityKey: section.visibilityKey });
    }
  }
  return out;
}
// Pure copy text (unit-tested by extraction).
function buildManagerCopyText(pinned, recent, copy) {
  const line = (row) => copy.line
    .replace("{feature}", row.feature)
    .replace("{section}", row.label);
  const parts = [copy.heading];
  if (pinned.length)
    parts.push(copy.pinnedHeading, ...pinned.map(line));
  if (recent.length)
    parts.push(copy.recentHeading, ...recent.map(line));
  return parts.join("\n");
}
// Pure shortcut codes text (unit-tested by extraction):
// heading plus one "section :: feature" code per pin.
function buildShortcutCodesText(pinned, codes) {
  return [codes.heading, ...pinned.map((row) => codes.line
    .replace("{section}", row.section)
    .replace("{feature}", row.feature))].join("\n");
}
// Pure shortcut codes parse (unit-tested by extraction):
// valid registry codes in pasted order, deduped; every
// other non-empty, non-heading line counts as skipped.
function parseShortcutCodesText(text, sections, codes) {
  const byIdMap = new Map(sections.map((s) => [s.id, s]));
  const rows = [];
  const seen = new Set();
  let skipped = 0;
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.trim().replace(/^-\s+/, "");
    if (!line || line === codes.heading) continue;
    const at = line.indexOf(codes.separator);
    const section = at > 0
      ? byIdMap.get(line.slice(0, at).trim()) : null;
    const feature = at > 0
      ? line.slice(at + codes.separator.length).trim() : "";
    const key = section ? `${section.id}|${feature}` : "";
    if (!section || !section.features.includes(feature)
        || seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    rows.push({ section: section.id, feature });
  }
  return { rows, skipped };
}
function managerRows() {
  const copy = PROFILE.shortcutsManager;
  const pinned = resolveManagerRows(
    shortcutsState.data?.pinned, FEATURE_SECTIONS);
  const pinnedKeys = new Set(pinned.map(
    (row) => `${row.section}|${row.feature}`));
  const recent = resolveManagerRows(
    shortcutsState.data?.recent, FEATURE_SECTIONS)
    .filter((row) => !pinnedKeys.has(
      `${row.section}|${row.feature}`))
    .slice(0, copy.recentLimit);
  return { pinned, recent, pinnedKeys };
}
async function managerAction(rpc, args) {
  const { data, error } = await supabase.rpc(rpc, args);
  if (error || data?.ok === false) {
    shortcutsState.status =
      PROFILE.shortcutsManager.actionFailed;
  } else {
    shortcutsState.status = "";
  }
  shortcutsState.signature = "";
  void loadProfileShortcuts();
}
function renderProfileShortcuts() {
  const copy = PROFILE.shortcutsManager;
  if (!el.shortcutsSection || !copy) return;
  el.shortcutsSection.hidden = !profileShortcutsEnabled;
  if (!profileShortcutsEnabled) return;
  el.shortcutsTitle.textContent = copy.title;
  el.shortcutsNote.textContent = copy.note;
  el.shortcutsIntro.textContent = copy.intro;
  el.shortcutsSearchLabel.textContent = copy.searchLabel;
  el.shortcutsSearch.placeholder = copy.searchPlaceholder;
  el.shortcutsSearchHint.textContent = copy.addTitle
    + " \u00b7 " + copy.searchHint;
  const { pinned, recent, pinnedKeys } = managerRows();
  // Shortcut codes box (v569 SMALL): static nodes so a
  // pasted import survives re-renders; labels from config.
  const codes = copy.exportImport;
  const codesOn = Boolean(codes && profileShortcutsCodesEnabled
    && shortcutsState.data && !shortcutsState.loading
    && !shortcutsState.failed
    && shortcutsState.data.exportImportEnabled !== false);
  if (el.shortcutsCodes) {
    el.shortcutsCodes.hidden = !codesOn;
    if (codesOn) {
      el.shortcutsCodesTitle.textContent = codes.title;
      el.shortcutsCodesIntro.textContent = codes.intro;
      el.shortcutsCodesLabel.textContent = codes.importLabel;
      el.shortcutsCodesInput.placeholder =
        codes.importPlaceholder;
      el.shortcutsCodesInput.rows = codes.importRows;
      el.shortcutsExportBtn.hidden = !pinned.length;
      el.shortcutsExportBtn.textContent = codes.exportButton;
      el.shortcutsImportBtn.textContent =
        shortcutsState.importing
          ? codes.importing : codes.importButton;
      el.shortcutsImportBtn.disabled =
        shortcutsState.importing;
      el.shortcutsCodesStatus.textContent =
        shortcutsState.codesStatus;
    }
  }
  const signature = JSON.stringify([pinned, recent,
    shortcutsState.query, shortcutsState.status,
    shortcutsState.loading, shortcutsState.failed,
    Boolean(shortcutsState.data),
    shortcutsState.data?.copyEnabled, codesOn]);
  if (signature === shortcutsState.signature) return;
  shortcutsState.signature = signature;
  const plainBtn = (label, onClick, disabled) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "profile-status-preset";
    button.textContent = label;
    button.disabled = Boolean(disabled);
    button.addEventListener("click", onClick);
    return button;
  };
  const lineNode = (row, buttons) => {
    const p = document.createElement("p");
    p.className = "field-feedback";
    if (row.visibilityKey) p.dataset.feature = row.visibilityKey;
    const link = document.createElement("a");
    link.href = row.path;
    link.textContent = copy.line
      .replace("{feature}", row.feature)
      .replace("{section}", row.label);
    link.addEventListener("click", () => {
      void supabase.rpc(RPCS.recordFeatureShortcutOpen,
        { p_section: row.section, p_feature: row.feature })
        .then(() => {}, () => {});
    });
    p.append(link);
    buttons.forEach((button) => p.append(" ", button));
    return p;
  };
  const heading = (text) => {
    const p = document.createElement("p");
    p.className = "field-feedback";
    const strong = document.createElement("strong");
    strong.textContent = text;
    p.append(strong);
    return p;
  };
  const textLine = (text) => {
    const p = document.createElement("p");
    p.className = "field-feedback";
    p.textContent = text;
    return p;
  };
  const nodes = [];
  if (shortcutsState.loading && !shortcutsState.data) {
    nodes.push(textLine(copy.loading));
  } else if (shortcutsState.failed && !shortcutsState.data) {
    nodes.push(textLine(copy.failed));
  } else if (shortcutsState.data) {
    nodes.push(heading(copy.pinnedTitle));
    if (pinned.length) {
      pinned.forEach((row, index) => {
        nodes.push(lineNode(row, [
          plainBtn(copy.moveUp, () => void managerAction(
            RPCS.moveFeatureShortcutPin,
            { p_section: row.section, p_feature: row.feature,
              p_direction: -1 }), index === 0),
          plainBtn(copy.moveDown, () => void managerAction(
            RPCS.moveFeatureShortcutPin,
            { p_section: row.section, p_feature: row.feature,
              p_direction: 1 }), index === pinned.length - 1),
          plainBtn(copy.unpin, () => void managerAction(
            RPCS.setFeatureShortcutPin,
            { p_section: row.section, p_feature: row.feature,
              p_pinned: false })),
        ]));
      });
    } else {
      nodes.push(textLine(copy.empty));
    }
    nodes.push(heading(copy.recentTitle));
    if (recent.length) {
      recent.forEach((row) => {
        nodes.push(lineNode(row, [
          plainBtn(copy.pin, () => void managerAction(
            RPCS.setFeatureShortcutPin,
            { p_section: row.section, p_feature: row.feature,
              p_pinned: true })),
        ]));
      });
    } else {
      nodes.push(textLine(copy.recentEmpty));
    }
    if (shortcutsState.status)
      nodes.push(textLine(shortcutsState.status));
  } else {
    nodes.push(textLine(copy.loading));
  }
  el.shortcutsLines.replaceChildren(...nodes);
  // Directory search results (all matches, no cap).
  const results = shortcutsState.data
    ? filterManagerDirectory(FEATURE_SECTIONS,
        shortcutsState.query) : [];
  const resultNodes = shortcutsState.query.trim()
    ? (results.length
      ? results.map((row) => lineNode(row, [
          plainBtn(
            pinnedKeys.has(`${row.section}|${row.feature}`)
              ? copy.pinned : copy.pin,
            () => void managerAction(
              RPCS.setFeatureShortcutPin,
              { p_section: row.section,
                p_feature: row.feature, p_pinned: true }),
            pinnedKeys.has(`${row.section}|${row.feature}`)),
        ]))
      : [textLine(copy.searchEmpty)])
    : [];
  el.shortcutsResults.replaceChildren(...resultNodes);
  if (el.shortcutsCopyBtn) {
    el.shortcutsCopyBtn.hidden =
      !(profileShortcutsCopyEnabled && copy.copy
        && shortcutsState.data && !shortcutsState.loading
        && !shortcutsState.failed
        && shortcutsState.data.copyEnabled !== false
        && (pinned.length || recent.length));
    el.shortcutsCopyBtn.textContent =
      copy.copy?.buttonLabel ?? "";
  }
}
async function loadProfileShortcuts() {
  if (!currentSession || !profileShortcutsEnabled) {
    renderProfileShortcuts();
    return;
  }
  const seq = ++shortcutsState.seq;
  shortcutsState.loading = true;
  shortcutsState.failed = false;
  renderProfileShortcuts();
  const { data, error } = await supabase.rpc(
    RPCS.myProfileShortcutsManager,
    { p_count_view: !shortcutsState.counted });
  if (seq !== shortcutsState.seq) return;
  shortcutsState.loading = false;
  if (error || !data || data.enabled === false) {
    if (data?.enabled === false)
      profileShortcutsEnabled = false;
    else if (!shortcutsState.data)
      shortcutsState.failed = true;
    renderProfileShortcuts();
    return;
  }
  shortcutsState.counted = true;
  shortcutsState.data = data;
  renderProfileShortcuts();
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && currentSession
      && profileShortcutsEnabled)
    void loadProfileShortcuts();
});
el.shortcutsSearch?.addEventListener("input", (event) => {
  shortcutsState.query = event.target.value;
  renderProfileShortcuts();
  window.clearTimeout(shortcutsSearchTimer);
  shortcutsSearchTimer = window.setTimeout(() => {
    const q = shortcutsState.query.trim().toLowerCase();
    if (!q || q === shortcutsState.lastSearch) return;
    shortcutsState.lastSearch = q;
    void supabase.rpc(RPCS.recordProfileShortcutsSearch)
      .then(() => {}, () => {});
  }, PROFILE.shortcutsManager.searchDebounceMs);
});
// Copy my shortcuts (PROFILE.shortcutsManager.copy):
// pinned + recent lines, clipboard only, count-only.
el.shortcutsCopyBtn?.addEventListener("click", async () => {
  const copy = PROFILE.shortcutsManager?.copy;
  if (!copy || !shortcutsState.data
      || !profileShortcutsCopyEnabled) return;
  const { pinned, recent } = managerRows();
  if (!pinned.length && !recent.length) return;
  const text = buildManagerCopyText(pinned, recent, copy);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (el.shortcutsCopyStatus)
      el.shortcutsCopyStatus.textContent = copy.failed;
    return;
  }
  if (el.shortcutsCopyStatus)
    el.shortcutsCopyStatus.textContent = copy.copied;
  void supabase.rpc(RPCS.recordProfileShortcutsCopy,
    { p_lines: text.split("\n").length,
      p_features: pinned.length + recent.length })
    .then(() => {}, () => {});
});

// Shortcut codes export (PROFILE.shortcutsManager
// .exportImport): own pinned codes, clipboard only,
// count-only. Import pins pasted codes for yourself.
el.shortcutsExportBtn?.addEventListener("click", async () => {
  const codes = PROFILE.shortcutsManager?.exportImport;
  if (!codes || !shortcutsState.data
      || !profileShortcutsCodesEnabled) return;
  const { pinned } = managerRows();
  if (!pinned.length) return;
  const text = buildShortcutCodesText(pinned, codes);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    shortcutsState.codesStatus = codes.exportFailed;
    renderProfileShortcuts();
    return;
  }
  shortcutsState.codesStatus = codes.exported;
  renderProfileShortcuts();
  void supabase.rpc(RPCS.recordProfileShortcutsExport,
    { p_lines: text.split("\n").length,
      p_features: pinned.length })
    .then(() => {}, () => {});
});
el.shortcutsImportBtn?.addEventListener("click", async () => {
  const codes = PROFILE.shortcutsManager?.exportImport;
  if (!codes || !shortcutsState.data
      || !profileShortcutsCodesEnabled
      || shortcutsState.importing) return;
  const { rows, skipped } = parseShortcutCodesText(
    el.shortcutsCodesInput?.value, FEATURE_SECTIONS, codes);
  if (!rows.length) {
    shortcutsState.codesStatus = codes.importEmpty;
    renderProfileShortcuts();
    return;
  }
  shortcutsState.importing = true;
  shortcutsState.codesStatus = codes.importing;
  renderProfileShortcuts();
  const { data, error } = await supabase.rpc(
    RPCS.importProfileShortcuts,
    { p_rows: rows, p_skipped: skipped });
  shortcutsState.importing = false;
  if (error || !data || data.ok === false) {
    shortcutsState.codesStatus = codes.importFailed;
    renderProfileShortcuts();
    return;
  }
  shortcutsState.codesStatus = codes.importedLine
    .replace("{imported}", data.imported ?? 0)
    .replace("{skipped}", data.skipped ?? skipped);
  if (el.shortcutsCodesInput) el.shortcutsCodesInput.value = "";
  shortcutsState.signature = "";
  void loadProfileShortcuts();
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
    "id, email, display_name, username, avatar_url, is_discoverable, wallpaper_theme, status_emoji, status_text, profile_bests_public, updated_at",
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
  renderProfileBests(Boolean(dbProfile?.profile_bests_public));
  void loadProfileRecap();
  void loadProfileGroupSummary();
  void loadProfileShortcuts();
  if (el.bestsMessage) el.bestsMessage.textContent = "";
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
    setUsernameStatus("invalid", PROFILE.usernameCheck.labels.invalidBadge, handleCheck.error, "error");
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
        setUsernameStatus("taken", PROFILE.usernameCheck.labels.takenBadge,
          PROFILE.usernameCheck.labels.justClaimed.replace("{username}", handleCheck.normalized), "error");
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
  el.statusPresets?.querySelectorAll(".profile-status-preset")
    .forEach((button) => button.setAttribute("aria-pressed",
      String(el.statusInput.value.trim() === button.textContent)));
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

el.bestsToggle?.addEventListener("change", async () => {
  const labels = PEOPLE.profilePages;
  const next = el.bestsToggle.checked;
  el.bestsToggle.disabled = true;
  const { error } = await supabase.rpc(RPCS.setMyProfileBestsPublic, { p_public: next });
  el.bestsToggle.disabled = false;
  if (error) {
    el.bestsToggle.checked = !next;
    el.bestsMessage.textContent = labels.ownSaveFailed;
    el.bestsMessage.dataset.tone = "error";
    return;
  }
  el.bestsMessage.textContent = next ? labels.ownOn : labels.ownOff;
  el.bestsMessage.dataset.tone = "success";
});

el.clearStatusBtn?.addEventListener("click", () => {
  void saveProfileStatus({ emoji: "", text: "" });
});

// Copy @username + status (PROFILE_STATUS.copy): saved handle and
// saved status to the clipboard only, no link; count-only record.
el.copyHandleStatusBtn?.addEventListener("click", async () => {
  const copy = PROFILE_STATUS.copy ?? {};
  const username = normalizeUsername(savedState.username);
  if (!username) {
    el.statusMessage.textContent = copy.noUsername ?? "";
    el.statusMessage.dataset.tone = "error";
    return;
  }
  const status = profileStatusLabel({
    status_emoji: savedStatus.emoji, status_text: savedStatus.text });
  const text = status
    ? (copy.statusLine ?? "@{username} \u00b7 {status}")
      .replace("{username}", username).replace("{status}", status)
    : (copy.line ?? "@{username}").replace("{username}", username);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    el.statusMessage.textContent = copy.failed ?? "";
    el.statusMessage.dataset.tone = "error";
    return;
  }
  el.statusMessage.textContent = copy.copied ?? "";
  el.statusMessage.dataset.tone = "success";
  if (RPCS.recordProfileCopyHandleStatus)
    void supabase.rpc(RPCS.recordProfileCopyHandleStatus)
      .then(() => {}, () => {});
});

el.form?.addEventListener("submit", handleSave);

if (window.location.hash.includes("access_token") || window.location.search.includes("code=")) {
  history.replaceState(null, "", `${window.location.pathname}${safeReturnPath ? `?return=${encodeURIComponent(safeReturnPath)}` : ""}`);
}

const [{ data: { session } }, { data: uploadSetting }, { data: statusSetting }, { data: statusPresetsSetting }, { data: profilePagesSetting }, { data: usernameCheckSetting }, { data: copyHandleStatusSetting }, { data: recapSetting }, { data: recapCopySetting }, { data: groupSummarySetting }, { data: groupSummaryCopySetting }, { data: shortcutsSetting }, { data: shortcutsCopySetting }, { data: shortcutsCodesSetting }] = await Promise.all([
  supabase.auth.getSession(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileAvatarUploadsEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileStatusEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileStatusPresetsEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.peopleProfilePagesEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileUsernameCheckEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileCopyHandleStatusEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileRecapEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileRecapCopyEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileGroupSummaryEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileGroupSummaryCopyEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileShortcutsManagerEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileShortcutsCopyEnabled).maybeSingle(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.profileShortcutsExportImportEnabled).maybeSingle(),
]);
profileStatusEnabled = statusSetting?.value !== "false";
profileStatusPresetsEnabled = statusPresetsSetting?.value !== "false";
profilePagesEnabled = profilePagesSetting?.value !== "false";
usernameCheckEnabled = usernameCheckSetting?.value !== "false";
profileCopyHandleStatusEnabled = copyHandleStatusSetting?.value !== "false";
profileRecapEnabled = recapSetting?.value !== "false";
profileRecapCopyEnabled = recapCopySetting?.value !== "false";
profileGroupSummaryEnabled = groupSummarySetting?.value !== "false";
profileGroupSummaryCopyEnabled = groupSummaryCopySetting?.value !== "false";
profileShortcutsEnabled = shortcutsSetting?.value !== "false";
profileShortcutsCopyEnabled = shortcutsCopySetting?.value !== "false";
profileShortcutsCodesEnabled = shortcutsCodesSetting?.value !== "false";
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
