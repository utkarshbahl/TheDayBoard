import { EXTERNAL_URLS, TIMEOUTS, firebaseConfig, TABLES, SITE_SETTING_KEYS, RPCS, LAUNDRY_SHARE } from "./config.js";
const readyNumber = document.getElementById("readyNumber");
const rangeText = document.getElementById("rangeText");
const updatedTime = document.getElementById("updatedTime");
const dashboardToken = document.getElementById("dashboardToken");
const tokenCard = document.getElementById("tokenCard");
let latestUpdatedAt;
let latestReadyToken = null;
let shareEnabled = true;
const shareButton = document.getElementById("laundryShareStatus");

function formatUpdatedTime(timestamp) {
  const minutes = Math.floor((Date.now() - timestamp.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;

  return timestamp.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Pure text builder (unit-tested by extraction): ready token, the
// last-updated label when known, then the live-status link. Only
// called with a real numeric token, never a loading placeholder.
function buildLaundryShareText(token, updatedLabel, url) {
  const lines = [LAUNDRY_SHARE.heading.replace(
    "{token}", String(token).padStart(LAUNDRY_SHARE.tokenPad, "0"))];
  if (updatedLabel) {
    lines.push("", LAUNDRY_SHARE.updatedLine.replace("{time}", updatedLabel));
  }
  lines.push("", LAUNDRY_SHARE.footer.replace("{url}", url));
  return lines.join("\n");
}

function syncShareButton() {
  if (!shareButton) return;
  shareButton.textContent = LAUNDRY_SHARE.buttonLabel;
  shareButton.hidden = !shareEnabled || latestReadyToken === null;
}

async function loadShareSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", SITE_SETTING_KEYS.laundryShareEnabled)
      .maybeSingle();
    if (!error) shareEnabled = data?.value !== "false";
  } catch (error) {
    console.warn("Laundry share setting could not be loaded.", error);
  }
  syncShareButton();
}

shareButton?.addEventListener("click", async () => {
  if (!shareEnabled || latestReadyToken === null) return;
  const url = `${window.location.origin}${LAUNDRY_SHARE.path}`;
  const updatedLabel = latestUpdatedAt ? formatUpdatedTime(latestUpdatedAt) : "";
  const text = buildLaundryShareText(latestReadyToken, updatedLabel, url);
  const showFeedback = (label) => {
    shareButton.textContent = label;
    setTimeout(syncShareButton, LAUNDRY_SHARE.feedbackMs);
  };
  const recordShare = () => {
    // Count only (no personal data); fire-and-forget on a real share/copy.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordLaundryShare))
      .catch(() => {});
  };
  try {
    if (navigator.share) {
      await navigator.share({ title: LAUNDRY_SHARE.title, text });
      showFeedback(LAUNDRY_SHARE.sharedLabel);
    } else {
      await navigator.clipboard.writeText(text);
      showFeedback(LAUNDRY_SHARE.copiedLabel);
    }
    recordShare();
  } catch (error) {
    // Dismissing the share sheet is not a failure and is not counted.
    if (error?.name !== "AbortError") showFeedback(LAUNDRY_SHARE.failedLabel);
  }
});

void loadShareSetting();

function markUnavailable() {
  latestReadyToken = null;
  syncShareButton();
  console.warn("Laundry status is unavailable or invalid.");
  if (readyNumber) readyNumber.textContent = "\u2014";
  if (rangeText) rangeText.textContent = "temporarily unavailable";
  if (updatedTime) updatedTime.textContent = "unavailable";
  tokenCard?.setAttribute("aria-busy", "false");
}

async function initLaundryLive() {
  let onSnapshot, statusRef;
  try {
    const { initializeApp } = await import(EXTERNAL_URLS.firebaseApp);
    const firestore = await import(EXTERNAL_URLS.firebaseFirestore);
    onSnapshot = firestore.onSnapshot;
    statusRef = firestore.doc(firestore.getFirestore(initializeApp(await firebaseConfig("laundry"))), "laundry", "status");
  } catch (error) {
    console.warn("Laundry live status could not connect.", error);
    markUnavailable();
    return;
  }
  // A hung connection must not leave the token loading forever.
  const snapshotWait = window.setTimeout(() => {
    if (latestReadyToken === null) markUnavailable();
  }, TIMEOUTS.homeLaundryWaitMs);
  onSnapshot(
  statusRef,
  (snapshot) => {
    window.clearTimeout(snapshotWait);
    const readyThrough = Number(snapshot.data()?.readyThrough);
    if (
      !snapshot.exists() ||
      !Number.isInteger(readyThrough) ||
      readyThrough < 0
    ) {
      markUnavailable();
      return;
    }

    const token = String(readyThrough).padStart(3, "0");
    latestReadyToken = readyThrough;
    latestUpdatedAt = snapshot.updateTime?.toDate() ?? new Date();
    syncShareButton();
    if (readyNumber) readyNumber.textContent = token;
    if (rangeText) rangeText.textContent = `${token} or lower`;
    if (updatedTime) updatedTime.textContent = formatUpdatedTime(latestUpdatedAt);
    if (dashboardToken) dashboardToken.textContent = token;
    tokenCard?.setAttribute("aria-busy", "false");
  },
  (error) => {
    latestReadyToken = null;
    syncShareButton();
    console.warn("Laundry status could not be loaded.", error.message);
    if (readyNumber) readyNumber.textContent = "\u2014";
    if (rangeText) rangeText.textContent = "temporarily unavailable";
    if (updatedTime) updatedTime.textContent = "unavailable";
    tokenCard?.setAttribute("aria-busy", "false");
  },
  );
}
void initLaundryLive();

setInterval(() => {
  if (latestUpdatedAt) {
    updatedTime.textContent = formatUpdatedTime(latestUpdatedAt);
  }
}, TIMEOUTS.laundryUpdatedTickMs);
