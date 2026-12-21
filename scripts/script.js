import { EXTERNAL_URLS, TIMEOUTS, FIREBASE } from "./config.js";
const { initializeApp } = await import(EXTERNAL_URLS.firebaseApp);
const { doc, getFirestore, onSnapshot } = await import(EXTERNAL_URLS.firebaseFirestore);

const app = initializeApp(FIREBASE.laundry);
const statusRef = doc(getFirestore(app), "laundry", "status");
const readyNumber = document.getElementById("readyNumber");
const rangeText = document.getElementById("rangeText");
const updatedTime = document.getElementById("updatedTime");
const dashboardToken = document.getElementById("dashboardToken");
const tokenCard = document.getElementById("tokenCard");
let latestUpdatedAt;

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

function markUnavailable() {
  console.warn("Laundry status is unavailable or invalid.");
  rangeText.textContent = "temporarily unavailable";
  updatedTime.textContent = "unavailable";
  tokenCard.setAttribute("aria-busy", "false");
}

onSnapshot(
  statusRef,
  (snapshot) => {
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
    latestUpdatedAt = snapshot.updateTime?.toDate() ?? new Date();
    readyNumber.textContent = token;
    rangeText.textContent = `${token} or lower`;
    updatedTime.textContent = formatUpdatedTime(latestUpdatedAt);
    dashboardToken.textContent = token;
    tokenCard.setAttribute("aria-busy", "false");
  },
  (error) => {
    console.warn("Laundry status could not be loaded.", error.message);
    rangeText.textContent = "temporarily unavailable";
    updatedTime.textContent = "unavailable";
    tokenCard.setAttribute("aria-busy", "false");
  },
);

setInterval(() => {
  if (latestUpdatedAt) {
    updatedTime.textContent = formatUpdatedTime(latestUpdatedAt);
  }
}, TIMEOUTS.laundryUpdatedTickMs);
