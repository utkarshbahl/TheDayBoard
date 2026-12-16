import {
  DEFAULT_MESS_TIMINGS,
  createMessMenuDataFromTable,
  isValidMessMenuData,
} from "./mess-menu-data.js";

const MESS_CACHE_KEY = "thedayboard-mess-menu-v1";
const LAUNDRY_CACHE_KEY = "thedayboard-laundry-ready-token-v1";
const dashboard = document.querySelector("#campusDashboard");
if (dashboard) {
  const byId = (id) => document.getElementById(id);
  const tokenTarget = byId("dashboardToken");
  const laundryDetail = byId("dashboardLaundryDetail");
  const mealTarget = byId("dashboardMeal");
  const mealLabel = byId("dashboardMealLabel");
  const mealDetail = byId("dashboardMealDetail");
  const busTarget = byId("dashboardBus");
  const busDetail = byId("dashboardBusDetail");
  const dashboardStatus = byId("dashboardStatus");

  function showUnavailable(title, detail) {
    title.textContent = "Unavailable";
    detail.textContent = navigator.onLine ? "Open this page to check again." : "Connect to refresh live status.";
  }

  async function getPageDocument(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path} could not be loaded (${response.status}).`);
    return new DOMParser().parseFromString(await response.text(), "text/html");
  }

  function formatTime(value) {
    const [hour, minute] = value.split(":").map(Number);
    return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
  }

  function formatDuration(minutes) {
    if (minutes < 1) return "now";
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    if (!hours) return `in ${remaining} min`;
    return remaining ? `in ${hours}h ${remaining}m` : `in ${hours}h`;
  }

  function updateMeal(data) {
    const now = new Date();
    const todayIndex = (now.getDay() + 6) % 7;
    const period = now.getDay() === 0 || now.getDay() === 6 ? "weekend" : "weekday";
    const minuteOfDay = now.getHours() * 60 + now.getMinutes();
    const schedule = data.timings?.[period] ?? DEFAULT_MESS_TIMINGS[period];
    let mealTime = schedule.find(({ start, end }) => {
      const startMinute = Number(start.slice(0, 2)) * 60 + Number(start.slice(3));
      const endMinute = Number(end.slice(0, 2)) * 60 + Number(end.slice(3));
      return minuteOfDay >= startMinute && minuteOfDay < endMinute;
    });
    const isCurrent = Boolean(mealTime);
    let menuDay = todayIndex;
    let waitMinutes = 0;
    if (!mealTime) {
      mealTime = schedule.find(({ start }) => {
        const startMinute = Number(start.slice(0, 2)) * 60 + Number(start.slice(3));
        return startMinute > minuteOfDay;
      });
      if (mealTime) {
        waitMinutes = Number(mealTime.start.slice(0, 2)) * 60 + Number(mealTime.start.slice(3)) - minuteOfDay;
      } else {
        mealTime = schedule[0];
        menuDay = (todayIndex + 1) % 7;
        waitMinutes = 24 * 60 - minuteOfDay + Number(mealTime.start.slice(0, 2)) * 60 + Number(mealTime.start.slice(3));
      }
    }
    const meal = data.meals.find((item) => item.name === mealTime.name);
    if (!meal) throw new Error(`Menu details for ${mealTime.name} are unavailable.`);
    mealLabel.textContent = isCurrent ? "NOW SERVING" : "NEXT MEAL";
    mealTarget.textContent = isCurrent ? `${meal.name} · now` : `${meal.name} ${formatDuration(waitMinutes)}`;
    mealDetail.textContent = [
      formatTime(mealTime.start),
      meal.shared,
      meal.dailyItems[menuDay],
    ].filter(Boolean).join(" · ");
  }

  async function loadMeal() {
    const page = await getPageDocument("mess-menu.html");
    let data = createMessMenuDataFromTable(page.getElementById("messMenuSource"));
    try {
      const cachedMenu = JSON.parse(localStorage.getItem(MESS_CACHE_KEY) || "null");
      if (isValidMessMenuData(cachedMenu)) data = cachedMenu;
    } catch (error) {
      console.warn("Saved offline meal details could not be read.", error);
    }
    updateMeal(data);
    import("./supabase.js")
      .then(({ supabase }) => supabase.from("site_settings").select("value").eq("key", "mess_menu_data").maybeSingle())
      .then(({ data: setting, error }) => {
        if (error) throw error;
        if (!setting?.value) return;
        const savedMenu = JSON.parse(setting.value);
        if (!isValidMessMenuData(savedMenu)) throw new Error("Saved mess menu has an invalid format.");
        updateMeal(savedMenu);
        try {
          localStorage.setItem(MESS_CACHE_KEY, JSON.stringify(savedMenu));
        } catch (error) {
          console.warn("Live meal details could not be saved for offline viewing.", error);
        }
      })
      .catch((error) => console.warn("Live mess settings could not be loaded; showing the built-in menu.", error));
  }

  function parseBusTime(value) {
    const normalized = value.trim().toLowerCase();
    if (normalized.includes("noon")) return 12 * 60;
    const match = normalized.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!match) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2] ?? 0);
    if (hour > 23 || minute > 59) return null;
    if (match[3]) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (match[3] === "pm" ? 12 : 0);
    }
    return hour * 60 + minute;
  }

  function daysForSchedule(value, fallback) {
    const normalized = value.toLowerCase();
    if (normalized.includes("monday to friday") || normalized.includes("weekdays")) return [1, 2, 3, 4, 5];
    const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const days = weekdays.flatMap((day, index) => normalized.includes(day) ? [index] : []);
    return days.length ? days : fallback;
  }

  function readBusEntries(page) {
    const entries = [];
    [
      { id: "weekdayScheduleSource", defaultDays: [1, 2, 3, 4, 5] },
      { id: "weekendScheduleSource", defaultDays: [0, 6] },
    ].forEach(({ id, defaultDays }) => {
      const table = page.getElementById(id);
      if (!table) return;
      const headers = [...table.tHead.rows[0].cells].map((cell) => cell.textContent.trim().toLowerCase());
      const fromIndex = headers.indexOf("from");
      const toIndex = headers.indexOf("to");
      const timeIndex = headers.indexOf("time");
      const daysIndex = headers.indexOf("runs on");
      [...table.tBodies[0].rows].forEach((row) => {
        const cells = [...row.cells].map((cell) => cell.textContent.trim());
        const time = parseBusTime(cells[timeIndex] ?? "");
        if (time === null) return;
        const days = daysForSchedule(cells[daysIndex] ?? "", defaultDays);
        entries.push({ from: cells[fromIndex], to: cells[toIndex], time, days });
      });
    });
    return entries;
  }

  async function loadBus() {
    const page = await getPageDocument("bus-timings.html");
    const entries = readBusEntries(page).filter((entry) =>
      entry.from === "LNMIIT" && (entry.to === "Raja Park" || entry.to === "Ajmeri Gate"),
    );
    const now = new Date();
    let next = null;
    for (let offset = 0; offset <= 7 && !next; offset += 1) {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() + offset);
      entries.forEach((entry) => {
        if (!entry.days.includes(day.getDay())) return;
        const departure = new Date(day);
        departure.setHours(Math.floor(entry.time / 60), entry.time % 60, 0, 0);
        if (departure <= now || (next && departure >= next.departure)) return;
        next = { ...entry, departure };
      });
    }
    if (!next) throw new Error("No upcoming bus departure was found.");
    const minutes = Math.ceil((next.departure.getTime() - now.getTime()) / 60000);
    busTarget.textContent = minutes < 1 ? "Leaving now" : formatDuration(minutes);
    busDetail.textContent = `To ${next.to} · ${formatTime(`${String(Math.floor(next.time / 60)).padStart(2, "0")}:${String(next.time % 60).padStart(2, "0")}`)}`;
  }

  async function readLaundryStatus() {
    const [appModule, firestore] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js"),
    ]);
    const app = appModule.getApps().find((item) => item.name === "thedayboard-home")
      ?? appModule.initializeApp({
        apiKey: "AIzaSyCtvIAHZs-8Dx-5E0tawonsIOCFF9P4uRs",
        authDomain: "laundry-lnm.firebaseapp.com",
        projectId: "laundry-lnm",
        storageBucket: "laundry-lnm.firebasestorage.app",
        messagingSenderId: "133361113684",
        appId: "1:133361113684:web:dfec439cc08d55c9edebc1",
      }, "thedayboard-home");
    const snapshot = await firestore.getDoc(firestore.doc(firestore.getFirestore(app), "laundry", "status"));
    const token = Number(snapshot.data()?.readyThrough);
    if (!snapshot.exists() || !Number.isInteger(token) || token < 0) {
      throw new Error("Laundry status is unavailable or invalid.");
    }
    return token;
  }

  function renderLaundry(token, saved = false) {
    const formattedToken = String(token).padStart(3, "0");
    tokenTarget.textContent = formattedToken;
    let detail = `${saved ? "Saved · " : ""}Ready through token ${formattedToken}`;
    try {
      const myRaw = localStorage.getItem("dayboard-my-laundry-token-v1");
      const myToken = myRaw !== null && myRaw !== "" ? Number(myRaw) : NaN;
      if (Number.isInteger(myToken) && myToken >= 0) {
        const myFmt = String(myToken).padStart(3, "0");
        detail = token >= myToken
          ? `Your #${myFmt} is READY!`
          : `Your #${myFmt} · ${myToken - token} away`;
      }
    } catch {}
    laundryDetail.textContent = detail;
    if (saved) return;
    try {
      localStorage.setItem(LAUNDRY_CACHE_KEY, String(token));
    } catch (error) {
      console.warn("Laundry status could not be saved for offline viewing.", error);
    }
  }

  function renderLaundryUnavailable() {
    showUnavailable(tokenTarget, laundryDetail);
  }

  function loadLaundry() {
    return new Promise((resolve) => {
      const initialToken = Number(tokenTarget.textContent.trim());
      let cachedToken = NaN;
      try {
        const savedToken = localStorage.getItem(LAUNDRY_CACHE_KEY);
        cachedToken = savedToken === null ? NaN : Number(savedToken);
      } catch (error) {
        console.warn("Saved laundry status could not be read.", error);
      }
      if (Number.isInteger(cachedToken) && cachedToken >= 0) renderLaundry(cachedToken, true);
      if (!navigator.onLine) {
        if (!Number.isInteger(cachedToken) || cachedToken < 0) renderLaundryUnavailable();
        resolve();
        return;
      }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timeout = window.setTimeout(() => {
        if (Number.isInteger(cachedToken) && cachedToken >= 0) renderLaundry(cachedToken, true);
        else renderLaundryUnavailable();
        finish();
      }, 9000);
      const observer = new MutationObserver(() => {
        const token = Number(byId("dashboardToken")?.textContent.trim());
        if (Number.isInteger(token) && token >= 0) {
          renderLaundry(token);
          observer.disconnect();
          window.clearTimeout(timeout);
          finish();
          return;
        }
        if (byId("rangeText")?.textContent.includes("temporarily unavailable")) {
          if (Number.isInteger(cachedToken) && cachedToken >= 0) renderLaundry(cachedToken, true);
          else renderLaundryUnavailable();
          observer.disconnect();
          window.clearTimeout(timeout);
          finish();
        }
      });
      if (byId("readyNumber")) {
        const dashboardToken = byId("dashboardToken");
        const rangeText = byId("rangeText");
        if (dashboardToken) observer.observe(dashboardToken, { childList: true, characterData: true, subtree: true });
        if (rangeText) observer.observe(rangeText, { childList: true, characterData: true, subtree: true });
        if (Number.isInteger(initialToken) && initialToken >= 0) {
          renderLaundry(initialToken);
          observer.disconnect();
          window.clearTimeout(timeout);
          finish();
        }
        return;
      }

      readLaundryStatus()
        .then((token) => {
          renderLaundry(token);
          observer.disconnect();
          window.clearTimeout(timeout);
          finish();
        })
        .catch((error) => {
          console.warn("Live laundry status could not be loaded.", error);
          observer.disconnect();
          window.clearTimeout(timeout);
          if (Number.isInteger(cachedToken) && cachedToken >= 0) renderLaundry(cachedToken, true);
          else renderLaundryUnavailable();
          finish();
        });
    });
  }

  Promise.allSettled([loadMeal(), loadBus(), loadLaundry()]).then((results) => {
    dashboard.setAttribute("aria-busy", "false");
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length) {
      failures.forEach((result) => console.warn("A campus dashboard item could not be loaded.", result.reason));
      dashboardStatus.textContent = "Some live details are unavailable. Open a card to try again.";
    } else if (new URL(location.href).searchParams.get("offline") === "1") {
      dashboardStatus.textContent = "Offline copy: menus and timetables may be out of date.";
    }
  });
}
