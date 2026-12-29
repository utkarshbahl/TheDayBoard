import { DEFAULT_MESS_MENU, DEFAULT_MESS_TIMINGS, isValidMessMenuData } from "./mess-menu-data.js";
import { DEFAULT_BUS_SCHEDULE, isValidBusSchedule } from "./bus-data.js";
import { TABLES, RPCS, PRESENCE, WEATHER, STORAGE_KEYS, EXTERNAL_URLS, SITE_SETTING_KEYS, TIMEOUTS, FIREBASE, LIVE, CLUBS } from "./config.js";

const MESS_CACHE_KEY = STORAGE_KEYS.messMenuCache;
const BUS_CACHE_KEY = STORAGE_KEYS.busScheduleCache;
const LAUNDRY_CACHE_KEY = STORAGE_KEYS.laundryReadyTokenCache;
if (document.getElementById("weatherBubble")) {
  const byId = (id) => document.getElementById(id);
  // Live line under each Utilities item (rendered by nav.js after this
  // module, so look it up lazily on every render).
  const liveLine = (id) => document.querySelector(`[data-live-for="${id}"]`);
  const pendingLive = new Map();
  const setLive = (id, text) => {
    const el = liveLine(id);
    if (el) {
      const [key, ...rest] = String(text).split(" \u00b7 ");
      const keyEl = document.createElement("span");
      keyEl.className = "home-key";
      keyEl.textContent = key;
      el.replaceChildren(keyEl);
      if (rest.length) {
        const detailEl = document.createElement("span");
        detailEl.className = "home-detail";
        detailEl.textContent = rest.join(" \u00b7 ");
        el.append(detailEl);
      }
      pendingLive.delete(id);
    } else pendingLive.set(id, text);
  };
  // nav.js may render the items after live data arrives; apply pending
  // lines as soon as they appear.
  const liveObserver = new MutationObserver(() => {
    pendingLive.forEach((text, id) => setLive(id, text));
    if (!pendingLive.size && liveLine("laundry")) liveObserver.disconnect();
  });
  liveObserver.observe(document.body, { childList: true, subtree: true });
  window.setTimeout(() => liveObserver.disconnect(), 10000);
  function showUnavailable(id) {
    setLive(id, navigator.onLine ? "Live status unavailable right now." : "Connect to refresh live status.");
  }


  // Deferred: nav.js renders the Utilities items after this module.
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
    setLive("mess", [
      isCurrent ? `Now serving ${meal.name}` : `Next meal ${meal.name} ${formatDuration(waitMinutes)}`,
      meal.dailyItems[menuDay],
    ].filter(Boolean).join(" · "));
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
    setLive("bus", `Next bus ${minutes < 1 ? "leaving now" : formatDuration(minutes)} \u00b7 to ${next.to}`);
  }

  function loadBus() {
    if (busInFlight) return busInFlight;
    busInFlight = loadBusNow().finally(() => { busInFlight = null; });
    return busInFlight;
  }
  async function loadBusNow() {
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
    const formattedToken = String(token).padStart(3, "0");
    let detail = `Token ${formattedToken} \u00b7 ${saved ? "Saved ready-through token" : "Ready through"}`;
    try {
      const myRaw = localStorage.getItem(STORAGE_KEYS.laundryToken);
      const myToken = myRaw !== null && myRaw !== "" ? Number(myRaw) : NaN;
      if (Number.isInteger(myToken) && myToken >= 0) {
        const myFmt = String(myToken).padStart(3, "0");
        detail = token >= myToken
          ? `Token ${formattedToken} \u00b7 Your #${myFmt} is READY!`
          : `Token ${formattedToken} \u00b7 Your #${myFmt} is ${myToken - token} away`;
      }
    } catch {}
    setLive("laundry", detail);
    if (saved) return;
    try {
      localStorage.setItem(LAUNDRY_CACHE_KEY, String(token));
    } catch (error) {
      console.warn("Laundry status could not be saved for offline viewing.", error);
    }
  }

  function renderLaundryUnavailable() { showUnavailable("laundry"); }

  function loadLaundry() {
    return new Promise((resolve) => {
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
      watchLaundryStatus((token) => {
          renderLaundry(token);
          window.clearTimeout(timeout);
          finish();
        }, (error) => {
          console.warn("Live laundry status could not be loaded.", error);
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

  void import("./live-updates.js").then(({watchTables}) => watchTables([TABLES.siteSettings], () => Promise.allSettled([loadMeal(), loadBus()]))).catch(() => {});

  // Factual latest state for the remaining Utilities items, from the
  // same data their pages use. No counts, nothing invented.
  const UTIL_CACHE_KEY = "tdb-utility-lines-v1-v921";
  function renderCachedUtilityLines() {
    try {
      const cached = JSON.parse(localStorage.getItem(UTIL_CACHE_KEY) || "null");
      if (!cached?.lines) return false;
      Object.entries(cached.lines).forEach(([id, text]) => setLive(id, text));
      return Date.now() - cached.at < 600000;
    } catch { return false; }
  }
  async function loadUtilityLines() {
    const fresh = renderCachedUtilityLines();
    setLive("clubs", Object.values(CLUBS.labels).join(" · "));
    if (fresh) return;
    try {
      const { supabase } = await import("./supabase.js");
      const today = new Date().toISOString().slice(0, 10);
      const [{ data: dates }, { data: lost }] = await Promise.all([
        supabase.from(TABLES.academicDates).select("title, starts_on, date_type").gte("starts_on", today).order("starts_on").limit(5),
        supabase.from(TABLES.lostFoundItems).select("item_type,title,description,created_at").eq("status", "approved").order("created_at", { ascending: false }).limit(1),
      ]);
      const fmt = (value) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(`${value}T00:00:00`));
      const next = dates?.[0];
      const lines = {};
      lines.dates = next ? `Next: ${next.title} · ${fmt(next.starts_on)}` : "No upcoming dates listed.";
      const exam = dates?.find((item) => item.date_type === "exam" || item.date_type === "registration") || next;
      lines.curriculum = exam ? `Next: ${exam.title} · ${fmt(exam.starts_on)}` : "Courses and credits for your semester.";
      const item = lost?.[0];
      lines["lost-found"] = item ? [item.title, item.description].filter(Boolean).join(" · ") : "No open listings right now.";
      Object.entries(lines).forEach(([id, text]) => setLive(id, text));
      try { const prev = JSON.parse(localStorage.getItem(UTIL_CACHE_KEY) || "null"); localStorage.setItem(UTIL_CACHE_KEY, JSON.stringify({ at: Date.now(), lines: { ...(prev?.lines || {}), ...lines } })); } catch {}
    } catch {
      ["dates", "curriculum", "lost-found"].forEach((id) => showUnavailable(id));
    }
    try {
      const response = await fetch(`${EXTERNAL_URLS.placementsApi}/placements`);
      const payload = await response.json();
      const latest = payload?.success ? payload.data?.[payload.data.length - 1] : null;
      const placementsLine = latest?.companyName ? `Latest record: ${latest.companyName}${latest.role ? ` · ${latest.role}` : ""}` : "No placement records yet.";
      setLive("placements", placementsLine);
      try { const prev = JSON.parse(localStorage.getItem(UTIL_CACHE_KEY) || "null"); localStorage.setItem(UTIL_CACHE_KEY, JSON.stringify({ at: Date.now(), lines: { ...(prev?.lines || {}), placements: placementsLine } })); } catch {}
    } catch { showUnavailable("placements"); }
  }
  window.setTimeout(() => { try { updateMeal(DEFAULT_MESS_MENU); } catch {} try { renderBus(DEFAULT_BUS_SCHEDULE); } catch {} Promise.allSettled([loadMeal(), loadBus(), loadLaundry()]);
    (window.requestIdleCallback || ((fn) => window.setTimeout(fn, 800)))(() => { void loadUtilityLines(); }, { timeout: 2500 }); }, 0);

  // Live now (left column): Jam rooms, unread messages, people online.
  const liveNowEl = document.getElementById("liveNow");
  const escLive = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  async function loadLiveNow() {
    if (!liveNowEl || document.hidden) return;
    try {
      const { supabase } = await import("./supabase.js");
      const since = new Date(Date.now() - PRESENCE.onlineWindowMs).toISOString();
      const [roomsRes, unreadRes, presenceRes] = await Promise.allSettled([
        supabase.rpc(RPCS.listPublicJamRooms),
        supabase.rpc(RPCS.getUnreadDirectMessageCount),
        supabase.from(TABLES.userPresence).select("user_id,last_seen_at,is_online,offline_at").gt("last_seen_at", since),
      ]);
      const lines = [];
      const rooms = roomsRes.status === "fulfilled" && !roomsRes.value.error
        ? (Array.isArray(roomsRes.value.data) ? roomsRes.value.data : roomsRes.value.data?.rooms || []) : null;
      if (rooms?.length) rooms.slice(0, 3).forEach((room) => {
        const host = room.host_username ? `@${room.host_username}` : "Jam room";
        const song = room.track_title || "Listening together";
        const members = Number(room.member_count) || 0;
        lines.push(`<p><a href="/listen">Jam · ${escLive(host)}</a> — ${escLive(song)}${members ? ` · ${members} in room` : ""}</p>`);
      }); else lines.push(`<p><a href="/listen">Jam</a> — no live rooms right now.</p>`);
      const unread = unreadRes.status === "fulfilled" && !unreadRes.value.error ? Number(unreadRes.value.data) || 0 : null;
      lines.push(unread === null
        ? `<p><a href="/people">Messages</a> — unread status unavailable.</p>`
        : unread ? `<p><a href="/people">${unread} unread message${unread === 1 ? "" : "s"}</a></p>`
        : `<p><a href="/people">Messages</a> — all caught up.</p>`);
      let onlineNames = [];
      if (presenceRes.status === "fulfilled" && !presenceRes.value.error) {
        const now = Date.now();
        const ids = (presenceRes.value.data || []).filter((row) => {
          if (now - new Date(row.last_seen_at).getTime() >= PRESENCE.onlineWindowMs) return false;
          if (row.is_online === false) return now - new Date(row.offline_at || 0).getTime() < PRESENCE.leaveGraceMs;
          return true;
        }).map((row) => row.user_id);
        if (ids.length) {
          const { data: profiles } = await supabase.from(TABLES.userProfiles).select("id,username").in("id", ids);
          onlineNames = (profiles || []).map((profile) => profile.username).filter(Boolean);
        }
      }
      lines.push(onlineNames.length
        ? `<p>Online now: ${onlineNames.map((name) => `<a href="/people">@${escLive(name)}</a>`).join(" · ")}</p>`
        : `<p>Nobody else online right now.</p>`);
      liveNowEl.innerHTML = lines.join("");
    } catch {
      liveNowEl.innerHTML = `<p>Live status unavailable right now.</p>`;
    }
  }
  (window.requestIdleCallback || ((fn) => window.setTimeout(fn, 800)))(() => { void loadLiveNow(); }, { timeout: 2500 });
  window.setInterval(() => { void loadLiveNow(); }, LIVE.homeTickMs || 30000);
}
