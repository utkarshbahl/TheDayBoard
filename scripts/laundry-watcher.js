import { supabase } from "./supabase.js";
import { sendPushEvent } from "./push-notifications.js?v=20261226-groupmealsearchgrouptripstatus726";
import { PUSH, STORAGE_KEYS, TABLES, RPCS, SITE_SETTING_KEYS, LAUNDRY, LAUNDRY_HISTORY } from "./config.js";

const MY_TOKEN_KEY = STORAGE_KEYS.laundryToken;

const hero = document.querySelector(".hero");
const readyNumberEl = document.getElementById("readyNumber");

if (hero && readyNumberEl) {
  const card = document.createElement("section");
  card.className = "laundry-watcher-card";
  card.setAttribute("aria-label", "Personal laundry token watcher");
  card.innerHTML = `
    <div class="laundry-watcher-head">
      <h2>My token watcher</h2>
      <span id="myTokenBadge" class="laundry-watcher-badge" data-ready="false">Not set</span>
    </div>
    <button type="button" id="myTokenSetup" class="laundry-watcher-save">Set token reminder</button>
    <form id="myTokenForm" class="laundry-watcher-form" autocomplete="off" hidden>
      <input id="myTokenInput" type="number" min="0" max="${PUSH.maxLaundryToken}" inputmode="numeric" placeholder="Enter your token (e.g. 142)" aria-label="Your laundry token number">
      <button type="submit" class="laundry-watcher-save">Track token</button>
      <button type="button" id="myTokenClear" class="laundry-watcher-clear" hidden>Clear</button>
    </form>
    <div id="myTokenProgress" class="laundry-progress-track" hidden>
      <div id="myTokenProgressFill" class="laundry-progress-fill" style="width:0%"></div>
    </div>
    <p id="myTokenStatus" class="laundry-watcher-status">Save your slip token number to see how many tokens away you are.</p>
    <p id="myTokenQueue" class="laundry-watcher-status" hidden></p>
    <button type="button" id="myTokenCopy" class="laundry-token-copy-btn" hidden></button>
    <button type="button" id="myTokenCopyStatus" class="laundry-token-copy-btn" hidden></button>
    <div id="myTokenHistory" hidden></div>
    <div id="myCyclePlanner" hidden></div>
    <div id="myGroupWash" hidden></div>
    <p id="myTokenAlertsHint" class="laundry-watcher-status" hidden>Alerts are off on this device, so no push will arrive. Enable alerts on the <a href="/">home page</a> to get notified when your token is ready.</p>
  `;
  hero.append(card);

  const input = card.querySelector("#myTokenInput");
  const setupBtn = card.querySelector("#myTokenSetup");
  const form = card.querySelector("#myTokenForm");
  const clearBtn = card.querySelector("#myTokenClear");
  const badge = card.querySelector("#myTokenBadge");
  const track = card.querySelector("#myTokenProgress");
  const fill = card.querySelector("#myTokenProgressFill");
  const statusEl = card.querySelector("#myTokenStatus");
  const queueEl = card.querySelector("#myTokenQueue");
  const copyBtn = card.querySelector("#myTokenCopy");
  const copyStatusBtn = card.querySelector("#myTokenCopyStatus");
  const alertsHint = card.querySelector("#myTokenAlertsHint");

  function getSavedToken() {
    try {
      const raw = localStorage.getItem(MY_TOKEN_KEY);
      if (raw === null || raw === "") return null;
      const n = Number(raw);
      return Number.isInteger(n) && n >= 0 && n <= PUSH.maxLaundryToken ? n : null;
    } catch {
      return null;
    }
  }

  // Queue position estimate (LAUNDRY.queue): position exact from
  // the board; time estimate only from board movement this device
  // has actually watched recently, labelled rough. Observations
  // stay on this device; only shown-line counts are recorded.
  const Q = LAUNDRY.queue;
  let queueEnabled = true;
  let queueCounted = false;
  let estimateCounted = false;
  function observeBoard(current) {
    if (!Number.isInteger(current) || current < 0) return [];
    const now = Date.now();
    let rows = [];
    try {
      rows = JSON.parse(localStorage.getItem(
        STORAGE_KEYS.laundryQueueObservations) || "[]");
    } catch { rows = []; }
    if (!Array.isArray(rows)) rows = [];
    rows = rows.filter((row) => Number.isInteger(row?.token)
      && Number.isFinite(row?.at) && now - row.at <= Q.windowMs);
    const last = rows.at(-1);
    if (last && current < last.token) rows = []; // board reset
    if (!rows.length || current > rows.at(-1).token) {
      rows.push({ token: current, at: now });
    }
    rows = rows.slice(-Q.maxObservations);
    try {
      localStorage.setItem(STORAGE_KEYS.laundryQueueObservations,
        JSON.stringify(rows));
    } catch {}
    return rows;
  }
  function queueEstimateMinutes(rows, current, diff) {
    const first = rows.find((row) => row.token < current);
    if (!first) return null;
    const advance = current - first.token;
    const spanMs = Date.now() - first.at;
    if (advance < Q.minAdvance || spanMs < Q.minSpanMs) return null;
    const raw = diff / (advance / spanMs) / 60000;
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return Math.max(Q.etaRoundMinutes,
      Math.round(raw / Q.etaRoundMinutes) * Q.etaRoundMinutes);
  }
  function etaLine(minutes) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return !hours ? Q.etaMinutes.replace("{count}", String(minutes))
      : rest ? Q.etaHours.replace("{hours}", String(hours))
          .replace("{minutes}", String(rest))
      : Q.etaHourOnly.replace("{hours}", String(hours));
  }
  function renderQueue(saved, current) {
    const rows = observeBoard(current);
    if (!queueEnabled || saved === null
        || !Number.isInteger(current) || current >= saved) {
      queueEl.hidden = true;
      return;
    }
    const diff = saved - current;
    const ahead = diff - 1;
    const position = diff === 1 ? Q.nextLine : Q.positionLine
      .replace("{ahead}", String(ahead))
      .replace("{aheadPlural}", ahead === 1 ? "" : "s")
      .replace("{position}", String(diff));
    const eta = queueEstimateMinutes(rows, current, diff);
    queueEl.textContent = `${position} ${eta === null
      ? Q.noEstimateLine
      : Q.estimateLine.replace("{eta}", etaLine(eta))}`;
    queueEl.hidden = false;
    if (!queueCounted) {
      queueCounted = true;
      if (eta !== null) estimateCounted = true;
      void supabase.rpc(RPCS.recordLaundryQueueView,
        { p_with_estimate: eta !== null, p_count_view: true })
        .then(() => {}, () => {});
    } else if (eta !== null && !estimateCounted) {
      estimateCounted = true;
      void supabase.rpc(RPCS.recordLaundryQueueView,
        { p_with_estimate: true, p_count_view: false })
        .then(() => {}, () => {});
    }
  }
  void supabase.from(TABLES.siteSettings).select("key, value")
    .in("key", [SITE_SETTING_KEYS.laundryQueueEstimateEnabled,
      SITE_SETTING_KEYS.laundryTokenCopyEnabled,
      SITE_SETTING_KEYS.laundryCopyStatusEnabled])
    .then(({ data, error }) => {
      if (!error) {
        const values = Object.fromEntries(
          (data ?? []).map((row) => [row.key, row.value]));
        queueEnabled = values.laundry_queue_estimate_enabled !== "false";
        tokenCopyEnabled = values.laundry_token_copy_enabled !== "false";
        copyStatusEnabled = values.laundry_copy_status_enabled !== "false";
      }
      refreshWatcher();
    }, () => {});


  // Copy my token (LAUNDRY.tokenCopy): plain-text copy of your own
  // saved slip token. Only a count of copies is recorded, never
  // the token; signed-out copies still work, uncounted.
  const TOKEN_COPY = LAUNDRY.tokenCopy;
  let tokenCopyEnabled = true;
  let tokenCopyTimer = null;
  function buildLaundryTokenCopyText(token) {
    return TOKEN_COPY.copyText.replace("{token}",
      String(token).padStart(TOKEN_COPY.tokenPad, "0"));
  }
  function renderTokenCopy(saved) {
    copyBtn.hidden = !(tokenCopyEnabled && saved !== null);
    if (!copyBtn.hidden && !tokenCopyTimer) {
      copyBtn.textContent = TOKEN_COPY.buttonLabel;
    }
  }
  copyBtn.addEventListener("click", async () => {
    const saved = getSavedToken();
    if (saved === null || !tokenCopyEnabled) return;
    clearTimeout(tokenCopyTimer);
    try {
      await navigator.clipboard.writeText(
        buildLaundryTokenCopyText(saved));
      copyBtn.textContent = TOKEN_COPY.copiedLabel;
      void supabase.rpc(RPCS.recordLaundryTokenCopy)
        .then(() => {}, () => {});
    } catch {
      copyBtn.textContent = TOKEN_COPY.failedLabel;
    }
    tokenCopyTimer = setTimeout(() => {
      tokenCopyTimer = null;
      copyBtn.textContent = TOKEN_COPY.buttonLabel;
    }, TOKEN_COPY.feedbackMs);
  });

  // Copy token & status (LAUNDRY.copyStatus): clipboard only,
  // own token + board position; only a count is recorded.
  const COPY_STATUS = LAUNDRY.copyStatus;
  let copyStatusEnabled = true;
  let copyStatusTimer = null;
  function padToken(value) {
    return String(value).padStart(COPY_STATUS.tokenPad, "0");
  }
  function buildCopyStatusText(saved) {
    const current = Number(readyNumberEl.textContent.trim());
    if (!Number.isInteger(current) || current < 0)
      return COPY_STATUS.waitingText.replace("{token}", padToken(saved));
    if (current >= saved)
      return COPY_STATUS.readyText.replace("{token}", padToken(saved))
        .replace("{board}", padToken(current));
    const away = saved - current;
    return COPY_STATUS.awayText.replace("{token}", padToken(saved))
      .replace("{away}", String(away))
      .replace("{plural}", away === 1 ? "" : "s")
      .replace("{board}", padToken(current));
  }
  function renderCopyStatus(saved) {
    copyStatusBtn.hidden = !(copyStatusEnabled && saved !== null);
    if (!copyStatusBtn.hidden && !copyStatusTimer)
      copyStatusBtn.textContent = COPY_STATUS.buttonLabel;
  }
  copyStatusBtn.addEventListener("click", async () => {
    const saved = getSavedToken();
    if (saved === null || !copyStatusEnabled) return;
    clearTimeout(copyStatusTimer);
    try {
      await navigator.clipboard.writeText(buildCopyStatusText(saved));
      copyStatusBtn.textContent = COPY_STATUS.copiedLabel;
      void supabase.rpc(RPCS.recordLaundryCopyStatus)
        .then(() => {}, () => {});
    } catch {
      copyStatusBtn.textContent = COPY_STATUS.failedLabel;
    }
    copyStatusTimer = setTimeout(() => {
      copyStatusTimer = null;
      copyStatusBtn.textContent = COPY_STATUS.buttonLabel;
    }, COPY_STATUS.feedbackMs);
  });

  function refreshWatcher() {
    const saved = getSavedToken();
    const current = Number(readyNumberEl.textContent.trim());
    clearBtn.hidden = saved === null;
    setupBtn.textContent = saved === null ? "Set token reminder" : "Change my token";
    renderTokenCopy(saved);
    renderCopyStatus(saved);
    updateCycleQueueLine();
    updateGroupWashQueue();

    if (saved === null) {
      badge.dataset.ready = "false";
      badge.textContent = "Not set";
      track.hidden = true;
      statusEl.textContent = "Save your slip token number to see how many tokens away you are.";
      renderQueue(null, current);
      return;
    }

    input.value = String(saved);
    track.hidden = false;

    if (!Number.isInteger(current) || current < 0) {
      badge.dataset.ready = "false";
      badge.textContent = `Token #${String(saved).padStart(3, "0")}`;
      fill.style.width = "0%";
      statusEl.textContent = "Waiting for live counter...";
      renderQueue(saved, current);
      return;
    }

    const isReady = current >= saved;
    const pct = saved === 0 ? 100 : Math.min(100, Math.round((current / saved) * 100));
    fill.style.width = `${pct}%`;
    fill.dataset.ready = String(isReady);
    badge.dataset.ready = String(isReady);

    if (isReady) {
      badge.textContent = `#${String(saved).padStart(3, "0")} READY`;
      statusEl.textContent = `Token #${String(saved).padStart(3, "0")} is ready for pickup! (Board at #${String(current).padStart(3, "0")})`;
    } else {
      const diff = saved - current;
      badge.textContent = `${diff} away`;
      statusEl.textContent = `Your token #${String(saved).padStart(3, "0")} is ${diff} token${diff === 1 ? "" : "s"} away (board at #${String(current).padStart(3, "0")}).`;
    }
    renderQueue(saved, current);
  }

  setupBtn.addEventListener("click", () => {
    form.hidden = false;
    input.focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (input.value.trim() === "") return;
    const val = Number(input.value);
    if (!Number.isInteger(val) || val < 0 || val > PUSH.maxLaundryToken) return;
    try {
      localStorage.setItem(MY_TOKEN_KEY, String(val));
    } catch {}
    refreshWatcher();
    form.hidden = true;
    void loadTokenHistory(val);
    // sendPushEvent resolves null when this device has no push
    // subscription; surface that instead of implying a push is coming.
    void sendPushEvent(supabase, { action: "update-laundry-token", laundryToken: val })
      .then((result) => { alertsHint.hidden = Boolean(result?.ok); });
  });

  clearBtn.addEventListener("click", () => {
    try {
      localStorage.removeItem(MY_TOKEN_KEY);
    } catch {}
    input.value = "";
    refreshWatcher();
    form.hidden = true;
    alertsHint.hidden = true;
    void sendPushEvent(supabase, { action: "update-laundry-token", laundryToken: null });
  });

  const historyBox = card.querySelector("#myTokenHistory");
  let historyEnabled = true;
  // Personal history + best time (LAUNDRY.personalHistory): from
  // your own past tokens only, on this device. Best time is the
  // weekday + time window you most often set a token (your proven
  // routine), never anyone else's data. Count-only views.
  const PERSONAL = LAUNDRY.personalHistory;
  let personalEnabled = true;
  let personalCounted = false;
  function personalLines(rows) {
    const L = PERSONAL.labels;
    const stamps = rows.map((row) => new Date(row.recorded_at))
      .filter((d) => !Number.isNaN(d.getTime()))
      .sort((a, b) => a - b);
    if (!stamps.length) return [];
    const dayKey = (d) => new Intl.DateTimeFormat("en-CA", {
      timeZone: PERSONAL.timeZone, year: "numeric",
      month: "2-digit", day: "2-digit" }).format(d);
    const fmtDay = (d) => d.toLocaleDateString("en-GB", {
      timeZone: PERSONAL.timeZone, day: "numeric", month: "short",
      year: "numeric" });
    // One visit per day: setting the same token twice is one trip.
    const visits = [...new Map(stamps.map((d) =>
      [dayKey(d), d])).values()];
    const last = visits.at(-1);
    const lines = [(visits.length === 1 ? L.visitLine : L.visitsLine)
      .replace("{count}", String(visits.length))
      .replace("{date}", fmtDay(last))];
    if (visits.length < PERSONAL.minVisits) {
      const need = PERSONAL.minVisits - visits.length;
      lines.push((need === 1 ? L.needLineOne : L.needLine)
        .replace("{count}", String(need)));
      return lines;
    }
    const gaps = visits.slice(1).map((d, i) => Math.round(
      (Date.parse(dayKey(d)) - Date.parse(dayKey(visits[i])))
      / 86400000)).filter((g) => g > 0).sort((a, b) => a - b);
    if (gaps.length) {
      const gap = gaps[Math.floor(gaps.length / 2)];
      const next = new Date(last.getTime() + gap * 86400000);
      lines.push((gap === 1 ? L.gapLineOne : L.gapLine)
        .replace("{count}", String(gap))
        .replace("{date}", fmtDay(next)));
    }
    const tally = (values) => [...values.reduce((map, v) =>
      map.set(v, (map.get(v) || 0) + 1), new Map())]
      .sort((a, b) => b[1] - a[1])[0][0];
    const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat(
      "en-GB", { timeZone: PERSONAL.timeZone, weekday: "short",
        hour: "numeric", hourCycle: "h23" }).formatToParts(d)
      .map((p) => [p.type, p.value]));
    const day = tally(visits.map((d) =>
      PERSONAL.dayNames.find((name) =>
        name.startsWith(parts(d).weekday))));
    const windowLabel = tally(visits.map((d) => PERSONAL.windows
      .find((w) => Number(parts(d).hour) < w.untilHour).label));
    lines.push(L.bestLine.replace("{day}", day)
      .replace("{window}", windowLabel));
    return lines;
  }
  async function loadTokenHistory(recordToken = null) {
    try {
      const [{ data: session }, setting] = await Promise.all([
        supabase.auth.getSession(),
        supabase.from(TABLES.siteSettings).select("key, value")
          .in("key", [SITE_SETTING_KEYS.laundryTokenHistoryEnabled,
            SITE_SETTING_KEYS.laundryPersonalHistoryEnabled]),
      ]);
      if (!setting.error) {
        const values = Object.fromEntries(
          (setting.data ?? []).map((row) => [row.key, row.value]));
        historyEnabled = values.laundry_token_history_enabled !== "false";
        personalEnabled =
          values.laundry_personal_history_enabled !== "false";
      }
      const userId = session?.session?.user?.id;
      if (!historyEnabled || !userId) { historyBox.hidden = true; return; }
      if (recordToken !== null)
        await supabase.rpc(RPCS.recordLaundryToken, { p_token: recordToken });
      const { data, error } = await supabase.from(TABLES.laundryTokenHistory)
        .select("token, recorded_at").eq("user_id", userId)
        .order("recorded_at", { ascending: false });
      if (error) { historyBox.hidden = true; return; }
      const rows = data ?? [];
      ownTokenRows = rows;
      renderCyclePlanner();
      historyBox.hidden = false;
      const personal = personalEnabled ? personalLines(rows) : [];
      if (personal.length && !personalCounted) {
        personalCounted = true;
        void supabase.rpc(RPCS.recordLaundryPersonalHistory)
          .then(() => {}, () => {});
      }
      historyBox.innerHTML = (personal.length
        ? `<h3 class="laundry-history-title">${PERSONAL.labels.title}</h3>`
          + personal.map((line) =>
            `<p class="laundry-history-row">${line}</p>`).join("")
        : "")
        + `<h3 class="laundry-history-title">${LAUNDRY_HISTORY.title}</h3>` +
        (rows.length ? rows.map((row) => `<p class="laundry-history-row">${LAUNDRY_HISTORY.entryLabel
          .replace("{token}", String(row.token).padStart(3, "0"))
          .replace("{date}", new Date(row.recorded_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }))}</p>`).join("")
        : `<p class="laundry-watcher-status">${LAUNDRY_HISTORY.emptyLabel}</p>`);
    } catch { historyBox.hidden = true; }
  }

  // Personal cycle planner (LAUNDRY.cyclePlanner): log your own
  // wash cycles (date, load type); usual day/time and next
  // suggested slot from your own cycles + past tokens, plus the
  // current queue. Private, signed-in only, no alerts. Pure
  // helper (unit-tested by extraction): planner lines.
  const CYCLE = LAUNDRY.cyclePlanner;
  let ownTokenRows = [];
  const cycleState = { entries: [], total: 0, summary: null,
    enabled: true, loaded: false, loading: false, failed: false,
    signedIn: false, status: "", editingId: null, counted: false,
    copyEnabled: true, copyStatus: "",
    form: null };
  function cycleFill(text, values) {
    return Object.entries(values).reduce(
      (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
      text ?? "");
  }
  function cycleDayKey(date) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: PERSONAL.timeZone, year: "numeric",
      month: "2-digit", day: "2-digit" }).format(date);
  }
  function cycleFmtDay(key) {
    return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", {
      timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  }
  function buildCyclePlannerLines(cycles, tokenRows, queue) {
    const lines = [];
    const cycleDays = [...new Set((cycles ?? [])
      .map((entry) => entry.date).filter(Boolean))].sort();
    const stamps = (tokenRows ?? [])
      .map((row) => new Date(row.recorded_at))
      .filter((d) => !Number.isNaN(d.getTime()));
    const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat(
      "en-GB", { timeZone: PERSONAL.timeZone, weekday: "short",
        hour: "numeric", hourCycle: "h23" }).formatToParts(d)
      .map((part) => [part.type, part.value]));
    const tally = (values) => values.length ? [...values.reduce(
      (map, v) => map.set(v, (map.get(v) || 0) + 1), new Map())]
      .sort((a, b) => b[1] - a[1])[0][0] : null;
    const dayOfKey = (key) => PERSONAL.dayNames[
      new Date(`${key}T00:00:00Z`).getUTCDay()];
    const usualDay = tally([
      ...cycleDays.map(dayOfKey),
      ...stamps.map((d) => PERSONAL.dayNames.find((name) =>
        name.startsWith(parts(d).weekday)))]);
    const usualWindow = tally(stamps.map((d) => PERSONAL.windows
      .find((w) => Number(parts(d).hour) < w.untilHour).label));
    if (cycleDays.length < CYCLE.minCycles) {
      lines.push(cycleFill(CYCLE.needLine,
        { count: CYCLE.minCycles - cycleDays.length }));
    } else {
      if (usualDay && usualWindow) lines.push(cycleFill(
        CYCLE.usualLine, { day: usualDay, window: usualWindow }));
      else if (usualDay) lines.push(cycleFill(CYCLE.usualDayLine,
        { day: usualDay }));
      const gaps = cycleDays.slice(1).map((key, i) => Math.round(
        (Date.parse(key) - Date.parse(cycleDays[i])) / 86400000))
        .filter((g) => g > 0).sort((a, b) => a - b);
      if (gaps.length) {
        const gap = gaps[Math.floor(gaps.length / 2)];
        let due = Date.parse(cycleDays.at(-1)) + gap * 86400000;
        const today = Date.parse(cycleDayKey(new Date()));
        while (due < today) due += gap * 86400000;
        const dueKey = new Date(due).toISOString().slice(0, 10);
        const values = { day: dayOfKey(dueKey),
          date: cycleFmtDay(dueKey), gap, window: usualWindow ?? "" };
        lines.push(cycleFill(usualWindow
          ? (gap === 1 ? CYCLE.nextGapOne : CYCLE.nextLine)
          : CYCLE.nextDayLine, values));
      }
    }
    const board = queue?.board;
    if (!Number.isInteger(board) || board < 0) {
      lines.push(CYCLE.queueWaiting);
    } else if (queue.saved === null || queue.saved === undefined) {
      lines.push(cycleFill(CYCLE.queueBoard,
        { board: padToken(board) }));
    } else if (board >= queue.saved) {
      lines.push(cycleFill(CYCLE.queueReady,
        { token: padToken(queue.saved), board: padToken(board) }));
    } else {
      const away = queue.saved - board;
      lines.push(cycleFill(queue.etaText
        ? CYCLE.queueAway : CYCLE.queueAwayNoEta,
        { away, plural: away === 1 ? "" : "s",
          board: padToken(board), eta: queue.etaText ?? "" }));
    }
    return lines;
  }

  // Copy cycle planner (LAUNDRY.cyclePlanner.copy): own
  // planner as plain text, clipboard only. Pure builder
  // (unit-tested by extraction): heading, monthly summary,
  // usual/next lines (queue line excluded), recent cycles.
  const COPY_CYCLE = CYCLE.copy ?? {};
  function buildCyclePlannerCopyText(summary, plannerLines,
      entries, total) {
    const lines = [COPY_CYCLE.heading];
    if (summary && total) {
      lines.push(CYCLE.summaryTitle, cycleFill(CYCLE.summaryLine, {
        month: summary.monthCycles ?? 0,
        total: summary.total ?? total }));
      if (summary.mostLoad) lines.push(cycleFill(CYCLE.mostLoad, {
        load: summary.mostLoad, count: summary.mostLoadCount ?? 0 }));
      if (summary.lastDate) lines.push(cycleFill(CYCLE.lastLine,
        { date: cycleFmtDay(summary.lastDate) }));
    }
    lines.push(...(plannerLines ?? []).slice(0, -1));
    const recent = (entries ?? []).slice(0, COPY_CYCLE.maxRecent ?? 10);
    if (recent.length) {
      lines.push("", COPY_CYCLE.recentTitle,
        ...recent.map((entry) => cycleFill(CYCLE.entryLine, {
          date: cycleFmtDay(entry.date), load: entry.loadType })));
      if (total > recent.length) lines.push(cycleFill(
        COPY_CYCLE.showing, { shown: recent.length, total }));
    }
    return lines.filter((text) => text !== undefined).join("\n");
  }
  function cycleQueueInfo() {
    const saved = getSavedToken();
    const board = Number(readyNumberEl.textContent.trim());
    let etaText = null;
    if (saved !== null && Number.isInteger(board) && board < saved) {
      const eta = queueEstimateMinutes(
        observeBoard(board), board, saved - board);
      if (eta !== null) etaText = etaLine(eta);
    }
    return { saved, board, etaText };
  }
  function updateCycleQueueLine() {
    const el = card.querySelector("[data-cycle-queue]");
    if (!el || !cycleState.loaded) return;
    const lines = buildCyclePlannerLines(
      cycleState.entries, ownTokenRows, cycleQueueInfo());
    el.textContent = lines.at(-1) ?? "";
  }
  function cycleToday() {
    return cycleDayKey(new Date());
  }
  function renderCyclePlanner() {
    const wrap = card.querySelector("#myCyclePlanner");
    if (!wrap) return;
    wrap.hidden = !cycleState.signedIn
      || cycleState.enabled === false;
    if (wrap.hidden) return;
    wrap.replaceChildren();
    const line = (text, cls = "laundry-history-row") => {
      const el = document.createElement("p");
      el.className = cls; el.textContent = text; wrap.append(el);
      return el;
    };
    const button = (label, onClick) => {
      const el = document.createElement("button");
      el.type = "button"; el.className = "laundry-token-copy-btn";
      el.textContent = label;
      el.addEventListener("click", onClick); return el;
    };
    const title = document.createElement("h3");
    title.className = "laundry-history-title";
    title.textContent = CYCLE.title;
    wrap.append(title);
    line(CYCLE.intro, "laundry-watcher-status");
    if (!cycleState.loaded && !cycleState.failed) {
      line(CYCLE.loading, "laundry-watcher-status"); return;
    }
    if (cycleState.failed && !cycleState.loaded) {
      line(CYCLE.unavailable, "laundry-watcher-status"); return;
    }
    if (cycleState.summary && cycleState.total) {
      line(CYCLE.summaryTitle, "laundry-history-title");
      line(cycleFill(CYCLE.summaryLine, {
        month: cycleState.summary.monthCycles ?? 0,
        total: cycleState.summary.total ?? 0 }));
      if (cycleState.summary.mostLoad) line(cycleFill(
        CYCLE.mostLoad, { load: cycleState.summary.mostLoad,
          count: cycleState.summary.mostLoadCount ?? 0 }));
      if (cycleState.summary.lastDate) line(cycleFill(
        CYCLE.lastLine,
        { date: cycleFmtDay(cycleState.summary.lastDate) }));
    }
    const plannerLines = buildCyclePlannerLines(
      cycleState.entries, ownTokenRows, cycleQueueInfo());
    plannerLines.forEach((text, index) => {
      const el = line(text);
      if (index === plannerLines.length - 1)
        el.setAttribute("data-cycle-queue", "");
    });
    if (cycleState.copyEnabled && cycleState.total) {
      const copyButton = button(
        cycleState.copyStatus || COPY_CYCLE.label, async () => {
          try {
            const recent = cycleState.entries.slice(
              0, COPY_CYCLE.maxRecent ?? 10);
            await navigator.clipboard.writeText(
              buildCyclePlannerCopyText(cycleState.summary,
                plannerLines, cycleState.entries, cycleState.total));
            cycleState.copyStatus = COPY_CYCLE.copiedLabel;
            // Count only (never dates/loads); fire-and-forget.
            void supabase.rpc(RPCS.recordLaundryCyclePlannerCopy,
              { p_cycles: recent.length }).then(() => {}, () => {});
          } catch {
            cycleState.copyStatus = COPY_CYCLE.failedLabel;
          }
          renderCyclePlanner();
          setTimeout(() => {
            cycleState.copyStatus = "";
            renderCyclePlanner();
          }, COPY_CYCLE.feedbackMs);
        });
      wrap.append(copyButton);
    }
    const form = cycleState.form ?? {};
    const formDate = form.date || cycleToday();
    const formLoad = CYCLE.loadTypes.includes(form.loadType)
      ? form.loadType : CYCLE.loadTypes[0];
    const controls = document.createElement("form");
    controls.className = "laundry-watcher-form";
    controls.addEventListener("submit",
      (event) => event.preventDefault());
    const dateInput = document.createElement("input");
    dateInput.type = "date"; dateInput.value = formDate;
    dateInput.setAttribute("aria-label", CYCLE.dateLabel);
    dateInput.addEventListener("change", () => {
      cycleState.form = { date: dateInput.value, loadType: formLoad };
      renderCyclePlanner();
    });
    const loadSelect = document.createElement("select");
    loadSelect.setAttribute("aria-label", CYCLE.loadLabel);
    CYCLE.loadTypes.forEach((load) => {
      const option = document.createElement("option");
      option.value = load; option.textContent = load;
      option.selected = load === formLoad;
      loadSelect.append(option);
    });
    loadSelect.addEventListener("change", () => {
      cycleState.form = { date: formDate, loadType: loadSelect.value };
      renderCyclePlanner();
    });
    controls.append(dateInput, loadSelect,
      button(cycleState.editingId ? CYCLE.saveChanges : CYCLE.logCycle,
        async () => {
          if (!formDate || !formLoad) {
            cycleState.status = CYCLE.invalid;
            renderCyclePlanner(); return;
          }
          await saveCycleEntry({ id: cycleState.editingId,
            date: formDate, loadType: formLoad },
            cycleState.editingId ? CYCLE.updated : CYCLE.logged);
        }));
    if (cycleState.editingId) {
      controls.append(button(CYCLE.cancelEdit, () => {
        cycleState.editingId = null; cycleState.form = null;
        cycleState.status = ""; renderCyclePlanner();
      }));
    }
    wrap.append(controls);
    if (!cycleState.total) line(CYCLE.empty, "laundry-watcher-status");
    cycleState.entries.forEach((entry) => {
      const row = document.createElement("p");
      row.className = "laundry-history-row";
      const text = document.createElement("span");
      text.textContent = cycleFill(CYCLE.entryLine, {
        date: cycleFmtDay(entry.date), load: entry.loadType });
      row.append(text,
        button(CYCLE.edit, () => {
          cycleState.editingId = entry.id;
          cycleState.form = { date: entry.date,
            loadType: entry.loadType };
          cycleState.status = ""; renderCyclePlanner();
        }),
        button(CYCLE.remove, async () => {
          try {
            const { data, error } = await supabase.rpc(
              RPCS.deleteLaundryWashCycle, { p_id: entry.id });
            if (error || data?.ok === false)
              throw error ?? new Error("no");
            if (cycleState.editingId === entry.id) {
              cycleState.editingId = null; cycleState.form = null;
            }
            cycleState.status = CYCLE.deleted;
            cycleState.loaded = false;
            await loadCyclePlanner();
          } catch {
            cycleState.status = CYCLE.actionFailed;
            renderCyclePlanner();
          }
        }));
      wrap.append(row);
    });
    if (cycleState.total > cycleState.entries.length) {
      line(cycleFill(CYCLE.showing, {
        shown: cycleState.entries.length, total: cycleState.total }),
        "laundry-watcher-status");
      wrap.append(button(CYCLE.loadMore,
        () => void loadCyclePlanner(true)));
    }
    if (cycleState.status) line(cycleState.status,
      "laundry-watcher-status");
  }
  async function saveCycleEntry(entry, successLabel) {
    try {
      const { data, error } = await supabase.rpc(
        RPCS.saveLaundryWashCycle, { p_id: entry.id ?? null,
          p_date: entry.date, p_load_type: entry.loadType });
      if (error || data?.ok === false) throw error ?? new Error("no");
      cycleState.editingId = null; cycleState.form = null;
      cycleState.status = successLabel;
      cycleState.loaded = false;
      await loadCyclePlanner();
    } catch {
      cycleState.status = CYCLE.actionFailed;
      renderCyclePlanner();
    }
  }
  async function loadCyclePlanner(append = false) {
    if (cycleState.loading) return;
    if (cycleState.loaded && !append) { renderCyclePlanner(); return; }
    cycleState.loading = true;
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session?.session?.user) {
        cycleState.signedIn = false; cycleState.loading = false;
        renderCyclePlanner(); return;
      }
      cycleState.signedIn = true;
      renderCyclePlanner();
      const countView = !cycleState.counted && !append;
      const { data, error } = await supabase.rpc(
        RPCS.myLaundryCyclePlanner, { p_limit: CYCLE.pageSize,
          p_offset: append ? cycleState.entries.length : 0,
          p_count_view: countView });
      if (error) throw error;
      if (countView) cycleState.counted = true;
      cycleState.enabled = data?.enabled !== false;
      cycleState.copyEnabled = data?.copyEnabled !== false;
      const entries = Array.isArray(data?.entries) ? data.entries : [];
      cycleState.entries = append
        ? cycleState.entries.concat(entries) : entries;
      cycleState.total = Number(data?.total) || 0;
      cycleState.summary = data?.summary ?? null;
      cycleState.loaded = true; cycleState.failed = false;
    } catch { cycleState.failed = true; }
    cycleState.loading = false;
    renderCyclePlanner();
  }

  // Group wash plan (LAUNDRY.groupWash): wash together —
  // create a wash group for a date/time, join by code, each
  // member sets load type + slip token, one queue/token line
  // against the live board, notes. Member-only, signed-in
  // only, no alerts. Pure helpers (unit-tested by
  // extraction): sections, queue lines.
  const WASH = LAUNDRY.groupWash ?? {};
  const COPY_WASH = WASH.copy ?? {};
  const washState = { plans: [], enabled: true, loaded: false,
    loading: false, failed: false, signedIn: false, status: "",
    counted: false, form: null, copyEnabled: true, copyStatus: {} };
  function buildGroupWashSections(plans) {
    const key = (plan) => `${plan.date ?? ""} ${plan.time ?? ""}`;
    const upcoming = (plans ?? [])
      .filter((plan) => plan.status === "upcoming")
      .sort((a, b) => key(a).localeCompare(key(b)));
    const past = (plans ?? [])
      .filter((plan) => plan.status !== "upcoming")
      .sort((a, b) => key(b).localeCompare(key(a)));
    return { upcoming, past };
  }
  function groupWashQueueLines(plan, board) {
    const lines = [Number.isInteger(board) && board >= 0
      ? cycleFill(WASH.boardLine, { board: padToken(board) })
      : WASH.boardWaiting];
    (plan.members ?? []).forEach((member) => {
      const values = { username: member.username ?? "",
        token: member.token === null || member.token === undefined
          ? "" : padToken(member.token),
        board: Number.isInteger(board) ? padToken(board) : "" };
      if (member.token === null || member.token === undefined) {
        lines.push(cycleFill(WASH.tokenNone, values));
      } else if (!Number.isInteger(board) || board < 0) {
        lines.push(cycleFill(WASH.tokenWaiting, values));
      } else if (board >= member.token) {
        lines.push(cycleFill(WASH.tokenReady, values));
      } else {
        const away = member.token - board;
        lines.push(cycleFill(WASH.tokenAway, { ...values, away,
          plural: away === 1 ? "" : "s" }));
      }
    });
    return lines;
  }
  // Copy wash plan (LAUNDRY.groupWash.copy): plain text,
  // clipboard only. Pure builder (unit-tested by extraction).
  function buildGroupWashCopyText(plan, dateLabel, timeLabel) {
    const lines = [cycleFill(COPY_WASH.heading,
      { date: dateLabel, time: timeLabel })];
    if (plan.status === "cancelled") {
      lines.push("", COPY_WASH.cancelledLine);
    }
    lines.push("", COPY_WASH.membersTitle);
    (plan.members ?? []).forEach((member) => {
      lines.push(cycleFill(COPY_WASH.memberLine, {
        username: member.username ?? "",
        load: member.loadType || WASH.loadNone,
        token: member.token === null || member.token === undefined
          ? "" : cycleFill(COPY_WASH.tokenPart,
              { token: padToken(member.token) }) }));
    });
    if ((plan.notes ?? []).length) {
      lines.push("", COPY_WASH.notesTitle);
      plan.notes.forEach((note) => lines.push(
        cycleFill(COPY_WASH.noteLine,
          { username: note.username ?? "", body: note.body })));
    }
    return lines.join("\n");
  }
  function washBoard() {
    const board = Number(readyNumberEl.textContent.trim());
    return Number.isInteger(board) && board >= 0 ? board : null;
  }
  function updateGroupWashQueue() {
    card.querySelectorAll("[data-wash-queue]").forEach((el) => {
      const plan = washState.plans.find(
        (item) => item.id === el.dataset.washQueue);
      if (plan) el.textContent =
        groupWashQueueLines(plan, washBoard()).join(" ");
    });
  }
  function washTimeLabel(time) {
    const [hours, minutes] = String(time ?? "").split(":")
      .map(Number);
    if (!Number.isInteger(hours)) return time ?? "";
    const suffix = hours >= 12 ? "PM" : "AM";
    return `${hours % 12 || 12}:${String(minutes || 0)
      .padStart(2, "0")} ${suffix}`;
  }
  async function washAction(run, done) {
    try {
      const { data, error } = await run();
      if (error || data?.ok === false) throw error ?? new Error("no");
      washState.status = done(data);
      washState.loaded = false;
      await loadGroupWashPlans();
    } catch {
      washState.status = done(null);
      renderGroupWash();
    }
  }
  function renderGroupWash() {
    const wrap = card.querySelector("#myGroupWash");
    if (!wrap) return;
    wrap.hidden = !washState.signedIn
      || washState.enabled === false;
    if (wrap.hidden) return;
    const current = {
      date: wrap.querySelector("[data-wash-date]")?.value,
      time: wrap.querySelector("[data-wash-time]")?.value,
      code: wrap.querySelector("[data-wash-code]")?.value,
    };
    if (current.date || current.time || current.code) {
      washState.form = { ...(washState.form ?? {}),
        date: current.date || washState.form?.date,
        time: current.time || washState.form?.time,
        code: current.code ?? "" };
    }
    const noteDrafts = {};
    wrap.querySelectorAll("[data-wash-note]").forEach((input) => {
      if (input.value) noteDrafts[input.dataset.washNote] =
        input.value;
    });
    wrap.replaceChildren();
    const line = (text, cls = "laundry-history-row") => {
      const el = document.createElement("p");
      el.className = cls; el.textContent = text; wrap.append(el);
      return el;
    };
    const button = (label, onClick) => {
      const el = document.createElement("button");
      el.type = "button"; el.className = "laundry-token-copy-btn";
      el.textContent = label;
      el.addEventListener("click", onClick); return el;
    };
    const title = document.createElement("h3");
    title.className = "laundry-history-title";
    title.textContent = WASH.title ?? "";
    wrap.append(title);
    line(WASH.intro, "laundry-watcher-status");
    if (!washState.loaded && !washState.failed) {
      line(WASH.loading, "laundry-watcher-status"); return;
    }
    if (washState.failed && !washState.loaded) {
      line(WASH.failed, "laundry-watcher-status"); return;
    }
    const form = washState.form ?? {};
    const controls = document.createElement("form");
    controls.className = "laundry-watcher-form";
    controls.addEventListener("submit",
      (event) => event.preventDefault());
    const dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.setAttribute("data-wash-date", "");
    dateInput.value = form.date || cycleToday();
    dateInput.setAttribute("aria-label", WASH.dateLabel ?? "");
    const timeInput = document.createElement("input");
    timeInput.type = "time";
    timeInput.setAttribute("data-wash-time", "");
    timeInput.value = form.time || "";
    timeInput.setAttribute("aria-label", WASH.timeLabel ?? "");
    controls.append(dateInput, timeInput,
      button(WASH.create, () => void washAction(
        () => supabase.rpc(RPCS.createLaundryGroupWashPlan,
          { p_date: dateInput.value || null,
            p_time: timeInput.value || null }),
        (data) => (data?.ok ? WASH.created : WASH.createFailed))));
    wrap.append(controls);
    const joinRow = document.createElement("form");
    joinRow.className = "laundry-watcher-form";
    joinRow.addEventListener("submit",
      (event) => event.preventDefault());
    const codeInput = document.createElement("input");
    codeInput.type = "text";
    codeInput.setAttribute("data-wash-code", "");
    codeInput.maxLength = WASH.codeLength ?? 6;
    codeInput.placeholder = WASH.joinPlaceholder ?? "";
    codeInput.autocomplete = "off";
    codeInput.value = form.code ?? "";
    joinRow.append(codeInput,
      button(WASH.join, () => void washAction(
        () => supabase.rpc(RPCS.joinLaundryGroupWashPlan,
          { p_code: codeInput.value }),
        (data) => (!data?.ok ? WASH.joinFailed
          : data.already ? WASH.joinAlready : WASH.joined))));
    wrap.append(joinRow);
    const { upcoming, past } = buildGroupWashSections(washState.plans);
    if (!upcoming.length && !past.length) {
      line(WASH.empty, "laundry-watcher-status");
    }
    const renderPlan = (plan) => {
      line(cycleFill(WASH.planLine, {
        date: cycleFmtDay(plan.date),
        time: washTimeLabel(plan.time) })
        + (plan.status === "cancelled"
          ? ` · ${WASH.cancelled}` : ""),
        "laundry-history-title");
      line(cycleFill(WASH.codeLine, { code: plan.code }));
      if (washState.copyEnabled) {
        const copyRow = document.createElement("div");
        copyRow.className = "laundry-watcher-form";
        copyRow.append(button(
          washState.copyStatus[plan.id] || COPY_WASH.label,
          async () => {
            try {
              await navigator.clipboard.writeText(
                buildGroupWashCopyText(plan,
                  cycleFmtDay(plan.date), washTimeLabel(plan.time)));
              washState.copyStatus[plan.id] = COPY_WASH.copiedLabel;
              // Member-checked count only; fire-and-forget.
              void supabase.rpc(RPCS.recordLaundryGroupWashCopy,
                { p_plan: plan.id }).then(() => {}, () => {});
            } catch {
              washState.copyStatus[plan.id] = COPY_WASH.failedLabel;
            }
            renderGroupWash();
            setTimeout(() => {
              delete washState.copyStatus[plan.id];
              renderGroupWash();
            }, COPY_WASH.feedbackMs);
          }));
        wrap.append(copyRow);
      }
      line(WASH.membersTitle, "laundry-history-title");
      (plan.members ?? []).forEach((member) => {
        const tags = [member.isMe ? WASH.you : "",
          member.isCreator ? WASH.creator : ""]
          .filter(Boolean).join(", ");
        line(cycleFill(WASH.memberLine, {
          username: `${member.username ?? ""}${tags
            ? ` (${tags})` : ""}`,
          load: member.loadType || WASH.loadNone }));
      });
      line(WASH.queueTitle, "laundry-history-title");
      const queue = line(groupWashQueueLines(plan, washBoard())
        .join(" "));
      queue.setAttribute("data-wash-queue", plan.id);
      if (plan.status === "upcoming") {
        const mineRow = document.createElement("form");
        mineRow.className = "laundry-watcher-form";
        mineRow.addEventListener("submit",
          (event) => event.preventDefault());
        const loadSelect = document.createElement("select");
        loadSelect.setAttribute("aria-label",
          WASH.myLoadLabel ?? "");
        (WASH.loadTypes ?? []).forEach((load) => {
          const option = document.createElement("option");
          option.value = load; option.textContent = load;
          option.selected = load === plan.myLoadType;
          loadSelect.append(option);
        });
        const tokenInput = document.createElement("input");
        tokenInput.type = "number";
        tokenInput.min = "0";
        tokenInput.max = String(PUSH.maxLaundryToken);
        tokenInput.inputMode = "numeric";
        tokenInput.placeholder = WASH.myTokenPlaceholder ?? "";
        tokenInput.setAttribute("aria-label",
          WASH.myTokenLabel ?? "");
        tokenInput.value = plan.myToken ?? "";
        mineRow.append(loadSelect, tokenInput,
          button(WASH.saveMine, () => void washAction(
            () => supabase.rpc(RPCS.setLaundryGroupWashMine, {
              p_plan: plan.id,
              p_load_type: loadSelect.value,
              p_token: tokenInput.value === ""
                ? null : Number(tokenInput.value) }),
            (data) => (data?.ok ? WASH.savedMine
              : WASH.saveMineFailed))));
        wrap.append(mineRow);
      }
      line(WASH.notesTitle, "laundry-history-title");
      if (!(plan.notes ?? []).length) {
        line(WASH.notesEmpty, "laundry-watcher-status");
      }
      (plan.notes ?? []).forEach((note) => {
        const row = document.createElement("p");
        row.className = "laundry-history-row";
        const text = document.createElement("span");
        text.textContent = cycleFill(WASH.noteLine,
          { username: note.username ?? "", body: note.body });
        row.append(text);
        if (note.isMe) {
          row.append(button(WASH.deleteNote,
            () => void washAction(
              () => supabase.rpc(
                RPCS.deleteLaundryGroupWashNote,
                { p_note: note.id }),
              (data) => (data?.ok ? "" : WASH.noteFailed))));
        }
        wrap.append(row);
      });
      if (plan.status === "upcoming") {
        const noteRow = document.createElement("form");
        noteRow.className = "laundry-watcher-form";
        noteRow.addEventListener("submit",
          (event) => event.preventDefault());
        const noteInput = document.createElement("input");
        noteInput.type = "text";
        noteInput.setAttribute("data-wash-note", plan.id);
        noteInput.maxLength = WASH.noteMax ?? 300;
        noteInput.placeholder = WASH.notePlaceholder ?? "";
        noteInput.autocomplete = "off";
        noteInput.value = noteDrafts[plan.id] ?? "";
        noteRow.append(noteInput,
          button(WASH.addNote, () => void washAction(
            () => supabase.rpc(RPCS.addLaundryGroupWashNote,
              { p_plan: plan.id, p_body: noteInput.value }),
            (data) => (data?.ok ? "" : WASH.noteFailed))));
        wrap.append(noteRow);
      }
      if (plan.status !== "cancelled") {
        const actions = document.createElement("div");
        actions.className = "laundry-watcher-form";
        actions.append(button(plan.isCreator
          ? WASH.cancel : WASH.leave, () => {
          if (!window.confirm(plan.isCreator
            ? WASH.cancelConfirm : WASH.leaveConfirm)) return;
          void washAction(
            () => supabase.rpc(RPCS.leaveLaundryGroupWashPlan,
              { p_plan: plan.id }),
            (data) => (!data?.ok ? WASH.leaveFailed
              : data.cancelled ? WASH.cancelledDone : WASH.left));
        }));
        wrap.append(actions);
      }
    };
    if (upcoming.length) {
      line(WASH.upcomingTitle, "laundry-history-title");
      upcoming.forEach(renderPlan);
    }
    if (past.length) {
      line(WASH.pastTitle, "laundry-history-title");
      past.forEach(renderPlan);
    }
    if (washState.status) {
      line(washState.status, "laundry-watcher-status");
    }
  }
  async function loadGroupWashPlans() {
    if (washState.loading) return;
    if (washState.loaded) { renderGroupWash(); return; }
    washState.loading = true;
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session?.session?.user) {
        washState.signedIn = false; washState.loading = false;
        renderGroupWash(); return;
      }
      washState.signedIn = true;
      renderGroupWash();
      const countView = !washState.counted;
      const { data, error } = await supabase.rpc(
        RPCS.myLaundryGroupWashPlans,
        { p_count_view: countView });
      if (error) throw error;
      if (countView) washState.counted = true;
      washState.enabled = data?.enabled !== false;
      washState.copyEnabled = data?.copyEnabled !== false;
      washState.plans = Array.isArray(data?.plans)
        ? data.plans : [];
      washState.loaded = true; washState.failed = false;
    } catch { washState.failed = true; }
    washState.loading = false;
    renderGroupWash();
  }
  void loadCyclePlanner();
  void loadGroupWashPlans();
  void loadTokenHistory(getSavedToken());
  new MutationObserver(refreshWatcher).observe(readyNumberEl, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  refreshWatcher();
  if (getSavedToken() !== null && "serviceWorker" in navigator && "PushManager" in window) {
    void navigator.serviceWorker.getRegistration()
      .then((registration) => registration?.pushManager.getSubscription())
      .then((subscription) => {
        // A stale subscription with denied/default permission delivers
        // nothing; only granted permission + subscription hides the hint.
        alertsHint.hidden = Boolean(subscription)
          && "Notification" in window && Notification.permission === "granted";
      })
      .catch(() => {});
  } else if (getSavedToken() !== null) {
    alertsHint.hidden = false;
  }
}
