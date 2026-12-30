import { DEFAULT_MESS_MENU, DEFAULT_MESS_TIMINGS, isValidMessMenuData } from "./mess-menu-data.js";
import { DEFAULT_BUS_SCHEDULE, isValidBusSchedule } from "./bus-data.js";
import { watchTables } from "./live-updates.js";
import { istParts, nextMeal, nextBuses } from "./home-time.js";
import { TABLES, WEATHER, STORAGE_KEYS, EXTERNAL_URLS, SITE_SETTING_KEYS, TIMEOUTS, FIREBASE, LIVE } from "./config.js";

const MESS_CACHE_KEY = STORAGE_KEYS.messMenuCache;
const BUS_CACHE_KEY = STORAGE_KEYS.busScheduleCache;
const LAUNDRY_CACHE_KEY = STORAGE_KEYS.laundryReadyTokenCache;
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
  // Pin cards to top, saved on device; real buttons (touch/mouse/keyboard).
  const pinned = () => { try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.pinnedCards) || "[]"); } catch { return []; } };
  function applyPins() {
    const list = pinned();
    document.querySelectorAll(".dashboard-card[data-feature]").forEach((card) => {
      const i = list.indexOf(card.dataset.feature);
      card.style.order = i === -1 ? "" : String(i - list.length);
      const btn = card.querySelector("[data-pin]");
      if (btn) { btn.setAttribute("aria-pressed", String(i !== -1)); btn.textContent = i === -1 ? "Pin" : "Pinned"; }
    });
  }
  document.querySelectorAll("[data-pin]").forEach((btn) => btn.addEventListener("click", () => {
    const list = pinned(); const f = btn.dataset.pin;
    const next = list.includes(f) ? list.filter((x) => x !== f) : [...list, f];
    try { localStorage.setItem(STORAGE_KEYS.pinnedCards, JSON.stringify(next)); } catch {}
    applyPins();
  }));
  applyPins();

  // Loading/offline states: saved data instantly + Updated label,
  // background refresh (8s timeout), failure keeps old data + Retry.
  const cacheAt = (key) => { try { return Number(localStorage.getItem(key)) || null; } catch { return null; } };
  const stamp = (key) => { try { localStorage.setItem(key, String(Date.now())); } catch {} };
  function updatedLabel(at) {
    if (!at) return "";
    const d = new Date(at);
    const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    const date = day.getTime() === today.getTime() ? ""
      : `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · `;
    return `Updated ${date}${time}`;
  }
  function setState(id, text, retry) {
    const el = byId(id); if (!el) return;
    el.replaceChildren();
    if (!text && !retry) { el.hidden = true; return; }
    if (text) el.append(document.createTextNode(text));
    if (retry) {
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "dashboard-retry"; btn.textContent = "Retry";
      btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); retry(); });
      el.append(btn);
    }
    el.hidden = false;
  }
  const savedState = (at, extra = "") => [navigator.onLine ? "" : "Offline · saved data", extra, updatedLabel(at)].filter(Boolean).join(" · ");
  function withTimeout(promise, ms = TIMEOUTS.homeRequestMs) {
    return Promise.race([promise, new Promise((_, reject) =>
      window.setTimeout(() => reject(new Error("Request timed out")), ms))]);
  }
  async function fetchSetting(key) {
    const { supabase } = await withTimeout(import("./supabase.js"));
    const { data, error } = await withTimeout(
      supabase.from(TABLES.siteSettings).select("value").eq("key", key).maybeSingle());
    if (error) throw error;
    return data?.value ?? null;
  }

  function showUnavailable(title, detail) {
    if (!title || !detail) return;
    title.textContent = "Unavailable";
    detail.textContent = navigator.onLine ? "Open this page to check again." : "Connect to refresh live status.";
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
    if (!mealTarget || !mealLabel || !mealDetail) return;
    const ist = istParts();
    const timings = data.timings ?? DEFAULT_MESS_TIMINGS;
    const mealTime = nextMeal(timings, ist);
    const menuDay = ((ist.day + 6) % 7 + mealTime.dayOffset) % 7;
    const meal = data.meals.find((item) => item.name === mealTime.name);
    if (!meal) throw new Error(`Menu details for ${mealTime.name} are unavailable.`);
    mealLabel.textContent = mealTime.isCurrent ? "NOW SERVING" : "NEXT MEAL";
    // Answer is the biggest text on the card.
    mealTarget.textContent = mealTime.isCurrent
      ? `${meal.name} till ${formatTime(mealTime.end)}`
      : `${meal.name} ${formatDuration(mealTime.waitMinutes)}`;
    mealDetail.textContent = [formatTime(mealTime.start), meal.shared, meal.dailyItems[menuDay]].filter(Boolean).join(" \u00b7 ");
    const urgent = byId("dashboardMealUrgent");
    const closing = mealTime.isCurrent && mealTime.closesIn <= 15;
    if (urgent) { urgent.hidden = !closing; urgent.textContent = closing ? `Closing soon \u00b7 ${mealTime.closesIn} min left` : ""; }
    mealTarget.closest(".dashboard-card")?.classList.toggle("is-urgent", closing);
    const list = byId("todayMenuList");
    if (list) {
      const today = (ist.day + 6) % 7;
      list.replaceChildren(...data.meals.map((m) => {
        const li = document.createElement("li");
        const t = (timings[ist.day === 0 || ist.day === 6 ? "weekend" : "weekday"] || []).find((x) => x.name === m.name);
        li.textContent = `${m.name}${t ? ` ${formatTime(t.start)}\u2013${formatTime(t.end)}` : ""}: ${[m.shared, m.dailyItems[today]].filter(Boolean).join(" \u00b7 ")}`;
        return li;
      }));
    }
  }

  // Live audit (v400): cards re-render on a central tick so the
  // next meal / next bus never sits stale while Home stays open,
  // and loaders dedupe so realtime + tick + visibility cannot
  // stack duplicate requests.
  let lastMealData = null;
  let lastBusSchedule = null;
  let mealInFlight = null;
  let busInFlight = null;
  function loadMeal() {
    if (mealInFlight) return mealInFlight;
    mealInFlight = loadMealNow().finally(() => { mealInFlight = null; });
    return mealInFlight;
  }
  async function loadMealNow() {
    if (!mealTarget) return;
    let cached = null;
    try {
      const raw = JSON.parse(localStorage.getItem(MESS_CACHE_KEY) || "null");
      if (isValidMessMenuData(raw)) cached = raw;
    } catch {}
    if (cached) { // recalculated from saved timetable at current time
      lastMealData = cached; updateMeal(cached);
      setState("dashboardMealState", savedState(cacheAt(STORAGE_KEYS.messMenuCacheAt)));
    }
    try {
      const value = await fetchSetting(SITE_SETTING_KEYS.messMenuData);
      const data = value ? JSON.parse(value) : DEFAULT_MESS_MENU;
      if (!isValidMessMenuData(data)) throw new Error("Saved mess menu has an invalid format.");
      lastMealData = data; updateMeal(data);
      try { localStorage.setItem(MESS_CACHE_KEY, JSON.stringify(data)); } catch {}
      stamp(STORAGE_KEYS.messMenuCacheAt);
      setState("dashboardMealState", navigator.onLine ? "" : "Offline · saved data");
    } catch (error) {
      console.warn("Live mess settings could not be loaded.", error);
      if (cached) setState("dashboardMealState",
        [navigator.onLine ? "Couldn't refresh" : "Offline · saved data", updatedLabel(cacheAt(STORAGE_KEYS.messMenuCacheAt))].filter(Boolean).join(" · "),
        () => void loadMeal());
      else { showUnavailable(mealTarget, mealDetail); setState("dashboardMealState", "Unavailable", () => void loadMeal()); }
    }
  }

  function renderBus(schedule) {
    if (!busTarget || !busDetail) return;
    const buses = nextBuses(schedule, istParts(), 3);
    if (!buses.length) throw new Error("No upcoming bus departure was found.");
    const next = buses[0];
    busTarget.textContent = next.waitMinutes < 1 ? "Bus leaving now" : `Bus ${formatDuration(next.waitMinutes)}`;
    busDetail.textContent = `To ${next.to} \u00b7 ${formatTime(next.time)}${next.dayOffset ? " \u00b7 tomorrow" : ""}`;
    const urgent = byId("dashboardBusUrgent");
    const soon = next.waitMinutes <= 10;
    if (urgent) { urgent.hidden = !soon; urgent.textContent = soon ? "Leaving soon" : ""; }
    busTarget.closest(".dashboard-card")?.classList.toggle("is-urgent", soon);
    const list = byId("nextBusesList");
    if (list) list.replaceChildren(...buses.map((b) => {
      const li = document.createElement("li");
      li.textContent = `${formatTime(b.time)}${b.dayOffset ? " tomorrow" : ""} to ${b.to} \u00b7 ${formatDuration(b.waitMinutes)}`;
      return li;
    }));
  }

  function loadBus() {
    if (busInFlight) return busInFlight;
    busInFlight = loadBusNow().finally(() => { busInFlight = null; });
    return busInFlight;
  }
  async function loadBusNow() {
    if (!busTarget || !busDetail) return;
    let cached = null;
    try {
      const raw = JSON.parse(localStorage.getItem(BUS_CACHE_KEY) || "null");
      if (isValidBusSchedule(raw)) cached = raw;
    } catch {}
    if (cached) {
      lastBusSchedule = cached; renderBus(cached);
      setState("dashboardBusState", savedState(cacheAt(STORAGE_KEYS.busScheduleCacheAt)));
    }
    try {
      const value = await fetchSetting(SITE_SETTING_KEYS.busScheduleData);
      const schedule = value ? JSON.parse(value) : DEFAULT_BUS_SCHEDULE;
      if (!isValidBusSchedule(schedule)) throw new Error("Saved bus schedule has an invalid format.");
      lastBusSchedule = schedule; renderBus(schedule);
      try { localStorage.setItem(BUS_CACHE_KEY, JSON.stringify(schedule)); } catch {}
      stamp(STORAGE_KEYS.busScheduleCacheAt);
      setState("dashboardBusState", navigator.onLine ? "" : "Offline · saved data");
    } catch (error) {
      console.warn("Live bus schedule could not be loaded.", error);
      if (cached) setState("dashboardBusState",
        [navigator.onLine ? "Couldn't refresh" : "Offline · saved data", updatedLabel(cacheAt(STORAGE_KEYS.busScheduleCacheAt))].filter(Boolean).join(" · "),
        () => void loadBus());
      else { showUnavailable(busTarget, busDetail); setState("dashboardBusState", "Unavailable", () => void loadBus()); }
    }
  }

  // Live laundry token: subscribe instead of one read, so the Home
  // card moves the moment the token does (the Laundry page already
  // subscribes via script.js; Home used to sit on its first read).
  async function watchLaundryStatus(onToken, onError) {
    const [appModule, firestore] = await Promise.all([
      import(EXTERNAL_URLS.firebaseApp),
      import(EXTERNAL_URLS.firebaseFirestore),
    ]);
    const app = appModule.getApps().find((item) => item.name === "thedayboard-home")
      ?? appModule.initializeApp(FIREBASE.laundry, "thedayboard-home");
    return firestore.onSnapshot(
      firestore.doc(firestore.getFirestore(app), "laundry", "status"),
      (snapshot) => {
        const token = Number(snapshot.data()?.readyThrough);
        if (!snapshot.exists() || !Number.isInteger(token) || token < 0) {
          onError(new Error("Laundry status is unavailable or invalid."));
          return;
        }
        onToken(token);
      },
      onError);
  }

  function renderLaundry(token, saved = false) {
    if (!tokenTarget || !laundryDetail) return;
    const formattedToken = String(token).padStart(3, "0");
    tokenTarget.textContent = `Token ${formattedToken}`;
    let detail = `${saved ? "Last known · " : ""}Ready through token ${formattedToken}`;
    try {
      const myRaw = localStorage.getItem(STORAGE_KEYS.laundryToken);
      const myToken = myRaw !== null && myRaw !== "" ? Number(myRaw) : NaN;
      if (Number.isInteger(myToken) && myToken >= 0) {
        const myFmt = String(myToken).padStart(3, "0");
        detail = token >= myToken
          ? `Your #${myFmt} is READY!`
          : `Your #${myFmt} · ${myToken - token} away`;
      }
    } catch {}
    laundryDetail.textContent = detail;
    if (saved) {
      setState("dashboardLaundryState", savedState(cacheAt(STORAGE_KEYS.laundryReadyTokenCacheAt), "Last known"));
      return;
    }
    setState("dashboardLaundryState", navigator.onLine ? "" : "Offline · saved data");
    stamp(STORAGE_KEYS.laundryReadyTokenCacheAt);
    try {
      localStorage.setItem(LAUNDRY_CACHE_KEY, String(token));
    } catch (error) {
      console.warn("Laundry status could not be saved for offline viewing.", error);
    }
  }

  function renderLaundryUnavailable() {
    showUnavailable(tokenTarget, laundryDetail);
    setState("dashboardLaundryState", "Unavailable", () => void loadLaundry());
  }
  function laundryFailed(cachedToken) {
    if (Number.isInteger(cachedToken) && cachedToken >= 0) {
      renderLaundry(cachedToken, true);
      setState("dashboardLaundryState",
        [navigator.onLine ? "Couldn't refresh" : "Offline · saved data", "Last known",
         updatedLabel(cacheAt(STORAGE_KEYS.laundryReadyTokenCacheAt))].filter(Boolean).join(" · "),
        () => void loadLaundry());
    } else renderLaundryUnavailable();
  }

  function loadLaundry() {
    if (!tokenTarget || !laundryDetail) return Promise.resolve();
    return new Promise((resolve) => {
      const initialToken = Number(tokenTarget.textContent.replace(/\D/g, "")) || NaN;
      let cachedToken = NaN;
      try {
        const savedToken = localStorage.getItem(LAUNDRY_CACHE_KEY);
        cachedToken = savedToken === null ? NaN : Number(savedToken);
      } catch (error) {
        console.warn("Saved laundry status could not be read.", error);
      }
      if (Number.isInteger(cachedToken) && cachedToken >= 0) renderLaundry(cachedToken, true);
      if (!navigator.onLine) {
        laundryFailed(cachedToken);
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
        laundryFailed(cachedToken);
        finish();
      }, TIMEOUTS.homeLaundryWaitMs);
      const observer = new MutationObserver(() => {
        const token = Number(byId("dashboardToken")?.textContent.replace(/\D/g, "")) || NaN;
        if (Number.isInteger(token) && token >= 0) {
          renderLaundry(token);
          observer.disconnect();
          window.clearTimeout(timeout);
          finish();
          return;
        }
        if (byId("rangeText")?.textContent.includes("temporarily unavailable")) {
          laundryFailed(cachedToken);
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

      watchLaundryStatus((token) => {
          renderLaundry(token);
          observer.disconnect();
          window.clearTimeout(timeout);
          finish();
        }, (error) => {
          console.warn("Live laundry status could not be loaded.", error);
          observer.disconnect();
          window.clearTimeout(timeout);
          laundryFailed(cachedToken);
          finish();
        }).catch((error) => {
          console.warn("Live laundry status could not be loaded.", error);
          laundryFailed(cachedToken);
          finish();
        });
    });
  }


  // Weather bubble — always LNMIIT Jamdoli (config coords), Open-Meteo.
  const WEATHER_CONDITIONS = {
    0: ["○", "Clear"], 1: ["◐", "Mostly clear"], 2: ["◑", "Partly cloudy"],
    3: ["●", "Overcast"], 45: ["≋", "Fog"], 48: ["≋", "Fog"],
    51: ["◒", "Light drizzle"], 53: ["◒", "Drizzle"], 55: ["◒", "Drizzle"],
    56: ["◓", "Freezing drizzle"], 57: ["◓", "Freezing drizzle"],
    61: ["◓", "Light rain"], 63: ["◓", "Rain"], 65: ["◓", "Heavy rain"],
    66: ["◓", "Freezing rain"], 67: ["◓", "Freezing rain"],
    71: ["✳", "Light snow"], 73: ["✳", "Snow"], 75: ["✳", "Heavy snow"],
    77: ["✳", "Snow grains"], 80: ["◒", "Light showers"], 81: ["◒", "Showers"],
    82: ["◓", "Heavy showers"], 85: ["✳", "Snow showers"], 86: ["✳", "Snow showers"],
    95: ["↯", "Thunderstorm"], 96: ["↯", "Thunderstorm"], 99: ["↯", "Thunderstorm"],
  };
  function renderWeather(data, saved = false) {
    if (!byId("weatherIcon")) return;
    const [icon, label] = WEATHER_CONDITIONS[data.code] ?? ["◌", "Weather"];
    byId("weatherIcon").textContent = icon;
    byId("weatherTemp").textContent = `${Math.round(data.temp)}°C`;
    byId("weatherDetail").textContent =
      `${label} · feels ${Math.round(data.feels)}° · ${Math.round(data.humidity)}% · ${Math.round(data.wind)} km/h`;
  }
  let weatherInFlight = null;
  function loadWeather() {
    if (weatherInFlight) return weatherInFlight;
    weatherInFlight = loadWeatherNow().finally(() => { weatherInFlight = null; });
    return weatherInFlight;
  }
  async function loadWeatherNow() {
    if (!byId("weatherIcon")) return;
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.weather) || "null"); } catch {}
    if (cached?.data) {
      renderWeather(cached.data, true);
      setState("weatherState", savedState(cached.at));
    }
    if (cached && Date.now() - cached.at < WEATHER.cacheMs && navigator.onLine) {
      setState("weatherState", updatedLabel(cached.at));
      return;
    }
    const url = `${WEATHER.apiUrl}?latitude=${WEATHER.latitude}&longitude=${WEATHER.longitude}`
      + `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m`
      + `&timezone=${encodeURIComponent(WEATHER.timezone)}`;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUTS.homeRequestMs) });
      if (!response.ok) throw new Error(`Weather ${response.status}`);
      const current = (await response.json())?.current;
      const data = {
        temp: current?.temperature_2m, feels: current?.apparent_temperature,
        humidity: current?.relative_humidity_2m, wind: current?.wind_speed_10m,
        code: current?.weather_code,
      };
      if (![data.temp, data.feels, data.humidity, data.wind].every(Number.isFinite)) {
        throw new Error("Weather data invalid");
      }
      renderWeather(data);
      setState("weatherState", navigator.onLine ? "" : "Offline · saved data");
      try { localStorage.setItem(STORAGE_KEYS.weather, JSON.stringify({ at: Date.now(), data })); } catch {}
    } catch (error) {
      console.warn("Campus weather could not be loaded.", error);
      if (cached?.data) {
        setState("weatherState",
          [navigator.onLine ? "Couldn't refresh" : "Offline · saved data", updatedLabel(cached.at)].filter(Boolean).join(" · "),
          () => void loadWeather());
      } else {
        byId("weatherIcon").textContent = "◌";
        byId("weatherTemp").textContent = "Unavailable";
        byId("weatherDetail").textContent = "";
        setState("weatherState", "Unavailable", () => void loadWeather());
      }
    }
  }
  void loadWeather();
  // Central live tick: time-based cards + weather (cache-gated).
  window.setInterval(() => {
    if (document.hidden) return;
    try { if (lastMealData) updateMeal(lastMealData); } catch {}
    try { if (lastBusSchedule) renderBus(lastBusSchedule); } catch {}
    void loadWeather();
  }, LIVE.homeTickMs);

  void watchTables([TABLES.siteSettings], () => Promise.allSettled([loadMeal(), loadBus()]));
  import("./supabase.js").then(({ supabase }) =>
    supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.homeDashboardEnabled).maybeSingle(),
  ).then(({ data }) => {
    if (data?.value === "false") dashboard.hidden = true;
  }).catch(() => {});
  Promise.allSettled([loadMeal(), loadBus(), loadLaundry()]).then((results) => {
    dashboard.setAttribute("aria-busy", "false");
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length) {
      failures.forEach((result) => console.warn("A campus dashboard item could not be loaded.", result.reason));
      if (dashboardStatus) dashboardStatus.textContent = "Some live details are unavailable. Open a card to try again.";
    } else if (new URL(location.href).searchParams.get("offline") === "1") {
      if (dashboardStatus) dashboardStatus.textContent = "Offline copy: menus and timetables may be out of date.";
    }
  });
}
