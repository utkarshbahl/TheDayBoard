import { DEFAULT_MESS_MENU, DEFAULT_MESS_TIMINGS, isValidMessMenuData } from "./mess-menu-data.js";
import { DEFAULT_BUS_SCHEDULE, isValidBusSchedule } from "./bus-data.js";
import { watchTables } from "./live-updates.js";
import { TABLES, WEATHER, STORAGE_KEYS, EXTERNAL_URLS, SITE_SETTING_KEYS, TIMEOUTS, FIREBASE, LIVE, RPCS, CHANNELS, DATES, ACADEMICS, GAMES, SPLIT, HOME } from "./config.js";
import { FEATURE_SECTIONS } from "./site-sections.js";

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
  let lastNextBus = null;
  let lastLaundryToken = null;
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
    renderDaySummary();
    await import("./supabase.js")
      .then(({ supabase }) => supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.messMenuData).maybeSingle())
      .then(({ data: setting, error }) => {
        if (error) throw error;
        if (!setting?.value) return;
        const savedMenu = JSON.parse(setting.value);
        if (!isValidMessMenuData(savedMenu)) throw new Error("Saved mess menu has an invalid format.");
        lastMealData = savedMenu;
        updateMeal(savedMenu);
        renderDaySummary();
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
    lastNextBus = next;
    renderDaySummary();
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
    lastLaundryToken = token;
    renderDaySummary();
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
      const [{ data: result, error }, nextSetting] = await Promise.all([
        supabase.rpc(RPCS.myTimetable),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.timetableNextClassEnabled).maybeSingle(),
      ]);
      if (error || result?.enabled === false) return;
      const copy = ACADEMICS.timetable;
      const classes = result?.classes || [];
      if (!classes.length) return;
      const nowParts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata", weekday: "long",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).formatToParts(new Date()).map((part) => [part.type, part.value]));
      const today = copy.days.find((day) => day.label === nowParts.weekday);
      const fill = (text, values) => Object.entries(values).reduce(
        (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);
      const rows = classes.filter((row) => row.weekday === today?.value);
      if (rows.length) {
        slot.textContent = fill(copy.homeLine, {
          title: copy.homeTitle,
          classes: rows.map((row) => fill(
            row.room ? copy.homeRoomLine : copy.homeClassLine,
            { time: formatTime(String(row.startsAt).slice(0, 5)),
              subject: row.subject, room: row.room || "" })).join(" \u00b7 "),
        });
        slot.hidden = false;
      }
      // Next class line (ACADEMICS.timetable.nextClass): your next
      // upcoming class this week, plain text; count-only view.
      const nextSlot = byId("homeNextClass");
      if (!nextSlot || nextSetting.data?.value === "false" || !today) return;
      const nowMinutes = Number(nowParts.hour) * 60 + Number(nowParts.minute);
      const startMinutes = (row) => {
        const [hour, minute] = String(row.startsAt).slice(0, 5).split(":").map(Number);
        return hour * 60 + minute;
      };
      let next = null;
      for (let offset = 0; offset <= 7 && !next; offset += 1) {
        const weekday = (today.value + offset) % 7;
        const candidate = classes
          .filter((row) => row.weekday === weekday
            && (offset > 0 || startMinutes(row) >= nowMinutes))
          .sort((a, b) => startMinutes(a) - startMinutes(b))[0];
        if (candidate) next = { row: candidate, offset, weekday };
      }
      if (!next) return;
      const nextCopy = copy.nextClass;
      const time = formatTime(String(next.row.startsAt).slice(0, 5));
      const when = next.offset === 0
        ? fill(nextCopy.whenToday, { time })
        : next.offset === 1
          ? fill(nextCopy.whenTomorrow, { time })
          : fill(nextCopy.whenDay, {
              day: copy.days.find((day) => day.value === next.weekday)?.label || "",
              time });
      nextSlot.textContent = fill(
        next.row.room ? nextCopy.roomLine : nextCopy.line,
        { subject: next.row.subject, room: next.row.room || "", when });
      nextSlot.hidden = false;
      void supabase.rpc(RPCS.recordTimetableNextClassView);
    } catch (error) {
      console.warn("Timetable could not load.", error);
    }
  })();
  // Syllabus progress home line (ACADEMICS.examPlanner
  // .homeProgress): your nearest upcoming exam with syllabus
  // topics, plain text, only you see it, no share. Signed-out /
  // no upcoming exam with topics / off shows nothing.
  void (async () => {
    const slot = byId("homeSyllabus");
    if (!slot) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const [{ data: result, error }, setting] = await Promise.all([
        supabase.rpc(RPCS.myExamPlanner),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.syllabusHomeEnabled).maybeSingle(),
      ]);
      if (error || result?.enabled === false
          || setting.data?.value === "false") return;
      const copy = ACADEMICS.examPlanner.homeProgress;
      const todayKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const subjects = (result?.subjects || [])
        .filter((row) => String(row.examDate) >= todayKey
          && Array.isArray(row.topics) && row.topics.length)
        .sort((x, y) => String(x.examDate).localeCompare(String(y.examDate))
          || String(x.subject).localeCompare(String(y.subject)));
      const next = subjects[0];
      if (!next) return;
      const total = next.topics.length;
      const done = next.topics.filter((topic) => topic.done).length;
      const days = Math.round(
        (new Date(`${next.examDate}T12:00:00Z`)
          - new Date(`${todayKey}T12:00:00Z`)) / 86400000);
      const when = days === 0 ? copy.whenToday
        : days === 1 ? copy.whenTomorrow
        : copy.whenInDays.replace("{count}", String(days));
      slot.textContent = copy.line
        .replace("{subject}", next.subject)
        .replace("{done}", String(done))
        .replace("{total}", String(total))
        .replace("{pct}", String(Math.round((done / total) * 100)))
        .replace("{when}", when);
      slot.hidden = false;
      void supabase.rpc(RPCS.recordSyllabusHomeView);
    } catch (error) {
      console.warn("Syllabus progress could not load.", error);
    }
  })();
  // Milestones progress home line (GAMES.milestones.home): your
  // own reached count and next milestone, plain text, only after
  // you have played and only you see it. Signed-out / never
  // played / either toggle off shows nothing.
  void (async () => {
    const slot = byId("homeMilestones");
    if (!slot) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const [setting, homeSetting] = await Promise.all([
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.gamesMilestonesEnabled).maybeSingle(),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.gamesMilestonesHomeEnabled)
          .maybeSingle(),
      ]);
      if (setting.data?.value === "false"
          || homeSetting.data?.value === "false") return;
      const { data, error } = await supabase.rpc(
        RPCS.myGameMilestones, { p_count_view: false });
      if (error || !data || !(Number(data.totalPlays) > 0)) return;
      const copy = GAMES.milestones.home;
      const totals = { plays: Number(data.totalPlays) || 0,
        games: Number(data.distinctGames) || 0,
        days: Number(data.daysPlayed) || 0 };
      const items = GAMES.milestones.items ?? [];
      const done = items.filter((item) =>
        (totals[item.metric] ?? 0) >= item.threshold).length;
      const next = items.find((item) =>
        (totals[item.metric] ?? 0) < item.threshold);
      slot.textContent = next
        ? copy.line.replace("{done}", String(done))
            .replace("{total}", String(items.length))
            .replace("{label}", next.label)
            .replace("{current}", String(totals[next.metric] ?? 0))
            .replace("{threshold}", String(next.threshold))
        : copy.lineAll;
      slot.hidden = false;
      void supabase.rpc(RPCS.recordMilestonesHomeView);
    } catch (error) {
      console.warn("Milestones progress could not load.", error);
    }
  })();
  // Savings goal progress home line (SPLIT.goals.home): your own
  // goal closest to its target, plain text, only you see it.
  // Signed-out / no goals / either toggle off shows nothing.
  void (async () => {
    const slot = byId("homeSavings");
    if (!slot) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const [{ data: result, error }, homeSetting] = await Promise.all([
        supabase.rpc(RPCS.mySplitGoals),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.splitGoalsHomeEnabled).maybeSingle(),
      ]);
      if (error || result?.enabled === false
          || homeSetting.data?.value === "false") return;
      const goals = (result?.goals || []).filter((goal) =>
        Number(goal.target) > 0);
      if (!goals.length) return;
      const pctOf = (goal) =>
        (Number(goal.saved) || 0) / Number(goal.target);
      const open = goals.filter((goal) => pctOf(goal) < 1);
      const goal = (open.length ? open : goals)
        .slice().sort((x, y) => pctOf(y) - pctOf(x))[0];
      const saved = Number(goal.saved) || 0;
      const target = Number(goal.target) || 0;
      const pct = Math.min(100, Math.round(pctOf(goal) * 1000) / 10);
      const amount = (value) => Math.abs(value).toLocaleString("en-IN",
        { maximumFractionDigits: value % 1 ? 2 : 0 });
      const copy = SPLIT.goals.home;
      slot.textContent = (saved >= target ? copy.reachedLine : copy.line)
        .replace("{title}", goal.title)
        .replace("{saved}", amount(saved))
        .replace("{target}", amount(target))
        .replace("{pct}", String(pct % 1 ? pct : Math.round(pct)))
        .replace("{left}", amount(Math.max(target - saved, 0)));
      slot.hidden = false;
      void supabase.rpc(RPCS.recordSplitGoalsHomeView);
    } catch (error) {
      console.warn("Savings goal progress could not load.", error);
    }
  })();
  // Semester planner credits home line
  // (ACADEMICS.semesterPlanner.home): your own planned
  // semesters, courses and credits, plain text, only you see
  // it. Signed-out / nothing planned / either toggle off
  // shows nothing.
  void (async () => {
    const slot = byId("homeSemesterPlanner");
    if (!slot) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const [{ data: result, error }, homeSetting] = await Promise.all([
        supabase.rpc(RPCS.mySemesterCourses),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.semesterPlannerHomeEnabled).maybeSingle(),
      ]);
      if (error || result?.enabled === false
          || homeSetting.data?.value === "false") return;
      const entries = result?.entries || [];
      if (!entries.length) return;
      const credits = entries.reduce(
        (sum, entry) => sum + (Number(entry.credits) || 0), 0);
      slot.textContent = ACADEMICS.semesterPlanner.home.line
        .replace("{semesters}", String(
          new Set(entries.map((e) => Number(e.semester))).size))
        .replace("{count}", String(entries.length))
        .replace("{credits}", String(Number.isInteger(credits)
          ? credits : Math.round(credits * 100) / 100));
      slot.hidden = false;
      void supabase.rpc(RPCS.recordSemesterPlannerHomeView);
    } catch (error) {
      console.warn("Semester planner home line could not load.", error);
    }
  })();
  // Personal day summary (HOME.daySummary), deepened into
  // the Today command centre (HOME.daySummary.today): one
  // private panel with next class, assignments due,
  // flashcards due, study slot today, laundry suggested,
  // bus usual departure, mess favourite today, Split
  // owe/owed and Jam recent room rejoin — each a plain line
  // linking to its section, own data only, honest empty
  // states. Signed-out / off shows nothing; only counts of
  // views and rows are recorded, never what was in them.
  const daySummaryState = { data: null, today: null,
    loading: false, counted: false, todayCounted: false,
    copyEnabled: true, todayCopyEnabled: true, copyStatus: "" };
  // Pure line builder (unit-tested by extraction): day =
  // my_home_day_summary, today = my_home_today_centre (null
  // falls back to the plain day lines), live = next bus /
  // laundry token / favourites on today's menu from the
  // live cards. Returns [{ text, href }].
  function buildTodayLines(day, today, live, copy, fmtTime) {
    const fill = (text, values) => Object.entries(values).reduce(
      (out, [key, value]) => out.replaceAll(`{${key}}`,
        String(value)), text ?? "");
    const amount = (value) => Math.abs(Number(value) || 0)
      .toLocaleString("en-IN",
        { maximumFractionDigits: Number(value) % 1 ? 2 : 0 });
    const T = copy.today ?? {};
    const links = T.links ?? {};
    const lines = [];
    const push = (text, href) => lines.push({ text, href });
    const dueWhen = (days) => days < -1
      ? fill(copy.dueOverdue, { count: -days })
      : days === -1 ? copy.dueOverdueOne
      : days === 0 ? copy.dueToday
      : days === 1 ? copy.dueTomorrow
      : fill(copy.dueInDays, { count: days });
    // Next class.
    const cls = day?.nextClass;
    if (cls) {
      const time = fmtTime(String(cls.startsAt).slice(0, 5));
      const when = cls.dayOffset === 0
        ? fill(copy.whenToday, { time })
        : cls.dayOffset === 1
          ? fill(copy.whenTomorrow, { time })
          : fill(copy.whenDay,
              { day: copy.days[Number(cls.weekday)] || "", time });
      push(fill(cls.room ? copy.classRoomLine : copy.classLine,
        { subject: cls.subject, room: cls.room || "", when }),
        links.academics);
    } else if (today?.assignments?.timetableEnabled) {
      push(Number(today.assignments.classes) > 0
        ? T.classEmpty : T.classNone, links.academics);
    }
    // Assignments due.
    const assignment = day?.nextAssignment;
    if (today?.assignments?.enabled) {
      const a = today.assignments;
      if (Number(a.open) > 0 && assignment) {
        push(fill(T.assignmentsLine, {
          open: a.open, dueToday: a.dueToday ?? 0,
          overdue: a.overdue ?? 0, subject: assignment.subject,
          title: assignment.title,
          when: dueWhen(Number(assignment.daysLeft) || 0) }),
          links.academics);
      } else {
        push(T.assignmentsEmpty, links.academics);
      }
    } else if (!today && assignment) {
      const open = Number(assignment.openCount) || 0;
      push(fill(open > 1
          ? copy.assignmentOpenLine : copy.assignmentLine,
        { subject: assignment.subject, title: assignment.title,
          when: dueWhen(Number(assignment.daysLeft) || 0), open }),
        links.academics);
    }
    if (today) {
      // Flashcards due.
      const f = today.flashcards;
      if (f?.enabled) {
        push(Number(f.total) === 0 ? T.flashcardsEmpty
          : Number(f.due) > 0
            ? fill(T.flashcardsLine, { due: f.due, total: f.total })
            : fill(T.flashcardsNoneDue, { total: f.total }),
          links.academics);
      }
      // Study slot today.
      const st = today.studySlot;
      if (st?.enabled) {
        push(st.slot
          ? fill(T.studyLine, {
              range: `${fmtTime(st.slot.startsAt)}–${fmtTime(st.slot.endsAt)}`,
              username: st.slot.username })
          : Number(st.accepted) > 0 ? T.studyEmpty : T.studyNone,
          links.people);
      }
      // Laundry suggested (+ live token state).
      const l = today.laundry;
      if (l?.enabled) {
        const cycles = Number(l.cycles) || 0;
        let text = cycles === 0 ? T.laundryEmpty
          : !l.suggestedDate
            ? fill(T.laundryNeed, {
                count: Math.max(1,
                  (T.minLaundryCycles ?? 2) - cycles) })
            : fill(l.suggestedDate === live.todayKey
                ? T.laundryTodayLine : T.laundryLine, {
                date: live.fmtDate(l.suggestedDate),
                gap: l.gapDays });
        if (live.laundryTokenText)
          text = `${text} · ${live.laundryTokenText}`;
        push(text, links.laundry);
      }
      // Bus usual departure (+ next bus).
      const b = today.bus;
      if (b?.enabled) {
        const usual = b.usual;
        push(usual
          ? fill(live.nextBus ? T.busUsualNextLine
              : T.busUsualLine, {
              time: fmtTime(usual.time), from: usual.from,
              to: usual.to, when: live.nextBus?.when ?? "",
              nextTo: live.nextBus?.to ?? "" })
          : live.nextBus
            ? fill(T.busEmptyNextLine, {
                when: live.nextBus.when, nextTo: live.nextBus.to })
            : T.busEmpty,
          links.bus);
      }
      // Mess favourite today.
      const m = today.mess;
      if (m?.enabled) {
        const favourites = Array.isArray(m.favourites)
          ? m.favourites : [];
        push(!favourites.length ? T.messEmpty
          : live.messOnToday?.length
            ? fill(T.messLine,
                { dishes: live.messOnToday.join(", ") })
            : T.messNoneToday,
          links.mess);
      }
    } else {
      // Plain day summary fallback: next bus + laundry token.
      if (live.nextBus) {
        push(fill(copy.busLine,
          { when: live.nextBus.when, to: live.nextBus.to }),
          links.bus);
      }
      if (live.laundryLine) push(live.laundryLine, links.laundry);
    }
    // Split owe / owed.
    const split = day?.splitDue;
    if (split && (!today
        || today.assignments?.splitEnabled !== false)) {
      const owe = Number(split.youOwe) || 0;
      const owed = Number(split.owedToYou) || 0;
      push(owe > 0.005 && owed > 0.005
        ? fill(copy.splitBothLine,
            { owe: amount(owe), owed: amount(owed) })
        : owe > 0.005
          ? fill(copy.splitOweLine, { amount: amount(owe) })
          : owed > 0.005
            ? fill(copy.splitOwedLine, { amount: amount(owed) })
            : copy.splitSettledLine,
        links.split);
    }
    // Jam recent room rejoin.
    const jam = today?.jam;
    if (jam?.enabled) {
      const room = jam.room;
      if (room?.live && room.code) {
        push(room.mine || !room.hostUsername ? T.jamMineLine
          : fill(T.jamLiveLine, { username: room.hostUsername }),
          fill(links.jamRoom, { code: room.code }));
      } else {
        push(room ? T.jamEndedLine : T.jamEmpty, links.jam);
      }
    }
    return lines;
  }
  function renderDaySummary() {
    const slot = byId("homeDaySummary");
    if (!slot) return;
    const copy = HOME.daySummary;
    if (daySummaryState.loading && !daySummaryState.data) {
      const title = document.createElement("p");
      title.className = "home-day-summary-title";
      title.textContent = `${copy.today?.title ?? copy.title}`
        + ` · ${copy.intro}`;
      const loading = document.createElement("p");
      loading.textContent = copy.today?.loading ?? "";
      slot.replaceChildren(title, loading);
      slot.hidden = false;
      return;
    }
    const data = daySummaryState.data;
    if (!data) return;
    const today = daySummaryState.today;
    const fill = (text, values) => Object.entries(values).reduce(
      (out, [key, value]) => out.replaceAll(`{${key}}`,
        String(value)), text ?? "");
    let nextBus = null;
    if (lastNextBus) {
      const time = formatTime(lastNextBus.time);
      const offset = Math.round(
        (new Date(lastNextBus.departure).setHours(0, 0, 0, 0)
          - new Date().setHours(0, 0, 0, 0)) / 86400000);
      nextBus = { to: lastNextBus.to, when: offset <= 0
        ? fill(copy.busToday, { time })
        : offset === 1
          ? fill(copy.busTomorrow, { time })
          : fill(copy.busDay, {
              day: copy.days[lastNextBus.departure.getDay()] || "",
              time }) };
    }
    let laundryLine = null;
    let laundryTokenText = null;
    if (Number.isInteger(lastLaundryToken)) {
      let myToken = NaN;
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.laundryToken);
        myToken = raw !== null && raw !== "" ? Number(raw) : NaN;
      } catch {}
      const T = copy.today ?? {};
      if (Number.isInteger(myToken) && myToken >= 0) {
        const mine = String(myToken).padStart(3, "0");
        laundryLine = lastLaundryToken >= myToken
          ? fill(copy.laundryReadyLine, { token: mine })
          : myToken - lastLaundryToken === 1
            ? fill(copy.laundryAwayOneLine, { token: mine })
            : fill(copy.laundryAwayLine,
                { token: mine, away: myToken - lastLaundryToken });
        laundryTokenText = lastLaundryToken >= myToken
          ? fill(T.laundryTokenReady, { token: mine })
          : myToken - lastLaundryToken === 1
            ? fill(T.laundryTokenAwayOne, { token: mine })
            : fill(T.laundryTokenAway,
                { token: mine, away: myToken - lastLaundryToken });
      } else {
        const board = String(lastLaundryToken).padStart(3, "0");
        laundryLine = fill(copy.laundryThroughLine,
          { token: board });
        laundryTokenText = fill(T.laundryBoard, { token: board });
      }
    }
    let messOnToday = [];
    const favourites = today?.mess?.favourites;
    if (lastMealData && Array.isArray(favourites)
        && favourites.length) {
      const dayIndex = (new Date().getDay() + 6) % 7;
      const todayText = lastMealData.meals
        .map((meal) => `${meal.dailyItems[dayIndex] || ""}, ${meal.shared}`)
        .join(", ").toLowerCase();
      messOnToday = favourites.filter((dish) =>
        todayText.includes(String(dish).toLowerCase()));
    }
    const live = {
      nextBus, laundryLine, laundryTokenText, messOnToday,
      todayKey: new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata", year: "numeric",
        month: "2-digit", day: "2-digit" }).format(new Date()),
      fmtDate: (iso) => new Date(`${iso}T00:00:00Z`)
        .toLocaleDateString("en-IN", { timeZone: "UTC",
          weekday: "short", day: "numeric", month: "short" }),
    };
    const lines = buildTodayLines(data, today, live, copy,
      formatTime);
    if (!lines.length) { slot.hidden = true; return; }
    const title = document.createElement("p");
    title.className = "home-day-summary-title";
    title.textContent = `${today ? copy.today.title : copy.title}`
      + ` · ${copy.intro}`;
    const nodes = [title, ...lines.map((line) => {
      const p = document.createElement("p");
      if (line.href) {
        const a = document.createElement("a");
        a.className = "home-day-summary-link";
        a.href = line.href;
        a.textContent = line.text;
        p.append(a);
      } else {
        p.textContent = line.text;
      }
      return p;
    })];
    // Copy today (HOME.daySummary.today.copy) in Today mode,
    // plain day copy in the fallback; never both at once.
    const todayCopy = today ? copy.today?.copy : null;
    const copyCfg = todayCopy
      ? (daySummaryState.todayCopyEnabled ? todayCopy : null)
      : (daySummaryState.copyEnabled ? copy.copy : null);
    if (copyCfg) {
      const row = document.createElement("p");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "home-day-summary-copy";
      button.textContent = copyCfg.button;
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.textContent = daySummaryState.copyStatus
        ? ` ${daySummaryState.copyStatus}` : "";
      button.addEventListener("click", async () => {
        try {
          const heading = todayCopy
            ? fill(todayCopy.heading, { date:
                new Intl.DateTimeFormat("en-IN", {
                  timeZone: "Asia/Kolkata", weekday: "short",
                  day: "numeric", month: "short",
                  year: "numeric" }).format(new Date()) })
            : copy.title;
          await navigator.clipboard.writeText(
            [heading, ...lines.map((line) => line.text)]
              .join("\n"));
          daySummaryState.copyStatus = copyCfg.copied;
          import("./supabase.js").then(({ supabase }) =>
            todayCopy
              ? supabase.rpc(RPCS.recordHomeTodayCopy,
                  { p_lines: lines.length })
              : supabase.rpc(RPCS.recordHomeDaySummaryCopy))
            .catch(() => {});
        } catch {
          daySummaryState.copyStatus = copyCfg.failed;
        }
        renderDaySummary();
      });
      row.append(button, status);
      nodes.push(row);
    }
    slot.replaceChildren(...nodes);
    slot.hidden = false;
    if (!daySummaryState.counted) {
      daySummaryState.counted = true;
      import("./supabase.js").then(({ supabase }) =>
        supabase.rpc(RPCS.recordHomeDaySummaryView,
          { p_rows: lines.length })).catch(() => {});
    }
    if (today && !daySummaryState.todayCounted) {
      daySummaryState.todayCounted = true;
      import("./supabase.js").then(({ supabase }) =>
        supabase.rpc(RPCS.recordHomeTodayCentreView,
          { p_rows: lines.length })).catch(() => {});
    }
  }
  void (async () => {
    if (!byId("homeDaySummary")) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      daySummaryState.loading = true;
      renderDaySummary();
      const [dayResult, todayResult, copySetting,
        todayCopySetting] =
        await Promise.all([
          supabase.rpc(RPCS.myHomeDaySummary),
          supabase.rpc(RPCS.myHomeTodayCentre),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS.homeDaySummaryCopyEnabled)
            .maybeSingle(),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS.homeTodayCopyEnabled)
            .maybeSingle(),
        ]);
      daySummaryState.loading = false;
      if (dayResult.error || !dayResult.data
          || dayResult.data.enabled === false) {
        const slot = byId("homeDaySummary");
        if (slot) slot.hidden = true;
        return;
      }
      if (!copySetting.error)
        daySummaryState.copyEnabled =
          copySetting.data?.value !== "false";
      if (!todayCopySetting.error)
        daySummaryState.todayCopyEnabled =
          todayCopySetting.data?.value !== "false";
      daySummaryState.data = dayResult.data;
      daySummaryState.today = !todayResult.error
        && todayResult.data?.enabled ? todayResult.data : null;
      renderDaySummary();
    } catch (error) {
      daySummaryState.loading = false;
      const slot = byId("homeDaySummary");
      if (slot && !daySummaryState.data) slot.hidden = true;
      console.warn("Day summary could not load.", error);
    }
  })();
  // Weekly review (HOME.weeklyReview): your own Mon\u2013Sun
  // summary across features from the own-only RPC. Signed-out
  // / off shows nothing; only views + rows are counted.
  function buildWeeklyReviewLines(data, copy) {
    const fill = (text, values) => Object.entries(values).reduce(
      (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
      text ?? "");
    const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
    const lines = [];
    const s = data.study;
    if (s && (s.minutes > 0 || s.sessions > 0)) {
      lines.push(fill(copy.studyLine, s));
      if (s.prevMinutes > 0)
        lines.push(fill(copy.studyCompare,
          { change: signed(s.minutes - s.prevMinutes), prev: s.prevMinutes }));
    }
    const a = data.assignments;
    if (a && (a.done > 0 || a.open > 0))
      lines.push(fill(copy.assignmentsLine,
        { done: a.done, open: a.open, due: a.dueThisWeek ?? a.dueThisMonth }));
    const f = data.flashcards;
    if (f && (f.reviewed > 0 || f.dueNow > 0))
      lines.push(fill(copy.flashcardsLine,
        { reviewed: f.reviewed, due: f.dueNow }));
    const c = data.coding;
    if (c && (c.problems > 0 || c.cfChange || c.lcChange)) {
      if (c.problems > 0) {
        lines.push(fill(copy.codingLine, { problems: c.problems }));
        if (c.prevProblems > 0)
          lines.push(fill(copy.codingCompare,
            { change: signed(c.problems - c.prevProblems),
              prev: c.prevProblems }));
      }
      if (c.cfChange) lines.push(fill(copy.ratingLine,
        { platform: copy.codeforces, change: signed(c.cfChange) }));
      if (c.lcChange) lines.push(fill(copy.ratingLine,
        { platform: copy.leetcode, change: signed(c.lcChange) }));
    }
    const g = data.games;
    if (g && g.plays > 0) {
      lines.push(fill(copy.gamesLine, g));
      if (g.prevPlays > 0)
        lines.push(fill(copy.gamesCompare,
          { change: signed(g.plays - g.prevPlays), prev: g.prevPlays }));
    }
    const sp = data.split;
    if (sp && sp.expenses > 0)
      lines.push(fill(copy.splitLine, { expenses: sp.expenses,
        total: Math.abs(Number(sp.total) || 0).toLocaleString("en-IN",
          { maximumFractionDigits: Number(sp.total) % 1 ? 2 : 0 }) }));
    const m = data.messages;
    if (m && m.sent > 0) {
      lines.push(fill(copy.messagesLine, { sent: m.sent }));
      if (m.prevSent > 0)
        lines.push(fill(copy.messagesCompare,
          { change: signed(m.sent - m.prevSent), prev: m.prevSent }));
    }
    if (!lines.length) lines.push(copy.emptyLine);
    return lines;
  }
  void (async () => {
    const slot = byId("homeWeeklyReview");
    if (!slot || !HOME.weeklyReview) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const [{ data, error }, copySetting] = await Promise.all([
        supabase.rpc(RPCS.myHomeWeeklyReview),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.homeWeeklyReviewCopyEnabled)
          .maybeSingle(),
      ]);
      if (error || !data || data.enabled === false) return;
      const copy = HOME.weeklyReview;
      const day = (iso) => new Date(`${iso}T00:00:00`)
        .toLocaleDateString("en-IN", { day: "numeric", month: "short" });
      const lines = buildWeeklyReviewLines(data, copy);
      const title = document.createElement("p");
      title.className = "home-day-summary-title";
      title.textContent = `${copy.title} \u00b7 ${copy.intro}`;
      const range = document.createElement("p");
      range.textContent = copy.rangeLine
        .replace("{start}", day(data.weekStart))
        .replace("{end}", day(data.weekEnd));
      const nodes = [title, range, ...lines.map((line) => {
        const p = document.createElement("p");
        p.textContent = line;
        return p;
      })];
      if (copy.copy && (copySetting.error
          || copySetting.data?.value !== "false")) {
        const row = document.createElement("p");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "home-day-summary-copy";
        button.textContent = copy.copy.button;
        const status = document.createElement("span");
        status.setAttribute("role", "status");
        button.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(
              [copy.title, range.textContent, ...lines].join("\n"));
            status.textContent = ` ${copy.copy.copied}`;
            void supabase.rpc(RPCS.recordHomeWeeklyReviewCopy);
          } catch {
            status.textContent = ` ${copy.copy.failed}`;
          }
        });
        row.append(button, status);
        nodes.push(row);
      }
      slot.replaceChildren(...nodes);
      slot.hidden = false;
      void supabase.rpc(RPCS.recordHomeWeeklyReviewView,
        { p_rows: lines.length });
    } catch (error) {
      console.warn("Weekly review could not load.", error);
    }
  })();
  // Weekly goals planner (HOME.weeklyGoals): your own
  // Mon–Sun (IST) goals. Auto kinds read your existing
  // activity server-side; custom/source-off goals take
  // manual check-ins. Own-only, live refresh, honest
  // loading/empty/failed. Text via textContent only.
  function weeklyGoalPercent(progress, target) {
    if (!target || target <= 0) return 0;
    return Math.min(100,
      Math.round((Number(progress) || 0) * 100 / target));
  }
  function weeklyGoalRemaining(progress, target) {
    return Math.max((Number(target) || 0)
      - (Number(progress) || 0), 0);
  }
  function weeklyGoalCarryTarget(progress, target) {
    return weeklyGoalRemaining(progress, target);
  }
  function weeklyGoalKind(kinds, id) {
    return (kinds ?? []).find((kind) => kind.id === id)
      ?? null;
  }
  // Weekly goals kind filter (v591 SMALL) pure helpers
  // (unit-tested by extraction): kinds present in your
  // own goals in central order, and filtering a list by
  // the picked kind ("all" keeps everything).
  function weeklyGoalKindsPresent(kinds, goals, history) {
    const present = new Set([...(goals ?? []),
      ...(history ?? [])].map((goal) => goal.kind));
    return (kinds ?? [])
      .filter((kind) => present.has(kind.id));
  }
  function filterWeeklyGoalsByKind(goals, kindId, allId) {
    if (!kindId || kindId === allId) return goals ?? [];
    return (goals ?? [])
      .filter((goal) => goal.kind === kindId);
  }
  void (async () => {
    const slot = byId("homeWeeklyGoals");
    const copy = HOME.weeklyGoals;
    if (!slot || !copy) return;
    const fill = (text, values) => Object.entries(values)
      .reduce((out, [key, value]) =>
        out.replaceAll(`{${key}}`, String(value ?? "")),
        text ?? "");
    const day = (iso) => new Date(`${iso}T00:00:00`)
      .toLocaleDateString("en-IN",
        { day: "numeric", month: "short" });
    const line = (text, cls) => {
      const el = document.createElement("p");
      if (cls) el.className = cls;
      el.textContent = text ?? "";
      return el;
    };
    const plainButton = (label, onClick) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "home-day-summary-copy";
      button.textContent = label ?? "";
      button.addEventListener("click", onClick);
      return button;
    };
    let supabase = null;
    let state = null;
    let status = "";
    let editingId = null;
    let dirty = false;
    let kindFilter = copy.kindFilter?.allId ?? "all";
    let kindFilterEnabled = true;
    let signature = "";
    const goalTitle = (goal) => goal.title
      || weeklyGoalKind(copy.kinds, goal.kind)?.label
      || goal.kind;

    async function act(rpc, args, doneText) {
      const { data, error } = await supabase.rpc(rpc, args);
      if (error || data?.ok === false) {
        status = copy.saveFailed;
        render();
        return false;
      }
      status = doneText ?? "";
      editingId = null;
      dirty = false;
      signature = "";
      await load();
      return true;
    }

    function goalForm(goal) {
      const form = document.createElement("form");
      form.className = "home-weekly-goals-form";
      const kind = document.createElement("select");
      kind.setAttribute("aria-label", copy.kindLabel ?? "");
      for (const item of copy.kinds ?? []) {
        const option = document.createElement("option");
        option.value = item.id;
        option.textContent = item.label;
        kind.append(option);
      }
      kind.value = goal?.kind
        ?? (copy.kinds ?? [])[0]?.id ?? "";
      const title = document.createElement("input");
      title.type = "text";
      title.value = goal?.title ?? "";
      title.maxLength = copy.maxTitle ?? 80;
      title.placeholder = copy.titlePlaceholder ?? "";
      const target = document.createElement("input");
      target.type = "number";
      target.required = true;
      const unit = document.createElement("input");
      unit.type = "text";
      unit.maxLength = copy.maxUnit ?? 24;
      unit.placeholder = copy.unitPlaceholder ?? "";
      unit.setAttribute("aria-label", copy.unitLabel ?? "");
      const carry = document.createElement("input");
      carry.type = "checkbox";
      carry.checked = Boolean(goal?.carryOver);
      const carryLabel = document.createElement("label");
      carryLabel.append(carry,
        document.createTextNode(` ${copy.carryLabel ?? ""}`));
      const syncKind = (resetTarget) => {
        const item = weeklyGoalKind(copy.kinds, kind.value);
        if (!item) return;
        target.min = item.minTarget;
        target.max = item.maxTarget;
        if (resetTarget) target.value = item.defaultTarget;
        unit.value = item.auto ? item.unit
          : (goal?.kind === "custom" ? goal.unit : unit.value);
        unit.disabled = Boolean(item.auto);
        title.required = !item.auto;
        title.setAttribute("aria-label",
          item.auto ? copy.titleLabel : copy.customTitleLabel);
      };
      target.value = goal?.target ?? "";
      syncKind(!goal);
      if (goal) target.value = goal.target;
      kind.addEventListener("change", () => syncKind(true));
      const save = document.createElement("button");
      save.type = "submit";
      save.className = "home-day-summary-copy";
      save.textContent = goal ? copy.saveLabel : copy.addLabel;
      form.append(kind, title, target, unit, carryLabel, save);
      if (goal) {
        form.append(plainButton(copy.cancelLabel, () => {
          editingId = null; dirty = false; render();
        }));
      }
      form.addEventListener("input", () => { dirty = true; });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        void act(RPCS.saveMyHomeWeeklyGoal, {
          p_id: goal?.id ?? null,
          p_kind: kind.value,
          p_title: title.value.trim(),
          p_target: Number(target.value),
          p_unit: unit.value.trim(),
          p_carry_over: carry.checked,
        }, copy.savedLabel);
      });
      return form;
    }

    function goalRow(goal) {
      const box = document.createElement("div");
      const values = {
        title: goalTitle(goal),
        progress: goal.progress, target: goal.target,
        unit: goal.unit,
        percent: weeklyGoalPercent(goal.progress,
          goal.target),
      };
      box.append(line(goal.done
        ? fill(copy.doneLine, values)
        : fill(copy.progressLine, values)));
      const notes = [goal.auto ? copy.autoNote
        : copy.manualNote];
      if (goal.carryOver) notes.push(copy.carryNote);
      box.append(line(notes.join(" ")));
      if (editingId === goal.id) {
        box.append(goalForm(goal));
        return box;
      }
      const actions = line("");
      if (!goal.auto) {
        const amount = document.createElement("input");
        amount.type = "number";
        amount.className = "home-weekly-goals-amount";
        amount.min = copy.minCheckIn;
        amount.max = copy.maxCheckIn;
        amount.value = copy.defaultCheckIn;
        amount.setAttribute("aria-label",
          copy.checkInAmountLabel ?? "");
        actions.append(amount, plainButton(
          copy.checkInLabel, () => void act(
            RPCS.checkInMyHomeWeeklyGoal,
            { p_id: goal.id,
              p_amount: Number(amount.value) },
            copy.checkedInLabel)),
          document.createTextNode(" "));
      }
      actions.append(
        plainButton(copy.editLabel, () => {
          editingId = goal.id; dirty = true; render();
        }),
        document.createTextNode(" "),
        plainButton(copy.deleteLabel, () => void act(
          RPCS.deleteMyHomeWeeklyGoal, { p_id: goal.id },
          copy.deletedLabel)));
      box.append(actions);
      return box;
    }

    function render() {
      if (!state) {
        slot.replaceChildren(
          line(`${copy.title} · ${copy.intro}`,
            "home-day-summary-title"),
          line(copy.loading));
        slot.hidden = false;
        return;
      }
      if (state.enabled === false) {
        slot.hidden = true;
        return;
      }
      const nodes = [
        line(`${copy.title} · ${copy.intro}`,
          "home-day-summary-title"),
        line(fill(copy.rangeLine, {
          start: day(state.weekStart),
          end: day(state.weekEnd),
        })),
      ];
      if (status) {
        const statusLine = line(status);
        statusLine.setAttribute("role", "status");
        nodes.push(statusLine);
      }
      if (state.failed) {
        nodes.push(line(copy.failed),
          plainButton(copy.retryLabel, () => {
            state = null; signature = ""; render();
            void load();
          }));
        slot.replaceChildren(...nodes);
        slot.hidden = false;
        return;
      }
      const goals = state.goals ?? [];
      const historyAll = state.history ?? [];
      const filterCfg = copy.kindFilter ?? {};
      const presentKinds = kindFilterEnabled
        ? weeklyGoalKindsPresent(copy.kinds, goals,
            historyAll)
        : [];
      if (presentKinds.length
          && kindFilter !== filterCfg.allId
          && !presentKinds.some(
            (kind) => kind.id === kindFilter)) {
        kindFilter = filterCfg.allId;
      }
      if (presentKinds.length) {
        const row = line("", "home-weekly-goals-filter");
        row.setAttribute("aria-label",
          filterCfg.label ?? "");
        const addFilter = (id, label) => {
          const button = plainButton(label, () => {
            if (kindFilter === id) return;
            kindFilter = id;
            render();
            void supabase?.rpc(
              RPCS.recordHomeWeeklyGoalsKindFilter)
              ?.then(() => {}, () => {});
          });
          button.setAttribute("aria-pressed",
            String(kindFilter === id));
          row.append(button,
            document.createTextNode(" "));
        };
        addFilter(filterCfg.allId, filterCfg.allLabel);
        for (const kind of presentKinds)
          addFilter(kind.id, kind.label);
        nodes.push(row);
      }
      const visibleGoals = filterWeeklyGoalsByKind(
        goals, kindFilter, filterCfg.allId);
      if (!goals.length) nodes.push(line(copy.empty));
      else if (!visibleGoals.length)
        nodes.push(line(filterCfg.empty));
      for (const goal of visibleGoals)
        nodes.push(goalRow(goal));
      if (editingId === null) {
        if (goals.length >= (copy.maxGoalsPerWeek ?? 12)) {
          nodes.push(line(copy.limitLabel));
        } else {
          nodes.push(goalForm(null));
        }
      }
      const history = filterWeeklyGoalsByKind(
        historyAll, kindFilter, filterCfg.allId);
      if (historyAll.length && !history.length) {
        nodes.push(line(copy.historyTitle,
          "home-day-summary-title"),
          line(filterCfg.historyEmpty));
      }
      if (history.length) {
        nodes.push(line(copy.historyTitle,
          "home-day-summary-title"));
        for (const goal of history) {
          nodes.push(line(fill(goal.done
            ? copy.historyDoneLine : copy.historyLine, {
            week: day(goal.weekStart),
            title: goalTitle(goal),
            progress: goal.progress,
            target: goal.target, unit: goal.unit,
          })));
        }
      }
      slot.replaceChildren(...nodes);
      slot.hidden = false;
    }

    async function load() {
      const { data, error } = await supabase.rpc(
        RPCS.myHomeWeeklyGoals);
      if (error || !data) {
        if (!state || state.failed) {
          state = { failed: true };
          render();
        }
        return;
      }
      const next = JSON.stringify(data);
      if (next === signature) return;
      signature = next;
      state = data;
      if (!dirty) render();
    }

    try {
      ({ supabase } = await import("./supabase.js"));
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      try {
        const { data: filterSetting } = await supabase
          .from(TABLES.siteSettings).select("value")
          .eq("key",
            SITE_SETTING_KEYS
              .homeWeeklyGoalsKindFilterEnabled)
          .maybeSingle();
        kindFilterEnabled =
          filterSetting?.value !== "false";
        if (!kindFilterEnabled)
          kindFilter = copy.kindFilter?.allId ?? "all";
      } catch { /* filter stays on if unreadable */ }
      render();
      await load();
      try {
        const channel = supabase.channel(
          `${CHANNELS.homeWeeklyGoalsLive}:${
            sessionData.session.user.id}:${Math.random()}`);
        channel.on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.homeWeeklyGoals },
          () => void load());
        channel.subscribe();
      } catch { /* polling below covers realtime failure */ }
      window.setInterval(() => {
        if (!document.hidden && slot.isConnected) {
          void load();
        }
      }, Math.max(5000, Number(copy.refreshMs) || 60000));
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && slot.isConnected) {
          void load();
        }
      });
    } catch (error) {
      console.warn("Weekly goals could not load.", error);
      state = { failed: true };
      render();
    }
  })();
  // Monthly review (HOME.monthlyReview): your own current
  // calendar month (IST) summary across features from the
  // own-only RPC, same line builder as the weekly review.
  // Signed-out / off shows nothing; only views + rows counted.
  void (async () => {
    const slot = byId("homeMonthlyReview");
    if (!slot || !HOME.monthlyReview) return;
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      const [{ data, error }, copySetting] = await Promise.all([
        supabase.rpc(RPCS.myHomeMonthlyReview),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.homeMonthlyReviewCopyEnabled)
          .maybeSingle(),
      ]);
      if (error || !data || data.enabled === false) return;
      const copy = HOME.monthlyReview;
      const day = (iso) => new Date(`${iso}T00:00:00`)
        .toLocaleDateString("en-IN", { day: "numeric", month: "short" });
      const lines = buildWeeklyReviewLines(data, copy);
      const title = document.createElement("p");
      title.className = "home-day-summary-title";
      title.textContent = `${copy.title} \u00b7 ${copy.intro}`;
      const range = document.createElement("p");
      range.textContent = copy.rangeLine
        .replace("{start}", day(data.monthStart))
        .replace("{end}", day(data.monthEnd));
      const nodes = [title, range, ...lines.map((line) => {
        const p = document.createElement("p");
        p.textContent = line;
        return p;
      })];
      if (copy.copy && (copySetting.error
          || copySetting.data?.value !== "false")) {
        const row = document.createElement("p");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "home-day-summary-copy";
        button.textContent = copy.copy.button;
        const status = document.createElement("span");
        status.setAttribute("role", "status");
        button.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(
              [copy.title, range.textContent, ...lines].join("\n"));
            status.textContent = ` ${copy.copy.copied}`;
            void supabase.rpc(RPCS.recordHomeMonthlyReviewCopy);
          } catch {
            status.textContent = ` ${copy.copy.failed}`;
          }
        });
        row.append(button, status);
        nodes.push(row);
      }
      slot.replaceChildren(...nodes);
      slot.hidden = false;
      void supabase.rpc(RPCS.recordHomeMonthlyReviewView,
        { p_rows: lines.length });
    } catch (error) {
      console.warn("Monthly review could not load.", error);
    }
  })();

  // Group plans overview (HOME.groupPlans): your own/member
  // upcoming group plans across sections from the member-
  // only RPC, plain lines linking to each section. Signed-
  // out / off shows nothing; live refresh on the central
  // tick and when the tab returns, counting views once.
  function groupPlanLine(plan, copy) {
    const kind = copy.kinds?.[plan.kind] ?? {};
    const when = [plan.date, plan.time].filter(Boolean).join(" ");
    const parts = [plan.title
      ? (copy.line ?? "{label}: {title}")
        .replace("{label}", kind.label ?? plan.kind ?? "")
        .replace("{title}", plan.title)
      : (kind.label ?? plan.kind ?? "")];
    if (when) parts.push(when);
    if (plan.subtitle) parts.push(plan.subtitle);
    return parts.filter(Boolean).join(" \u00b7 ");
  }
  void (async () => {
    const slot = byId("homeGroupPlans");
    if (!slot || !HOME.groupPlans) return;
    const copy = HOME.groupPlans;
    let counted = false, inFlight = false, signedIn = false;
    let copyStatus = "";
    let selectedKind = "all";
    const render = (nodes) => {
      slot.replaceChildren(...nodes);
      slot.hidden = false;
    };
    const titleNode = () => {
      const title = document.createElement("p");
      title.className = "home-day-summary-title";
      title.textContent = `${copy.title} \u00b7 ${copy.intro}`;
      return title;
    };
    const load = async () => {
      if (inFlight || !signedIn) return;
      inFlight = true;
      try {
        const { supabase } = await import("./supabase.js");
        const [{ data, error }, copySetting, filterSetting] =
          await Promise.all([
          supabase.rpc(RPCS.myHomeGroupPlans,
            { p_count_view: !counted }),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS.homeGroupPlansCopyEnabled)
            .maybeSingle(),
          supabase.from(TABLES.siteSettings).select("value")
            .eq("key", SITE_SETTING_KEYS.homeGroupPlansFilterEnabled)
            .maybeSingle(),
        ]);
        if (error || !data) {
          if (!counted) {
            const failed = document.createElement("p");
            failed.textContent = copy.failed;
            render([titleNode(), failed]);
          }
          return;
        }
        if (data.enabled === false) { slot.hidden = true; return; }
        counted = true;
        const plans = Array.isArray(data.plans) ? data.plans : [];
        const filterOn = Boolean(copy.filter)
          && (filterSetting.error
            || filterSetting.data?.value !== "false");
        const presentKinds = Object.keys(copy.kinds ?? {})
          .filter((kind) => plans.some((plan) => plan.kind === kind));
        if (!filterOn || (selectedKind !== "all"
            && !presentKinds.includes(selectedKind))) {
          selectedKind = "all";
        }
        const shown = selectedKind === "all" ? plans
          : plans.filter((plan) => plan.kind === selectedKind);
        const nodes = [titleNode()];
        if (filterOn && plans.length) {
          const row = document.createElement("p");
          row.className = "home-group-plans-filter";
          ["all", ...presentKinds].forEach((kind) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "home-day-summary-copy";
            const active = kind === selectedKind;
            button.setAttribute("aria-pressed", String(active));
            button.textContent = (kind === "all"
              ? copy.filter.allLabel
              : copy.kinds[kind]?.label ?? kind)
              + (active ? copy.filter.activeSuffix : "");
            button.addEventListener("click", () => {
              if (selectedKind === kind) return;
              selectedKind = kind;
              void supabase.rpc(RPCS.recordHomeGroupPlansFilter,
                { p_kind: kind });
              void load();
            });
            row.append(button);
          });
          nodes.push(row);
        }
        if (!plans.length) {
          const empty = document.createElement("p");
          empty.textContent = copy.empty;
          nodes.push(empty);
        } else if (!shown.length) {
          const empty = document.createElement("p");
          empty.textContent = copy.filter?.emptyFiltered ?? copy.empty;
          nodes.push(empty);
        }
        shown.forEach((plan) => {
          const p = document.createElement("p");
          const link = document.createElement("a");
          link.className = "home-day-summary-link";
          link.href = copy.kinds?.[plan.kind]?.href ?? "/";
          link.textContent = groupPlanLine(plan, copy);
          p.append(link);
          nodes.push(p);
        });
        if (shown.length && copy.copy && (copySetting.error
            || copySetting.data?.value !== "false")) {
          const row = document.createElement("p");
          const button = document.createElement("button");
          button.type = "button";
          button.className = "home-day-summary-copy";
          button.textContent = copy.copy.button;
          const status = document.createElement("span");
          status.setAttribute("role", "status");
          status.textContent = copyStatus;
          button.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(
                [copy.copy.heading,
                  ...shown.map((plan) =>
                    groupPlanLine(plan, copy))].join("\n"));
              copyStatus = ` ${copy.copy.copied}`;
              void supabase.rpc(RPCS.recordHomeGroupPlansCopy);
            } catch {
              copyStatus = ` ${copy.copy.failed}`;
            }
            status.textContent = copyStatus;
          });
          row.append(button, status);
          nodes.push(row);
        }
        render(nodes);
      } catch (error) {
        console.warn("Group plans could not load.", error);
      } finally {
        inFlight = false;
      }
    };
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      signedIn = true;
      const loading = document.createElement("p");
      loading.textContent = copy.loading;
      render([titleNode(), loading]);
      await load();
      window.setInterval(() => { void load(); }, LIVE.homeTickMs);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void load();
      });
    } catch (error) {
      console.warn("Group plans could not load.", error);
    }
  })();

  // Feature shortcuts (HOME.featureShortcuts, v567 BIG):
  // your own pinned features from the About directory plus
  // recently opened features, plain links; unpin here or
  // on About. Copy shortcuts (v567 SMALL) copies pinned
  // lines clipboard-only. Signed-out / off shows nothing.
  // Pure row resolve (unit-tested by extraction): keep
  // only rows still in the central registry, with the
  // section label/path from the registry.
  function resolveShortcutRows(rows, sections) {
    const byIdMap = new Map(sections.map((s) => [s.id, s]));
    return (Array.isArray(rows) ? rows : [])
      .map((row) => {
        const section = byIdMap.get(row?.section);
        if (!section || !section.features.includes(row?.feature)) {
          return null;
        }
        return { section: section.id, feature: row.feature,
          label: section.label, path: section.path,
          visibilityKey: section.visibilityKey };
      })
      .filter(Boolean);
  }
  // Pure copy text (unit-tested by extraction).
  function buildShortcutsCopyText(pinned, copy) {
    return [copy.heading, ...pinned.map((row) =>
      copy.line.replace("{feature}", row.feature)
        .replace("{section}", row.label))].join("\n");
  }
  void (async () => {
    const slot = byId("homeFeatureShortcuts");
    if (!slot || !HOME.featureShortcuts) return;
    const copy = HOME.featureShortcuts;
    let counted = false, inFlight = false, signedIn = false;
    let copyStatus = "", pinStatus = "";
    const render = (nodes) => {
      slot.replaceChildren(...nodes);
      slot.hidden = false;
    };
    const titleNode = () => {
      const title = document.createElement("p");
      title.className = "home-day-summary-title";
      title.textContent = `${copy.title} \u00b7 ${copy.intro}`;
      return title;
    };
    const load = async () => {
      if (inFlight || !signedIn) return;
      inFlight = true;
      try {
        const { supabase } = await import("./supabase.js");
        const { data, error } = await supabase.rpc(
          RPCS.myFeatureShortcuts, { p_count_view: !counted });
        if (error || !data) {
          if (!counted) {
            const failed = document.createElement("p");
            failed.textContent = copy.failed;
            render([titleNode(), failed]);
          }
          return;
        }
        if (data.enabled === false) { slot.hidden = true; return; }
        counted = true;
        const pinned = resolveShortcutRows(data.pinned,
          FEATURE_SECTIONS);
        const pinnedKeys = new Set(pinned.map(
          (row) => `${row.section}|${row.feature}`));
        const recent = resolveShortcutRows(data.recent,
          FEATURE_SECTIONS)
          .filter((row) => !pinnedKeys.has(
            `${row.section}|${row.feature}`))
          .slice(0, copy.recentLimit);
        const nodes = [titleNode()];
        const lineNode = (row, withUnpin) => {
          const p = document.createElement("p");
          if (row.visibilityKey) p.dataset.feature = row.visibilityKey;
          const link = document.createElement("a");
          link.className = "home-day-summary-link";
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
          if (withUnpin) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "home-day-summary-copy";
            button.textContent = ` ${copy.unpin}`;
            button.addEventListener("click", async () => {
              button.disabled = true;
              const { data: result, error: pinError } =
                await supabase.rpc(RPCS.setFeatureShortcutPin,
                  { p_section: row.section,
                    p_feature: row.feature, p_pinned: false });
              if (pinError || result?.ok === false) {
                pinStatus = copy.pinFailed;
                button.disabled = false;
                void load();
                return;
              }
              pinStatus = "";
              void load();
            });
            p.append(button);
          }
          return p;
        };
        const heading = (text) => {
          const p = document.createElement("p");
          p.className = "home-day-summary-title";
          p.textContent = text;
          return p;
        };
        if (pinned.length) {
          nodes.push(heading(copy.pinnedTitle));
          pinned.forEach((row) => nodes.push(lineNode(row, true)));
        } else {
          const empty = document.createElement("p");
          empty.textContent = `${copy.empty} `;
          const link = document.createElement("a");
          link.className = "home-day-summary-link";
          link.href = copy.aboutPath;
          link.textContent = copy.emptyLink;
          empty.append(link);
          nodes.push(empty);
        }
        if (recent.length) {
          nodes.push(heading(copy.recentTitle));
          recent.forEach((row) => nodes.push(lineNode(row, false)));
        }
        if (pinStatus) {
          const status = document.createElement("p");
          status.setAttribute("role", "status");
          status.textContent = pinStatus;
          nodes.push(status);
        }
        if (pinned.length && copy.copy
            && data.copyEnabled !== false) {
          const row = document.createElement("p");
          const button = document.createElement("button");
          button.type = "button";
          button.className = "home-day-summary-copy";
          button.textContent = copy.copy.button;
          const status = document.createElement("span");
          status.setAttribute("role", "status");
          status.textContent = copyStatus;
          button.addEventListener("click", async () => {
            const text = buildShortcutsCopyText(pinned, copy.copy);
            try {
              await navigator.clipboard.writeText(text);
              copyStatus = ` ${copy.copy.copied}`;
              void supabase.rpc(RPCS.recordHomeShortcutsCopy,
                { p_lines: text.split("\n").length,
                  p_features: pinned.length });
            } catch {
              copyStatus = ` ${copy.copy.failed}`;
            }
            status.textContent = copyStatus;
          });
          row.append(button, status);
          nodes.push(row);
        }
        render(nodes);
      } catch (error) {
        console.warn("Feature shortcuts could not load.", error);
      } finally {
        inFlight = false;
      }
    };
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      signedIn = true;
      const loading = document.createElement("p");
      loading.textContent = copy.loading;
      render([titleNode(), loading]);
      await load();
      window.setInterval(() => { void load(); }, LIVE.homeTickMs);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void load();
      });
    } catch (error) {
      console.warn("Feature shortcuts could not load.", error);
    }
  })();

  // Feature suggestions (HOME.featureSuggestions, v570
  // BIG): personalised plain lines from your own pinned /
  // recently opened features and group plan kinds, each
  // with why plus Pin, Open and Dismiss. Signed-out / off
  // shows nothing; live refresh on the central tick.
  // Pure ranking (unit-tested by extraction): score each
  // section from own signals, suggest registry features
  // in those sections that are not pinned, not recently
  // opened and not dismissed, best sections first with a
  // per-section cap so suggestions span sections.
  function buildFeatureSuggestions(data, sections, copy, kinds) {
    const weights = copy.weights ?? {};
    const byIdMap = new Map(sections.map((s) => [s.id, s]));
    const byPath = new Map(sections.map((s) => [s.path, s]));
    const key = (row) => `${row.section}|${row.feature}`;
    const known = new Set([
      ...(data?.pinned ?? []).map(key),
      ...(data?.recent ?? []).map(key),
      ...(data?.dismissed ?? []).map(key),
    ]);
    const signals = new Map();
    const signal = (sectionId) => {
      if (!signals.has(sectionId)) {
        signals.set(sectionId,
          { score: 0, recentFeature: "", planKind: "" });
      }
      return signals.get(sectionId);
    };
    for (const row of data?.pinned ?? []) {
      if (byIdMap.has(row.section)) {
        signal(row.section).score += weights.pinned ?? 0;
      }
    }
    for (const row of data?.recent ?? []) {
      if (!byIdMap.has(row.section)) continue;
      const entry = signal(row.section);
      entry.score += (weights.recent ?? 0)
        + Math.min(row.opens ?? 0, weights.openCap ?? 0)
          * (weights.open ?? 0);
      if (!entry.recentFeature) entry.recentFeature = row.feature;
    }
    for (const kind of data?.planKinds ?? []) {
      const section = byPath.get(kinds?.[kind]?.href);
      if (!section) continue;
      const entry = signal(section.id);
      entry.score += weights.plan ?? 0;
      if (!entry.planKind) entry.planKind = kind;
    }
    const candidates = [];
    sections.forEach((section, sectionIndex) => {
      const entry = signals.get(section.id);
      if (!entry || entry.score <= 0) return;
      const reason = entry.recentFeature
        ? copy.reasonRecent.replace("{feature}",
            entry.recentFeature)
        : entry.planKind
          ? copy.reasonPlan
              .replace("{kind}",
                kinds?.[entry.planKind]?.label ?? entry.planKind)
              .replace("{section}", section.label)
          : copy.reasonPinned.replace("{section}", section.label);
      section.features.forEach((feature, featureIndex) => {
        if (known.has(`${section.id}|${feature}`)) return;
        candidates.push({ section: section.id, feature,
          label: section.label, path: section.path,
          visibilityKey: section.visibilityKey, reason,
          score: entry.score, sectionIndex, featureIndex });
      });
    });
    candidates.sort((a, b) => b.score - a.score
      || a.sectionIndex - b.sectionIndex
      || a.featureIndex - b.featureIndex);
    const picked = [];
    const perSection = new Map();
    for (const row of candidates) {
      if (picked.length >= copy.limit) break;
      if ((perSection.get(row.section) ?? 0)
          >= copy.maxPerSection) continue;
      perSection.set(row.section,
        (perSection.get(row.section) ?? 0) + 1);
      picked.push(row);
    }
    for (const row of candidates) {
      if (picked.length >= copy.limit) break;
      if (!picked.includes(row)) picked.push(row);
    }
    return picked;
  }
  void (async () => {
    const slot = byId("homeFeatureSuggestions");
    if (!slot || !HOME.featureSuggestions) return;
    const copy = HOME.featureSuggestions;
    let counted = false, inFlight = false, signedIn = false;
    let status = "";
    const render = (nodes) => {
      slot.replaceChildren(...nodes);
      slot.hidden = false;
    };
    const titleNode = () => {
      const title = document.createElement("p");
      title.className = "home-day-summary-title";
      title.textContent = `${copy.title} \u00b7 ${copy.intro}`;
      return title;
    };
    const load = async () => {
      if (inFlight || !signedIn) return;
      inFlight = true;
      try {
        const { supabase } = await import("./supabase.js");
        const { data, error } = await supabase.rpc(
          RPCS.myFeatureSuggestions, { p_count_view: !counted });
        if (error || !data) {
          if (!counted) {
            const failed = document.createElement("p");
            failed.textContent = copy.failed;
            render([titleNode(), failed]);
          }
          return;
        }
        if (data.enabled === false) { slot.hidden = true; return; }
        const suggestions = buildFeatureSuggestions(
          data, FEATURE_SECTIONS, copy, HOME.groupPlans.kinds);
        if (!counted && suggestions.length) {
          void supabase.rpc(RPCS.recordFeatureSuggestionAction,
            { p_action: "shown", p_count: suggestions.length })
            .then(() => {}, () => {});
        }
        counted = true;
        const nodes = [titleNode()];
        if (!suggestions.length) {
          const empty = document.createElement("p");
          empty.textContent = `${copy.empty} `;
          const link = document.createElement("a");
          link.className = "home-day-summary-link";
          link.href = copy.aboutPath;
          link.textContent = copy.emptyLink;
          empty.append(link);
          nodes.push(empty);
        }
        for (const row of suggestions) {
          const p = document.createElement("p");
          if (row.visibilityKey) p.dataset.feature = row.visibilityKey;
          const text = document.createElement("span");
          text.textContent = `${copy.line
            .replace("{feature}", row.feature)
            .replace("{section}", row.label)} \u2014 ${row.reason} `;
          p.append(text);
          const pin = document.createElement("button");
          pin.type = "button";
          pin.className = "home-day-summary-copy";
          pin.textContent = copy.pin;
          pin.addEventListener("click", async () => {
            pin.disabled = true;
            const { data: result, error: pinError } =
              await supabase.rpc(RPCS.setFeatureShortcutPin,
                { p_section: row.section,
                  p_feature: row.feature, p_pinned: true });
            if (pinError || result?.ok === false) {
              status = copy.pinFailed;
              pin.disabled = false;
              void load();
              return;
            }
            status = "";
            void supabase.rpc(RPCS.recordFeatureSuggestionAction,
              { p_action: "pin", p_count: 1 })
              .then(() => {}, () => {});
            void load();
          });
          const open = document.createElement("a");
          open.className = "home-day-summary-link";
          open.href = row.path;
          open.textContent = ` ${copy.open}`;
          open.addEventListener("click", () => {
            void supabase.rpc(RPCS.recordFeatureShortcutOpen,
              { p_section: row.section, p_feature: row.feature })
              .then(() => {}, () => {});
            void supabase.rpc(RPCS.recordFeatureSuggestionAction,
              { p_action: "open", p_count: 1 })
              .then(() => {}, () => {});
          });
          const dismiss = document.createElement("button");
          dismiss.type = "button";
          dismiss.className = "home-day-summary-copy";
          dismiss.textContent = ` ${copy.dismiss}`;
          dismiss.addEventListener("click", async () => {
            dismiss.disabled = true;
            const { data: result, error: dismissError } =
              await supabase.rpc(RPCS.dismissFeatureSuggestion,
                { p_section: row.section, p_feature: row.feature });
            if (dismissError || result?.ok === false) {
              status = copy.dismissFailed;
              dismiss.disabled = false;
              void load();
              return;
            }
            status = "";
            void load();
          });
          p.append(pin, open, dismiss);
          nodes.push(p);
        }
        // Reset dismissed (v571 SMALL): plain control,
        // only when you have dismissals, clearing only
        // your own so they can be suggested again.
        if (copy.reset && data.resetEnabled !== false
            && (data.dismissed ?? []).length) {
          const resetRow = document.createElement("p");
          const reset = document.createElement("button");
          reset.type = "button";
          reset.className = "home-day-summary-copy";
          reset.textContent = copy.reset.label;
          reset.addEventListener("click", async () => {
            reset.disabled = true;
            const { data: result, error: resetError } =
              await supabase.rpc(
                RPCS.resetFeatureSuggestionDismissals);
            if (resetError || result?.ok === false) {
              status = copy.reset.failed;
              reset.disabled = false;
              void load();
              return;
            }
            status = copy.reset.done;
            void load();
          });
          resetRow.append(reset);
          nodes.push(resetRow);
        }
        if (status) {
          const statusNode = document.createElement("p");
          statusNode.setAttribute("role", "status");
          statusNode.textContent = status;
          nodes.push(statusNode);
        }
        render(nodes);
      } catch (error) {
        console.warn("Feature suggestions could not load.", error);
      } finally {
        inFlight = false;
      }
    };
    try {
      const { supabase } = await import("./supabase.js");
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) return;
      signedIn = true;
      const loading = document.createElement("p");
      loading.textContent = copy.loading;
      render([titleNode(), loading]);
      await load();
      window.setInterval(() => { void load(); }, LIVE.homeTickMs);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void load();
      });
    } catch (error) {
      console.warn("Feature suggestions could not load.", error);
    }
  })();
  // Panel layout customiser (HOME.panelLayout, v596 BIG):
  // reorder/hide/show your own Home panels from the one
  // central registry; panel rendering is untouched, only
  // node order and a hidden flag move. Admin default
  // applies until you save your own; reset returns to it.
  // Pure helpers (unit-tested by extraction): normalise,
  // move, toggle hidden.
  function normalizeHomePanelLayout(layout, panelIds) {
    const ids = panelIds ?? [];
    const seen = new Set();
    const order = [];
    for (const id of (Array.isArray(layout?.order)
        ? layout.order : [])) {
      if (ids.includes(id) && !seen.has(id)) {
        seen.add(id); order.push(id);
      }
    }
    for (const id of ids) {
      if (!seen.has(id)) order.push(id);
    }
    const hidden = [...new Set(
      (Array.isArray(layout?.hidden) ? layout.hidden : [])
        .filter((id) => ids.includes(id)))];
    return { order, hidden };
  }
  function moveHomePanel(layout, id, direction) {
    const order = [...(layout?.order ?? [])];
    const index = order.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) {
      return { order, hidden: [...(layout?.hidden ?? [])],
        moved: false };
    }
    [order[index], order[target]] =
      [order[target], order[index]];
    return { order, hidden: [...(layout?.hidden ?? [])],
      moved: true };
  }
  function toggleHomePanelHidden(layout, id) {
    const hidden = new Set(layout?.hidden ?? []);
    if (hidden.has(id)) hidden.delete(id);
    else hidden.add(id);
    return { order: [...(layout?.order ?? [])],
      hidden: [...hidden] };
  }
  // Preset layout (HOME.panelLayout.presets, v597
  // SMALL): a central preset's order/hidden, normalised
  // against the panel registry.
  function homePanelPresetLayout(preset, panelIds) {
    return normalizeHomePanelLayout(
      { order: preset?.[2] ?? [], hidden: preset?.[3] ?? [] },
      panelIds);
  }
  void (async () => {
    const copy = HOME.panelLayout;
    if (!copy?.panels?.length) return;
    const panelIds = copy.panels.map(([id]) => id);
    const labelOf = new Map(copy.panels.map(
      ([id, label]) => [id, label]));
    const nodeOf = (id) => {
      const selector = copy.panels.find(
        ([panelId]) => panelId === id)?.[2];
      return selector ? dashboard.querySelector(selector)
        ?? document.querySelector(selector) : null;
    };
    let enabled = true;
    let presetsEnabled = true;
    let signedIn = false;
    let supabase = null;
    let defaultLayout = normalizeHomePanelLayout(null,
      panelIds);
    let layout = defaultLayout;
    let ownSaved = false;
    let customising = false;
    let busy = false;
    let status = "";
    let counted = false;
    const host = document.createElement("section");
    host.className = "home-panel-layout";
    host.setAttribute("aria-label", copy.title ?? "");
    dashboard.prepend(host);
    const applyLayout = () => {
      for (const id of layout.order) {
        const node = nodeOf(id);
        if (!node) continue;
        node.dataset.homePanel = id;
        if (layout.hidden.includes(id)) {
          node.dataset.homePanelHidden = "true";
        } else {
          delete node.dataset.homePanelHidden;
        }
        dashboard.append(node);
      }
    };
    const plainButton = (label, onClick, pressed) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "home-day-summary-copy";
      button.textContent = label ?? "";
      if (pressed !== undefined) {
        button.setAttribute("aria-pressed",
          String(pressed));
      }
      button.disabled = busy;
      button.addEventListener("click", onClick);
      return button;
    };
    const render = () => {
      host.replaceChildren();
      if (!enabled || !signedIn) return;
      const row = document.createElement("p");
      row.className = "home-panel-layout-row";
      row.append(plainButton(
        customising ? copy.done : copy.customise, () => {
          customising = !customising;
          status = "";
          render();
        }, customising));
      host.append(row);
      if (!customising) return;
      const title = document.createElement("p");
      title.className = "home-day-summary-title";
      title.textContent = copy.title ?? "";
      const hint = document.createElement("p");
      hint.textContent = copy.hint ?? "";
      host.append(title, hint);
      if (presetsEnabled && copy.presets?.list?.length) {
        const presetRow = document.createElement("p");
        presetRow.className = "home-panel-layout-row";
        const presetLabel = document.createElement("span");
        presetLabel.textContent = copy.presets.label ?? "";
        presetRow.append(presetLabel);
        for (const preset of copy.presets.list) {
          const presetLayout = homePanelPresetLayout(
            preset, panelIds);
          const active = JSON.stringify(presetLayout)
            === JSON.stringify(layout);
          presetRow.append(plainButton(preset[1], () =>
            void change(presetLayout,
              (copy.presets.applied ?? "")
                .replace("{preset}", preset[1] ?? ""),
              true), active));
        }
        host.append(presetRow);
      }
      layout.order.forEach((id, index) => {
        const line = document.createElement("p");
        line.className = "home-panel-layout-row";
        const name = document.createElement("span");
        name.textContent = labelOf.get(id) ?? id;
        line.append(name);
        if (layout.hidden.includes(id)) {
          const tag = document.createElement("span");
          tag.className = "home-panel-layout-hidden-tag";
          tag.textContent = copy.hiddenTag ?? "";
          line.append(tag);
        }
        if (index > 0) {
          line.append(plainButton(copy.up, () =>
            void change(moveHomePanel(layout, id, -1))));
        }
        if (index < layout.order.length - 1) {
          line.append(plainButton(copy.down, () =>
            void change(moveHomePanel(layout, id, 1))));
        }
        line.append(plainButton(
          layout.hidden.includes(id) ? copy.show : copy.hide,
          () => void change(
            toggleHomePanelHidden(layout, id))));
        host.append(line);
      });
      const actions = document.createElement("p");
      actions.className = "home-panel-layout-row";
      actions.append(plainButton(copy.reset, () =>
        void reset()));
      host.append(actions);
      if (status) {
        const statusNode = document.createElement("p");
        statusNode.setAttribute("role", "status");
        statusNode.textContent = status;
        host.append(statusNode);
        if (status === copy.failed) {
          const retryRow = document.createElement("p");
          retryRow.className = "home-panel-layout-row";
          retryRow.append(plainButton(copy.retry,
            () => void load()));
          host.append(retryRow);
        }
      }
    };
    const change = async (next, doneStatus, isPreset) => {
      if (busy || !supabase) return;
      const previous = layout;
      layout = normalizeHomePanelLayout(next, panelIds);
      busy = true;
      applyLayout();
      render();
      try {
        const { data, error } = await supabase.rpc(
          RPCS.saveHomePanelLayout, { p_layout: layout });
        if (error || data?.ok === false) throw error;
        ownSaved = true;
        status = doneStatus ?? copy.saved ?? "";
        if (isPreset) {
          // Count the use only, never which preset.
          void supabase.rpc(
            RPCS.recordHomePanelLayoutPreset)
            .then(() => {}, () => {});
        }
      } catch {
        layout = previous;
        applyLayout();
        status = copy.saveFailed ?? "";
      } finally {
        busy = false;
        render();
      }
    };
    const reset = async () => {
      if (busy || !supabase) return;
      busy = true;
      render();
      try {
        const { data, error } = await supabase.rpc(
          RPCS.resetHomePanelLayout);
        if (error || data?.ok === false) throw error;
        ownSaved = false;
        layout = normalizeHomePanelLayout(
          data?.defaultLayout ?? defaultLayout, panelIds);
        applyLayout();
        status = copy.resetDone ?? "";
      } catch {
        status = copy.saveFailed ?? "";
      } finally {
        busy = false;
        render();
      }
    };
    const load = async () => {
      try {
        if (!supabase) {
          ({ supabase } = await import("./supabase.js"));
        }
        const { data: sessionData } =
          await supabase.auth.getSession();
        signedIn = Boolean(sessionData?.session?.user?.id);
        const { data: settings } = await supabase
          .from(TABLES.siteSettings).select("key,value")
          .in("key", [SITE_SETTING_KEYS.homePanelLayoutEnabled,
            SITE_SETTING_KEYS.homePanelLayoutDefault,
            SITE_SETTING_KEYS.homePanelLayoutPresetsEnabled]);
        for (const row of settings ?? []) {
          if (row.key
              === SITE_SETTING_KEYS.homePanelLayoutEnabled) {
            enabled = row.value !== "false";
          }
          if (row.key
              === SITE_SETTING_KEYS.homePanelLayoutPresetsEnabled) {
            presetsEnabled = row.value !== "false";
          }
          if (row.key
              === SITE_SETTING_KEYS.homePanelLayoutDefault) {
            try {
              defaultLayout = normalizeHomePanelLayout(
                JSON.parse(row.value), panelIds);
            } catch { /* central default stands */ }
          }
        }
        layout = defaultLayout;
        ownSaved = false;
        if (enabled && signedIn) {
          const { data, error } = await supabase.rpc(
            RPCS.myHomePanelLayout,
            { p_count_view: !counted });
          if (error || !data) throw error;
          counted = true;
          enabled = data.enabled !== false;
          if (data.defaultLayout) {
            defaultLayout = normalizeHomePanelLayout(
              data.defaultLayout, panelIds);
          }
          if (data.layout) {
            layout = normalizeHomePanelLayout(
              data.layout, panelIds);
            ownSaved = true;
          } else {
            layout = defaultLayout;
          }
          if (status === copy.failed) status = "";
        }
      } catch (error) {
        console.warn("Home layout could not load.", error);
        if (signedIn && enabled) {
          status = copy.failed ?? "";
          customising = true;
        }
      }
      applyLayout();
      render();
    };
    const loading = document.createElement("p");
    loading.textContent = copy.loading ?? "";
    host.append(loading);
    await load();
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (userId && CHANNELS.homePanelLayoutLive) {
        const channel = supabase.channel(
          `${CHANNELS.homePanelLayoutLive}:${userId}:${
            Math.random()}`);
        channel.on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.homePanelLayouts },
          () => { if (!busy) void load(); });
        channel.subscribe();
      }
    } catch { /* tab-return refresh below covers it */ }
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !busy) void load();
    });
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
