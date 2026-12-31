// Surround: search and play YouTube embedded here by default. A
// YouTube iframe is cross-origin, so its audio cannot be routed
// per-speaker directly (setSinkId exists only on media elements).
// Advanced all-speaker routes are a local audio file, or capturing
// this tab's audio (Chrome/Edge desktop) and copying that stream to
// each selected output.
// Each output gets its own WebAudio chain: delay -> 5-band EQ ->
// volume -> MediaStreamDestination -> <audio setSinkId(device)>.
import { EXTERNAL_URLS, LISTENING, SITE_SETTING_KEYS, STORAGE_KEYS, TABLES, RPCS } from "./config.js";

const MS = LISTENING.multiSpeaker;
const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Singleton state: lobby re-renders must not kill playing audio.
const state = {
  enabled: null, // null = not checked yet
  devices: [], // {deviceId, label}
  selected: new Set(),
  perDevice: new Map(), // deviceId -> {volume, delayMs}
  eqGains: [...MS.eqPresets[0].gains],
  preset: MS.eqPresets[0].id,
  masterVolume: MS.defaultVolume,
  loop: false,
  file: null,
  fileUrl: "",
  ctx: null,
  master: null,
  source: null,
  sourceKind: "", // "file" | "tab"
  fileEl: null,
  captureStream: null,
  outputs: new Map(), // deviceId -> {audio, gain, delay, filters}
  playing: false,
  youtubeQuery: "",
  youtubeResults: [],
  youtubeVideo: null,
  youtubeStatus: "",
  youtubeSearchSeq: 0,
  youtubeSearchTimer: null,
  advancedOpen: false,
  status: "",
  supabase: null,
  container: null,
  deviceListenerBound: false,
};
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.jamMultiSpeaker) || "null");
  if (Array.isArray(saved?.eqGains) && saved.eqGains.length === MS.eqBands.length)
    state.eqGains = saved.eqGains.map((g) => Math.max(MS.eqMinDb, Math.min(MS.eqMaxDb, Number(g) || 0)));
  if (typeof saved?.masterVolume === "number") state.masterVolume = saved.masterVolume;
  if (typeof saved?.preset === "string") state.preset = saved.preset;
} catch {}

const supported = () =>
  typeof HTMLMediaElement !== "undefined" &&
  typeof HTMLMediaElement.prototype.setSinkId === "function" &&
  Boolean(navigator.mediaDevices?.enumerateDevices);
const captureSupported = () => Boolean(navigator.mediaDevices?.getDisplayMedia);

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEYS.jamMultiSpeaker, JSON.stringify({
      eqGains: state.eqGains, masterVolume: state.masterVolume, preset: state.preset,
    }));
  } catch {}
}

async function checkEnabled(supabase) {
  if (state.enabled !== null) return state.enabled;
  try {
    const { data } = await supabase.from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.jamMultiSpeakerEnabled).maybeSingle();
    state.enabled = data?.value !== "false";
  } catch { state.enabled = true; }
  return state.enabled;
}

function normalizeLabel(label) {
  let text = String(label || "").trim();
  for (const prefix of MS.aliasPrefixes)
    if (text.toLowerCase().startsWith(prefix.toLowerCase())) text = text.slice(prefix.length).trim();
  return text;
}

function youtubeVideoId(text) {
  const value = String(text || "").trim();
  if (/^[\w-]{11}$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(url.hostname)) return "";
    if (url.hostname.endsWith("youtu.be")) return url.pathname.split("/").filter(Boolean)[0] || "";
    if (url.searchParams.get("v")) return url.searchParams.get("v");
    const parts = url.pathname.split("/").filter(Boolean);
    if (["shorts", "embed", "live"].includes(parts[0])) return parts[1] || "";
  } catch {}
  return "";
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function playYoutube(video) {
  if (!video?.id) return;
  state.youtubeVideo = video;
  state.youtubeResults = [];
  state.youtubeStatus = "";
  state.status = "";
  void recordUse("youtube", 1);
  render();
}

function bindYoutubeResults(box) {
  box.querySelectorAll("[data-multi-youtube-result]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const result = state.youtubeResults[Number(btn.dataset.multiYoutubeResult)];
      if (result) playYoutube(result);
    }));
}

function paintYoutubeResults() {
  const box = state.container;
  if (!box) return;
  const list = box.querySelector("[data-multi-youtube-results]");
  const status = box.querySelector("[data-multi-youtube-status]");
  if (status) status.textContent = state.youtubeStatus;
  if (!list) return;
  list.innerHTML = state.youtubeResults.map((result, index) => `
    <li class="listen-result">
      <span class="listen-result-main">
        ${result.thumbnail ? `<img class="listen-thumb" src="${esc(result.thumbnail)}" alt="" loading="lazy">` : `<span class="listen-thumb listen-thumb-empty" aria-hidden="true"></span>`}
        <span class="listen-result-text"><strong>${esc(result.title)}</strong>
        <small>${esc(result.subtitle)}${result.durationSeconds ? ` · ${formatDuration(result.durationSeconds)}` : ""}</small></span>
      </span>
      <button type="button" class="listen-btn listen-btn-primary btn-primary" data-multi-youtube-result="${index}">${esc(MS.youtubePlayLabel)}</button>
    </li>`).join("");
  bindYoutubeResults(box);
}

async function searchYoutube(rawQuery) {
  const query = String(rawQuery || "").trim().slice(0, LISTENING.searchMaxLength);
  if (query.length < LISTENING.searchMinLength) {
    state.youtubeResults = [];
    state.youtubeStatus = "";
    paintYoutubeResults();
    return;
  }
  const seq = ++state.youtubeSearchSeq;
  state.youtubeStatus = MS.youtubeSearchingText;
  paintYoutubeResults();
  try {
    const { data: { session } } = await state.supabase.auth.getSession();
    const response = await fetch(`${LISTENING.search.endpoint}?q=${encodeURIComponent(query)}`, {
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      signal: AbortSignal.timeout(LISTENING.searchClientTimeoutMs),
    });
    const data = await response.json().catch(() => null);
    if (seq !== state.youtubeSearchSeq) return;
    if (!response.ok) throw new Error(data?.error || MS.youtubeSearchFailedText);
    state.youtubeResults = data.results ?? [];
    state.youtubeStatus = state.youtubeResults.length ? "" : MS.youtubeNoResultsText;
  } catch {
    if (seq !== state.youtubeSearchSeq) return;
    state.youtubeResults = [];
    state.youtubeStatus = MS.youtubeSearchFailedText;
  }
  paintYoutubeResults();
}

function ensureYoutubePlayer(box) {
  const mount = box.querySelector("[data-multi-player]");
  if (!mount || !state.youtubeVideo) return;
  if (mount.dataset.videoId === state.youtubeVideo.id && mount.querySelector("iframe")) return;
  mount.dataset.videoId = state.youtubeVideo.id;
  const frame = document.createElement("iframe");
  frame.src = `${EXTERNAL_URLS.youtubeEmbed}${encodeURIComponent(state.youtubeVideo.id)}?autoplay=1&playsinline=1&rel=0&modestbranding=1`;
  frame.title = state.youtubeVideo.title || MS.youtubeTitle;
  frame.allow = "autoplay; encrypted-media; picture-in-picture";
  frame.allowFullscreen = true;
  mount.replaceChildren(frame);
}

async function refreshDevices({ askNames = false } = {}) {
  if (!supported()) return;
  if (askNames) {
    // Labels are blank until the page has media permission; the mic
    // stream is stopped immediately and never recorded.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
    } catch {}
  }
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const outputs = all.filter((d) => d.kind === "audiooutput");
  // Windows/Chrome lists one physical speaker up to three times:
  // "Default - X", "Communications - X" and plain "X" are aliases of
  // the same device. Keep one row per real speaker (prefer the plain
  // entry), or it would be ticked and played multiple times.
  const bySpeaker = new Map();
  for (const d of outputs) {
    const label = normalizeLabel(d.label);
    const key = `${label.toLowerCase()}|${d.groupId || ""}`;
    const existing = bySpeaker.get(key);
    if (!existing || (MS.aliasIds.includes(existing.deviceId) && !MS.aliasIds.includes(d.deviceId)))
      bySpeaker.set(key, { deviceId: d.deviceId, label, groupId: d.groupId || "" });
  }
  state.devices = [...bySpeaker.values()].map((d, i) => ({
    deviceId: d.deviceId,
    label: d.label || (MS.aliasIds.includes(d.deviceId) ? MS.defaultLabel : `${MS.speakerFallback} ${i + 1}`),
  }));
  // Keep selections that still exist; first sight selects everything
  // the OS exposes so "all speakers" is one tap away.
  const ids = new Set(state.devices.map((d) => d.deviceId));
  state.selected = new Set([...state.selected].filter((id) => ids.has(id)));
  if (!state.selected.size) state.devices.forEach((d) => state.selected.add(d.deviceId));
}

function ensureContext() {
  if (!state.ctx) {
    state.ctx = new (window.AudioContext || window.webkitAudioContext)();
    state.master = state.ctx.createGain();
    state.master.gain.value = state.masterVolume;
  }
  return state.ctx;
}

function buildOutput(deviceId) {
  const ctx = ensureContext();
  const prefs = state.perDevice.get(deviceId) ?? { volume: MS.defaultVolume, delayMs: 0 };
  const delay = ctx.createDelay(MS.maxDelayMs / 1000 + 0.1);
  delay.delayTime.value = prefs.delayMs / 1000;
  const filters = MS.eqBands.map((band, i) => {
    const f = ctx.createBiquadFilter();
    f.type = band.type;
    f.frequency.value = band.frequency;
    f.Q.value = MS.eqQ;
    f.gain.value = state.eqGains[i];
    return f;
  });
  const gain = ctx.createGain();
  gain.gain.value = prefs.volume;
  const dest = ctx.createMediaStreamDestination();
  let node = delay;
  for (const f of filters) { node.connect(f); node = f; }
  node.connect(gain).connect(dest);
  state.master.connect(delay);
  const audio = new Audio();
  audio.srcObject = dest.stream;
  const out = { audio, gain, delay, filters, dest };
  state.outputs.set(deviceId, out);
  return out;
}

async function startOutputs() {
  ensureContext();
  await state.ctx.resume().catch(() => {});
  const started = [];
  for (const deviceId of state.selected) {
    const out = buildOutput(deviceId);
    try {
      await out.audio.setSinkId(deviceId);
      await out.audio.play();
      started.push(deviceId);
    } catch { /* device vanished / not routable: skip it */ }
  }
  return started;
}

function teardownOutputs() {
  for (const out of state.outputs.values()) {
    try { out.audio.pause(); out.audio.srcObject = null; } catch {}
    try { out.delay.disconnect(); out.gain.disconnect(); } catch {}
    out.filters.forEach((f) => { try { f.disconnect(); } catch {} });
  }
  state.outputs.clear();
}

export function stopMultiSpeaker() {
  try { state.source?.disconnect(); } catch {}
  state.source = null;
  if (state.fileEl) { state.fileEl.pause(); }
  if (state.captureStream) {
    state.captureStream.getTracks().forEach((t) => t.stop());
    state.captureStream = null;
  }
  teardownOutputs();
  state.playing = false;
  state.sourceKind = "";
}

async function recordUse(mode, outputs) {
  try { await state.supabase?.rpc(RPCS.recordJamMultiSpeakerUse, { p_mode: mode, p_outputs: outputs }); }
  catch {}
}

async function playFile() {
  if (!state.selected.size) { state.status = MS.selectFirstText; render(); return; }
  if (!state.file) { state.status = MS.fileFirstText; render(); return; }
  stopMultiSpeaker();
  ensureContext();
  if (!state.fileEl) state.fileEl = new Audio();
  if (state.fileUrl) URL.revokeObjectURL(state.fileUrl);
  state.fileUrl = URL.createObjectURL(state.file);
  state.fileEl.src = state.fileUrl;
  state.fileEl.loop = state.loop;
  if (!state.fileEl.dataset.routed) {
    state.source = state.ctx.createMediaElementSource(state.fileEl);
    state.fileEl.dataset.routed = "true";
  }
  state.source.connect(state.master);
  const started = await startOutputs();
  if (!started.length) { stopMultiSpeaker(); state.status = MS.playFailedText; render(); return; }
  try { await state.fileEl.play(); }
  catch { stopMultiSpeaker(); state.status = MS.playFailedText; render(); return; }
  state.playing = true;
  state.sourceKind = "file";
  state.status = `${MS.playingLabel} ${started.length} ${MS.speakersUnit} · ${state.file.name}`;
  void recordUse("file", started.length);
  render();
}

async function playTab() {
  if (!state.selected.size) { state.status = MS.selectFirstText; render(); return; }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch { state.status = MS.captureFailedText; render(); return; }
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((t) => t.stop());
    state.status = MS.noTabAudioText;
    render();
    return;
  }
  stopMultiSpeaker();
  ensureContext();
  state.captureStream = stream;
  state.source = state.ctx.createMediaStreamSource(stream);
  state.source.connect(state.master);
  stream.getAudioTracks()[0].addEventListener("ended", () => {
    if (state.sourceKind === "tab") { stopMultiSpeaker(); state.status = ""; render(); }
  });
  const started = await startOutputs();
  if (!started.length) { stopMultiSpeaker(); state.status = MS.playFailedText; render(); return; }
  state.playing = true;
  state.sourceKind = "tab";
  state.status = `${MS.playingLabel} ${started.length} ${MS.speakersUnit}`;
  void recordUse("tab", started.length);
  render();
}

async function testDevice(deviceId) {
  ensureContext();
  await state.ctx.resume().catch(() => {});
  const dest = state.ctx.createMediaStreamDestination();
  const audio = new Audio();
  audio.srcObject = dest.stream;
  try { await audio.setSinkId(deviceId); await audio.play(); } catch { return; }
  const osc = state.ctx.createOscillator();
  const gain = state.ctx.createGain();
  osc.frequency.value = MS.testToneHz;
  gain.gain.setValueAtTime(MS.testToneGain, state.ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, state.ctx.currentTime + MS.testToneMs / 1000);
  osc.connect(gain).connect(dest);
  osc.start();
  osc.stop(state.ctx.currentTime + MS.testToneMs / 1000);
  setTimeout(() => { try { audio.pause(); audio.srcObject = null; } catch {} }, MS.testToneMs + 200);
}

function applyEq() {
  for (const out of state.outputs.values())
    out.filters.forEach((f, i) => { f.gain.value = state.eqGains[i]; });
  savePrefs();
}

function deviceRow(device) {
  const prefs = state.perDevice.get(device.deviceId) ?? { volume: MS.defaultVolume, delayMs: 0 };
  return `<div class="listen-multi-device">
    <label class="listen-multi-device-main">
      <input type="checkbox" data-multi-device="${esc(device.deviceId)}" ${state.selected.has(device.deviceId) ? "checked" : ""}>
      <span>${esc(device.label)}</span>
    </label>
    <button type="button" class="listen-btn" data-multi-test="${esc(device.deviceId)}">${esc(MS.testLabel)}</button>
    <label class="listen-multi-slider"><span>${esc(MS.volumeLabel)}</span>
      <input type="range" min="0" max="1" step="0.01" value="${prefs.volume}" data-multi-volume="${esc(device.deviceId)}" aria-label="${esc(MS.volumeLabel)} ${esc(device.label)}"></label>
    <label class="listen-multi-slider"><span>${esc(MS.delayLabel)}</span>
      <input type="range" min="0" max="${MS.maxDelayMs}" step="10" value="${prefs.delayMs}" data-multi-delay="${esc(device.deviceId)}" aria-label="${esc(MS.delayLabel)} ${esc(device.label)}">
      <small data-multi-delay-value>${prefs.delayMs}${esc(MS.delayUnit)}</small></label>
  </div>`;
}

function render() {
  const box = state.container;
  if (!box) return;
  if (state.enabled === false) { box.innerHTML = ""; return; }
  const open = box.querySelector(".listen-multi")?.open ?? (state.playing || Boolean(state.youtubeVideo));
  const oldPlayer = box.querySelector("[data-multi-player]");
  const advancedOpen = state.advancedOpen || state.playing;
  box.innerHTML = `<details class="listen-card listen-multi" ${open ? "open" : ""}>
    <summary><span>${esc(MS.title)}</span><span class="listen-chevron" aria-hidden="true"></span></summary>
    <p>${esc(MS.intro)}</p>
    <form class="listen-form" data-multi-youtube-form>
      <input type="text" data-multi-youtube value="${esc(state.youtubeQuery)}" placeholder="${esc(MS.youtubePlaceholder)}" aria-label="${esc(MS.youtubeTitle)}" autocomplete="off">
      <button type="submit" class="listen-btn listen-btn-primary btn-primary">${esc(MS.youtubeSearchLabel)}</button>
    </form>
    <p class="listen-status listen-status-flush" data-multi-youtube-status role="status">${esc(state.youtubeStatus)}</p>
    <ul class="listen-results" data-multi-youtube-results></ul>
    ${state.youtubeVideo ? `
      <div class="listen-player listen-multi-player" data-multi-player data-video-id="${esc(state.youtubeVideo.id)}"></div>
      <p class="listen-status listen-status-flush"><strong>${esc(state.youtubeVideo.title || MS.youtubeTitle)}</strong>${state.youtubeVideo.subtitle ? ` · ${esc(state.youtubeVideo.subtitle)}` : ""}</p>` : ""}
    <p class="listen-status listen-status-flush">${esc(MS.youtubeNote)}</p>
    <details class="listen-multi-advanced" data-multi-advanced ${advancedOpen ? "open" : ""}>
      <summary>${esc(MS.advancedTitle)}</summary>
      <p class="listen-status listen-status-flush">${esc(MS.advancedNote)}</p>
      ${supported() ? `
      <div class="listen-form">
        <button type="button" class="listen-btn listen-btn-primary btn-primary" data-multi-show>${esc(state.devices.length ? MS.refreshLabel : MS.showSpeakersLabel)}</button>
        ${typeof navigator.mediaDevices.selectAudioOutput === "function"
          ? `<button type="button" class="listen-btn" data-multi-add>${esc(MS.addSpeakerLabel)}</button>` : ""}
      </div>
      <p class="listen-status listen-status-flush">${esc(MS.permissionNote)}</p>
      <div class="listen-multi-devices">${state.devices.length
        ? state.devices.map(deviceRow).join("")
        : `<p class="listen-status listen-status-flush">${esc(MS.noSpeakersText)}</p>`}</div>
      <div class="listen-form">
        <label class="listen-btn" for="multiSpeakerFile">${esc(MS.fileLabel)}</label>
        <input id="multiSpeakerFile" type="file" accept="audio/*" data-multi-file hidden>
        <label class="listen-multi-check"><input type="checkbox" data-multi-loop ${state.loop ? "checked" : ""}> ${esc(MS.loopLabel)}</label>
        ${captureSupported() ? `<button type="button" class="listen-btn" data-multi-tab>${esc(MS.tabLabel)}</button>` : ""}
        ${state.playing ? `<button type="button" class="listen-btn" data-multi-stop>${esc(MS.stopLabel)}</button>` : ""}
      </div>
      <h3 class="listen-multi-eq-title">${esc(MS.eqTitle)}</h3>
      <div class="listen-multi-presets">${MS.eqPresets.map((preset) =>
        `<button type="button" class="listen-btn" data-multi-preset="${esc(preset.id)}" aria-pressed="${state.preset === preset.id}">${esc(preset.label)}</button>`).join("")}</div>
      <div class="listen-multi-eq">${MS.eqBands.map((band, i) => `
        <label class="listen-multi-band"><span>${esc(band.label)}</span>
          <input type="range" min="${MS.eqMinDb}" max="${MS.eqMaxDb}" step="1" value="${state.eqGains[i]}" data-multi-eq="${i}" aria-label="EQ ${esc(band.label)}">
          <small data-multi-eq-value>${state.eqGains[i]} dB</small></label>`).join("")}</div>
      <label class="listen-multi-slider listen-multi-master"><span>${esc(MS.masterVolumeLabel)}</span>
        <input type="range" min="0" max="1" step="0.01" value="${state.masterVolume}" data-multi-master aria-label="${esc(MS.masterVolumeLabel)}"></label>
      ` : `<p class="listen-status listen-status-flush">${esc(MS.unsupportedText)}</p>`}
    </details>
    <p class="listen-status" role="status">${esc(state.status)}</p>
  </details>`;
  const mount = box.querySelector("[data-multi-player]");
  if (mount && oldPlayer?.dataset.videoId === mount.dataset.videoId && oldPlayer.querySelector("iframe")) {
    mount.replaceWith(oldPlayer);
  }
  ensureYoutubePlayer(box);
  paintYoutubeResults();
  bind(box);
}

function bind(box) {
  box.querySelector("[data-multi-show]")?.addEventListener("click", async () => {
    await refreshDevices({ askNames: true });
    render();
  });
  box.querySelector("[data-multi-add]")?.addEventListener("click", async () => {
    try {
      const info = await navigator.mediaDevices.selectAudioOutput();
      if (info?.deviceId) {
        const label = normalizeLabel(info.label) || MS.speakerFallback;
        const existing = state.devices.find((d) => d.deviceId === info.deviceId
          || d.label.toLowerCase() === label.toLowerCase());
        if (existing) state.selected.add(existing.deviceId);
        else {
          state.devices.push({ deviceId: info.deviceId, label });
          state.selected.add(info.deviceId);
        }
      }
    } catch {}
    render();
  });
  box.querySelectorAll("[data-multi-device]").forEach((input) =>
    input.addEventListener("change", () => {
      if (input.checked) state.selected.add(input.dataset.multiDevice);
      else state.selected.delete(input.dataset.multiDevice);
    }));
  box.querySelectorAll("[data-multi-test]").forEach((btn) =>
    btn.addEventListener("click", () => void testDevice(btn.dataset.multiTest)));
  box.querySelectorAll("[data-multi-volume]").forEach((input) =>
    input.addEventListener("input", () => {
      const id = input.dataset.multiVolume;
      const prefs = state.perDevice.get(id) ?? { volume: MS.defaultVolume, delayMs: 0 };
      prefs.volume = Number(input.value);
      state.perDevice.set(id, prefs);
      const out = state.outputs.get(id);
      if (out) out.gain.gain.value = prefs.volume;
    }));
  box.querySelectorAll("[data-multi-delay]").forEach((input) =>
    input.addEventListener("input", () => {
      const id = input.dataset.multiDelay;
      const prefs = state.perDevice.get(id) ?? { volume: MS.defaultVolume, delayMs: 0 };
      prefs.delayMs = Number(input.value);
      state.perDevice.set(id, prefs);
      const out = state.outputs.get(id);
      if (out) out.delay.delayTime.value = prefs.delayMs / 1000;
      const label = input.closest(".listen-multi-slider")?.querySelector("[data-multi-delay-value]");
      if (label) label.textContent = `${prefs.delayMs}${MS.delayUnit}`;
    }));
  box.querySelector("[data-multi-advanced]")?.addEventListener("toggle", (e) => {
    state.advancedOpen = e.target.open;
  });
  box.querySelector("[data-multi-youtube]")?.addEventListener("input", (e) => {
    state.youtubeQuery = e.target.value;
    window.clearTimeout(state.youtubeSearchTimer);
    if (youtubeVideoId(state.youtubeQuery)) {
      state.youtubeResults = [];
      state.youtubeStatus = "";
      paintYoutubeResults();
      return;
    }
    state.youtubeSearchTimer = window.setTimeout(
      () => void searchYoutube(state.youtubeQuery), LISTENING.searchDebounceMs);
  });
  box.querySelector("[data-multi-youtube-form]")?.addEventListener("submit", (e) => {
    e.preventDefault();
    window.clearTimeout(state.youtubeSearchTimer);
    const query = state.youtubeQuery.trim();
    if (!query) { state.youtubeStatus = MS.youtubeEmptyText; paintYoutubeResults(); return; }
    const id = youtubeVideoId(query);
    if (id) playYoutube({ id, title: MS.youtubeTitle, subtitle: "" });
    else void searchYoutube(query);
  });
  box.querySelector("[data-multi-file]")?.addEventListener("change", (e) => {
    state.file = e.target.files?.[0] ?? null;
    if (state.file) void playFile();
  });
  box.querySelector("[data-multi-loop]")?.addEventListener("change", (e) => {
    state.loop = e.target.checked;
    if (state.fileEl) state.fileEl.loop = state.loop;
  });
  box.querySelector("[data-multi-tab]")?.addEventListener("click", () => void playTab());
  box.querySelector("[data-multi-stop]")?.addEventListener("click", () => {
    stopMultiSpeaker();
    state.status = "";
    render();
  });
  box.querySelectorAll("[data-multi-preset]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const preset = MS.eqPresets.find((p) => p.id === btn.dataset.multiPreset);
      if (!preset) return;
      state.preset = preset.id;
      state.eqGains = [...preset.gains];
      applyEq();
      render();
    }));
  box.querySelectorAll("[data-multi-eq]").forEach((input) =>
    input.addEventListener("input", () => {
      const i = Number(input.dataset.multiEq);
      state.eqGains[i] = Number(input.value);
      state.preset = "";
      applyEq();
      const label = input.closest(".listen-multi-band")?.querySelector("[data-multi-eq-value]");
      if (label) label.textContent = `${state.eqGains[i]} dB`;
      box.querySelectorAll("[data-multi-preset]").forEach((b) => b.setAttribute("aria-pressed", "false"));
    }));
  box.querySelector("[data-multi-master]")?.addEventListener("input", (e) => {
    state.masterVolume = Number(e.target.value);
    if (state.master) state.master.gain.value = state.masterVolume;
    savePrefs();
  });
}

export async function mountMultiSpeaker(container, supabase) {
  if (!container) return;
  state.container = container;
  state.supabase = supabase;
  if (!state.deviceListenerBound && navigator.mediaDevices?.addEventListener) {
    state.deviceListenerBound = true;
    navigator.mediaDevices.addEventListener("devicechange", async () => {
      if (!state.devices.length) return;
      await refreshDevices();
      render();
    });
  }
  await checkEnabled(supabase);
  render();
}
