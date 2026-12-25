import { DEFAULT_MESS_MENU, DEFAULT_MESS_TIMINGS, isValidMessMenuData } from "./mess-menu-data.js";
import { DEFAULT_BUS_SCHEDULE, isValidBusSchedule } from "./bus-data.js";
import { watchTables } from "./live-updates.js";
import { TABLES, WEATHER, STORAGE_KEYS, EXTERNAL_URLS, SITE_SETTING_KEYS, TIMEOUTS, FIREBASE, LIVE, RPCS, DATES, ACADEMICS } from "./config.js";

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
    let data = DEFAULT_MESS_MENU;
    try {
      const cachedMenu = JSON.parse(localStorage.getItem(MESS_CACHE_KEY) || "null");
      if (isValidMessMenuData(cachedMenu)) data = cachedMenu;
    } catch (error) {
      console.warn("Saved offline meal details could not be read.", error);
    }
    lastMealData = data;
    updateMeal(data);
    await import("./supabase.js")
      .then(({ supabase }) => supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.messMenuData).maybeSingle())
      .then(({ data: setting, error }) => {
        if (error) throw error;
        if (!setting?.value) return;
        const savedMenu = JSON.parse(setting.value);
        if (!isValidMessMenuData(savedMenu)) throw new Error("Saved mess menu has an invalid format.");
        lastMealData = savedMenu;
        updateMeal(savedMenu);
        try {
          localStorage.setItem(MESS_CACHE_KEY, JSON.stringify(savedMenu));
        } catch (error) {
          console.warn("Live meal details could not be saved for offline viewing.", error);
        }
      })
      .catch((error) => console.warn("Live mess settings could not be loaded; showing the built-in menu.", error));
  }

  function renderBus(schedule) {
    if (!busTarget || !busDetail) return;
    const entries = [...schedule.weekday, ...schedule.weekend]
      .filter((entry) => entry.from === "LNMIIT" && (entry.to === "Raja Park" || entry.to === "Ajmeri Gate"))
      .map((entry) => {
        const [hour, minute] = entry.time.split(":").map(Number);
        return { ...entry, minutes: hour * 60 + minute };
      });
    const now = new Date();
    let next = null;
    for (let offset = 0; offset <= 7 && !next; offset += 1) {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() + offset);
      entries.forEach((entry) => {
        if (!entry.days.includes(day.getDay())) return;
        const departure = new Date(day);
        departure.setHours(Math.floor(entry.minutes / 60), entry.minutes % 60, 0, 0);
        if (departure <= now || (next && departure >= next.departure)) return;
        next = { ...entry, departure };
      });
    }
    if (!next) throw new Error("No upcoming bus departure was found.");
    const minutes = Math.ceil((next.departure.getTime() - now.getTime()) / 60000);
    busTarget.textContent = minutes < 1 ? "Leaving now" : formatDuration(minutes);
    busDetail.textContent = `To ${next.to} \u00b7 ${formatTime(next.time)}`;
  }

  function loadBus() {
    if (busInFlight) return busInFlight;
    busInFlight = loadBusNow().finally(() => { busInFlight = null; });
    return busInFlight;
  }
  async function loadBusNow() {
    if (!busTarget || !busDetail) return;
    let schedule = DEFAULT_BUS_SCHEDULE;
    try {
      const cached = JSON.parse(localStorage.getItem(BUS_CACHE_KEY) || "null");
      if (isValidBusSchedule(cached)) schedule = cached;
    } catch (error) {
      console.warn("Saved offline bus schedule could not be read.", error);
    }
    lastBusSchedule = schedule;
    renderBus(schedule);
    await import("./supabase.js")
      .then(({ supabase }) => supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.busScheduleData).maybeSingle())
      .then(({ data: setting, error }) => {
        if (error) throw error;
        if (!setting?.value) return;
        const saved = JSON.parse(setting.value);
        if (!isValidBusSchedule(saved)) throw new Error("Saved bus schedule has an invalid format.");
        lastBusSchedule = saved;
        renderBus(saved);
        try {
          localStorage.setItem(BUS_CACHE_KEY, JSON.stringify(saved));
        } catch (error) {
          console.warn("Live bus schedule could not be saved for offline viewing.", error);
        }
      })
      .catch((error) => console.warn("Live bus schedule could not be loaded; showing the built-in schedule.", error));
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
    tokenTarget.textContent = formattedToken;
    let detail = `${saved ? "Saved · " : ""}Ready through token ${formattedToken}`;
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
    if (!tokenTarget || !laundryDetail) return Promise.resolve();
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
      }, TIMEOUTS.homeLaundryWaitMs);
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

      watchLaundryStatus((token) => {
          renderLaundry(token);
          observer.disconnect();
          window.clearTimeout(timeout);
          finish();
        }, (error) => {
          console.warn("Live laundry status could not be loaded.", error);
          observer.disconnect();
          window.clearTimeout(timeout);
          if (Number.isInteger(cachedToken) && cachedToken >= 0) renderLaundry(cachedToken, true);
          else renderLaundryUnavailable();
          finish();
        }).catch((error) => {
          console.warn("Live laundry status could not be loaded.", error);
          if (Number.isInteger(cachedToken) && cachedToken >= 0) renderLaundry(cachedToken, true);
          else renderLaundryUnavailable();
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
      `${label} · feels ${Math.round(data.feels)}° · ${Math.round(data.humidity)}% · ${Math.round(data.wind)} km/h${saved ? " · saved" : ""}`;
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
    if (cached?.data) renderWeather(cached.data, Date.now() - cached.at > WEATHER.cacheMs);
    if (cached && Date.now() - cached.at < WEATHER.cacheMs) return;
    const url = `${WEATHER.apiUrl}?latitude=${WEATHER.latitude}&longitude=${WEATHER.longitude}`
      + `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m`
      + `&timezone=${encodeURIComponent(WEATHER.timezone)}`;
    try {
      const response = await fetch(url);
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
      try { localStorage.setItem(STORAGE_KEYS.weather, JSON.stringify({ at: Date.now(), data })); } catch {}
    } catch (error) {
      console.warn("Campus weather could not be loaded.", error);
      if (!cached?.data) {
        byId("weatherIcon").textContent = "◌";
        byId("weatherTemp").textContent = "--°";
        byId("weatherDetail").textContent = "Weather unavailable";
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

  // Personal Dates countdown: private plain-text days-left line,
  // only for the signed-in person who pinned a date (copy central in
  // DATES.countdown). Signed-out / no pin / off shows nothing.
  void (async () => {
    const slot = byId("homeCountdown");
    if (!slot) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const { data: result, error } = await supabase.rpc(RPCS.myDatesCountdown);
      if (error || result?.enabled === false || !result?.pin) return;
      const copy = DATES.countdown;
      const todayKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
      }).format(new Date());
      const days = Math.round(
        (new Date(`${result.pin.startsOn}T12:00:00Z`)
          - new Date(`${todayKey}T12:00:00Z`)) / 86400000);
      const daysText = days === 0 ? copy.today
        : days === 1 ? copy.tomorrow
        : days > 1 ? copy.daysLeft.replace("{count}", String(days))
        : days === -1 ? copy.startedOne
        : copy.started.replace("{count}", String(-days));
      slot.textContent = copy.line
        .replace("{title}", result.pin.title)
        .replace("{days}", daysText);
      slot.hidden = false;
    } catch (error) {
      console.warn("Countdown pin could not load.", error);
    }
  })();
  // Personal timetable: private plain-text today line, only for the
  // signed-in person (copy central in ACADEMICS.timetable).
  // Signed-out / no classes today / off shows nothing.
  void (async () => {
    const slot = byId("homeClasses");
    if (!slot) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const { data: result, error } = await supabase.rpc(RPCS.myTimetable);
      if (error || result?.enabled === false) return;
      const copy = ACADEMICS.timetable;
      const todayName = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata", weekday: "long",
      }).format(new Date());
      const today = copy.days.find((day) => day.label === todayName);
      const rows = (result?.classes || [])
        .filter((row) => row.weekday === today?.value);
      if (!rows.length) return;
      const fill = (text, values) => Object.entries(values).reduce(
        (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);
      slot.textContent = fill(copy.homeLine, {
        title: copy.homeTitle,
        classes: rows.map((row) => fill(
          row.room ? copy.homeRoomLine : copy.homeClassLine,
          { time: formatTime(String(row.startsAt).slice(0, 5)),
            subject: row.subject, room: row.room || "" })).join(" \u00b7 "),
      });
      slot.hidden = false;
    } catch (error) {
      console.warn("Timetable could not load.", error);
    }
  })();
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
