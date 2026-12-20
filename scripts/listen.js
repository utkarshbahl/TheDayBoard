// Jam: host-controlled synced playback. YouTube plays in
// an official embed (ads, if any, are YouTube's — none added by us).
// Spotify / Apple Music audio is DRM-protected and cannot be streamed
// to other people, so those links open in each listener's own app
// with a shared synced timer instead.
import { TABLES, LISTENING, EXTERNAL_URLS } from "./config.js";

const root = document.getElementById("listenRoot");
if (root) void init();

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

function parseLink(raw) {
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtube.com" || host === "music.youtube.com") {
    const id = url.searchParams.get("v");
    if (id) return { provider: "youtube", videoId: id, url: raw.trim() };
  }
  if (host === "youtu.be" && url.pathname.length > 1)
    return { provider: "youtube", videoId: url.pathname.slice(1), url: raw.trim() };
  if (host === "open.spotify.com") return { provider: "spotify", videoId: null, url: raw.trim() };
  if (host === "music.apple.com") return { provider: "apple", videoId: null, url: raw.trim() };
  return null;
}
const providerLabel = { youtube: "YouTube", spotify: "Spotify", apple: "Apple Music" };

async function init() {
  let supabase;
  try { ({ supabase } = await import("./supabase.js")); }
  catch { root.innerHTML = `<section class="listen-card"><p class="listen-status">Jam could not load. Check your connection.</p></section>`; return; }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    root.innerHTML = `<section class="listen-card"><h2>Sign in first</h2><p>Rooms are for signed-in students so the host controls stay safe.</p><p><a class="listen-btn listen-btn-primary" href="signin.html">Sign in</a></p></section>`;
    return;
  }
  let displayName = user.user_metadata?.full_name || user.email?.split("@")[0] || "Listener";
  const { data: profile } = await supabase.from(TABLES.userProfiles)
    .select("display_name, username").eq("id", user.id).maybeSingle();
  if (profile?.display_name) displayName = profile.display_name;
  else if (profile?.username) displayName = `@${profile.username}`;

  let room = null, queue = [], messages = [], channel = null, player = null, playerReady = false;
  let applyingRemote = false, driftTimer = null, clockTimer = null;

  const isHost = () => room && room.host_id === user.id;
  const expectedPosition = () => !room ? 0
    : room.position_seconds + (room.is_playing ? (Date.now() - new Date(room.state_updated_at).getTime()) / 1000 : 0);

  function renderLobby(status = "") {
    root.innerHTML = `
    <div class="listen-lobby">
      <details class="listen-card listen-create">
        <summary><span>Create a room</span><span class="listen-chevron" aria-hidden="true"></span></summary>
        <p>You become the host — you pick the track and control play, pause and seek for everyone.</p>
        <form class="listen-form" data-create>
          <input name="customCode" inputmode="numeric" pattern="[0-9]{4}|[0-9]{6}" maxlength="6" autocomplete="off" placeholder="Custom code (optional, 4 or 6 digits)" aria-label="Custom room code, 4 or 6 digits">
          <button class="listen-btn listen-btn-primary" type="submit">Create room</button>
        </form>
      </details>
      <section class="listen-card"><h2>Join a room</h2>
        <p>Enter the 4 or 6 digit code your friend shared.</p>
        <form class="listen-form" data-join>
          <input name="code" maxlength="6" inputmode="numeric" pattern="[0-9]{4}|[0-9]{6}" autocomplete="off" placeholder="Room code (4 or 6 digits)" aria-label="Room code" required>
          <button class="listen-btn listen-btn-primary" type="submit">Join</button>
        </form>
      </section>
    </div>
    <p class="listen-status" role="status">${esc(status)}</p>
    <div class="listen-note"><strong>How it works:</strong> YouTube plays right here, synced for everyone, with no ads added by us (YouTube may still show its own). Spotify and Apple Music can't be streamed to others, so those open in each person's own app with a shared timer to press play together.</div>`;
    root.querySelector("[data-create]").addEventListener("submit", (e) => { e.preventDefault(); void createRoom(new FormData(e.target).get("customCode").toString().trim()); });
    root.querySelector("[data-join]").addEventListener("submit", (e) => {
      e.preventDefault();
      void joinRoom(new FormData(e.target).get("code").toString().trim());
    });
    const codeParam = new URLSearchParams(location.search).get("room");
    if (codeParam) void joinRoom(codeParam);
  }

  async function createRoom(customCode = "") {
    if (customCode && !/^(\d{4}|\d{6})$/.test(customCode)) { renderLobby("Custom code must be 4 or 6 digits."); return; }
    if (customCode) await supabase.from(TABLES.listeningRooms).delete()
      .eq("code", customCode).lt("expires_at", new Date().toISOString());
    for (let attempt = 0; attempt < LISTENING.codeAttempts; attempt++) {
      const code = customCode || Array.from({ length: LISTENING.codeLength },
        () => LISTENING.codeAlphabet[Math.floor(Math.random() * LISTENING.codeAlphabet.length)]).join("");
      const { data, error } = await supabase.from(TABLES.listeningRooms).insert({
        code, host_id: user.id, host_name: displayName,
        expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString(),
      }).select().single();
      if (!error) { await enterRoom(data); return; }
      if (error.code !== "23505") { renderLobby("Could not create a room right now. Try again."); return; }
      if (customCode) { renderLobby("That code is already in use by a live room. Pick another."); return; }
    }
    renderLobby("Could not create a room right now. Try again.");
  }

  async function joinRoom(code) {
    const { data, error } = await supabase.from(TABLES.listeningRooms)
      .select("*").eq("code", code).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error || !data) { renderLobby("That room code was not found, or the room has ended."); return; }
    await enterRoom(data);
  }

  async function enterRoom(data) {
    room = data;
    history.replaceState(null, "", `listen.html?room=${room.code}`);
    renderRoom();
    await Promise.all([refreshQueue(), refreshMessages()]);
    subscribe();
    loadYouTubeApi();
  }

  function subscribe() {
    channel?.unsubscribe();
    channel = supabase.channel(`listening-${room.code}`, { config: { presence: { key: user.id } } });
    channel
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningRooms, filter: `code=eq.${room.code}` },
        (payload) => {
          if (payload.eventType === "DELETE") { leave("The host ended the room."); return; }
          room = payload.new; renderRoomState(); syncPlayer();
        })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueue, filter: `room_code=eq.${room.code}` },
        () => void refreshQueue())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.listeningMessages, filter: `room_code=eq.${room.code}` },
        (payload) => { messages = [...messages.slice(-LISTENING.maxMessages + 1), payload.new]; renderMessages(); })
      .on("presence", { event: "sync" }, () => renderMembers())
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") await channel.track({ name: displayName, host: isHost() });
      });
  }

  function renderMembers() {
    const el = root.querySelector("[data-members]");
    if (!el || !channel) return;
    const people = Object.values(channel.presenceState()).flat();
    el.innerHTML = people.map((p) =>
      `<span class="listen-member">${esc(p.name)}${p.host ? " · host" : ""}</span>`).join("")
      || `<span class="listen-member">${esc(displayName)}</span>`;
  }

  function renderRoom() {
    root.innerHTML = `
    <section class="listen-card">
      <div class="listen-room-head">
        <div><p class="section-kicker">ROOM CODE</p><div class="listen-code">${esc(room.code)}</div>
        <p class="listen-status">Host: ${esc(room.host_name)}${isHost() ? " (you)" : ""} · Share the code or this page link.</p>
        <div class="listen-members" data-members></div></div>
        <div class="listen-controls listen-controls-flush">
          <button type="button" class="listen-btn" data-copy>Copy invite link</button>
          <button type="button" class="listen-btn" data-leave>${isHost() ? "End room" : "Leave"}</button>
        </div>
      </div>
      <div data-now></div>
      <div class="listen-controls" data-controls></div>
      <p class="listen-status" data-status role="status"></p>
      <h3 class="listen-section-title">${isHost() ? "Play something" : "Suggest a track"}</h3>
      <form class="listen-form" data-add>
        <input name="link" type="url" inputmode="url" placeholder="Paste a YouTube, Spotify or Apple Music link" aria-label="Track link" required>
        ${isHost() ? `<button class="listen-btn listen-btn-primary" type="submit" data-action="play">Play now</button>` : ""}
        <button class="listen-btn" type="submit" data-action="queue">Add to queue</button>
      </form>
      <h3 class="listen-section-title">Queue</h3>
      <ul class="listen-queue" data-queue></ul>
      <h3 class="listen-section-title">Room chat</h3>
      <div class="listen-reactions" data-reactions>${LISTENING.reactions.map((r) =>
        `<button type="button" class="listen-btn" data-reaction="${r}" aria-label="React ${r}">${r}</button>`).join("")}</div>
      <ul class="listen-queue" data-messages></ul>
      <form class="listen-form" data-chat>
        <input name="text" maxlength="${LISTENING.maxChatLength}" placeholder="Say something…" aria-label="Chat message" required>
        <button class="listen-btn listen-btn-primary" type="submit">Send</button>
      </form>
    </section>`;
    root.querySelector("[data-copy]").addEventListener("click", async (e) => {
      try { await navigator.clipboard.writeText(`${EXTERNAL_URLS.siteOrigin}/listen.html?room=${room.code}`); e.target.textContent = "Copied"; }
      catch { setStatus("Copy the room code instead: " + room.code); }
    });
    root.querySelector("[data-leave]").addEventListener("click", () => void leave());
    root.querySelector("[data-add]").addEventListener("submit", (e) => {
      e.preventDefault();
      const action = e.submitter?.dataset.action ?? "queue";
      void addTrack(new FormData(e.target).get("link").toString(), action);
      e.target.reset();
    });
    root.querySelector("[data-chat]").addEventListener("submit", (e) => {
      e.preventDefault();
      void sendMessage(new FormData(e.target).get("text").toString());
      e.target.reset();
    });
    root.querySelector("[data-reactions]").addEventListener("click", (e) => {
      const r = e.target.closest("[data-reaction]")?.dataset.reaction;
      if (r) void sendMessage(r);
    });
    renderRoomState(); renderQueue(); renderMessages(); renderMembers();
  }

  function setStatus(text) {
    const el = root.querySelector("[data-status]");
    if (el) el.textContent = text;
  }

  function renderRoomState() {
    const now = root.querySelector("[data-now]");
    const controls = root.querySelector("[data-controls]");
    if (!now || !controls || !room) return;
    if (!room.track_url) {
      now.innerHTML = `<div class="listen-player"><div class="listen-player-empty">Nothing playing yet.${isHost() ? " Paste a link below." : " Waiting for the host."}</div></div>`;
      controls.innerHTML = "";
      return;
    }
    if (room.provider === "youtube") {
      if (!now.querySelector("#listenPlayer")) now.innerHTML = `<div class="listen-player"><div id="listenPlayer"></div></div>`;
      if (playerReady && player?.getVideoData?.().video_id !== room.video_id) loadVideo();
    } else {
      now.innerHTML = `<div class="listen-note"><strong>${esc(providerLabel[room.provider])} track</strong>
        <p>${esc(room.track_url)}</p>
        <p>Open it in your own app, then press play when the host starts the timer. Audio can't be streamed from ${esc(providerLabel[room.provider])} to other people.</p>
        <a class="listen-btn listen-btn-primary" href="${esc(room.track_url)}" target="_blank" rel="noopener">Open in ${esc(providerLabel[room.provider])}</a></div>`;
    }
    controls.innerHTML = `
      ${isHost() ? `<button type="button" class="listen-btn listen-btn-primary" data-toggle>${room.is_playing ? "Pause" : "Play"}</button>` : ""}
      <span class="listen-time" data-clock>${fmt(expectedPosition())}</span>
      ${isHost() && room.provider === "youtube" ? `<input type="range" min="0" max="100" value="0" data-seek aria-label="Seek">` : ""}
      <span class="listen-status listen-status-flush">${room.is_playing ? "Playing" : "Paused"} · ${esc(providerLabel[room.provider] ?? "")}</span>`;
    controls.querySelector("[data-toggle]")?.addEventListener("click", () => void togglePlay());
    controls.querySelector("[data-seek]")?.addEventListener("change", (e) => {
      const duration = player?.getDuration?.() || 0;
      if (duration) void setState({ position_seconds: (Number(e.target.value) / 100) * duration });
    });
    clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      const clock = root.querySelector("[data-clock]");
      if (clock) clock.textContent = fmt(expectedPosition());
      const seek = root.querySelector("[data-seek]");
      const duration = player?.getDuration?.() || 0;
      if (seek && duration && document.activeElement !== seek)
        seek.value = String(Math.min(100, (expectedPosition() / duration) * 100));
    }, LISTENING.clockMs);
  }

  async function setState(patch) {
    if (!isHost()) return;
    const next = { ...patch, state_updated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString() };
    const { data, error } = await supabase.from(TABLES.listeningRooms)
      .update(next).eq("code", room.code).select().single();
    if (error) { setStatus("Could not update the room. Try again."); return; }
    room = data; renderRoomState(); syncPlayer();
  }

  async function togglePlay() {
    await setState({ is_playing: !room.is_playing, position_seconds: expectedPosition() });
  }

  async function addTrack(raw, action) {
    const parsed = parseLink(raw);
    if (!parsed) { setStatus("That link is not YouTube, Spotify or Apple Music."); return; }
    if (action === "play" && isHost()) {
      await setState({ provider: parsed.provider, video_id: parsed.videoId,
        track_url: parsed.url, is_playing: true, position_seconds: 0 });
      setStatus("Playing for everyone.");
      return;
    }
    const { error } = await supabase.from(TABLES.listeningQueue).insert({
      room_code: room.code, added_by: user.id, added_by_name: displayName,
      provider: parsed.provider, video_id: parsed.videoId, track_url: parsed.url,
    });
    setStatus(error ? "Could not add to the queue." : "Added to the queue.");
    if (!error) void refreshQueue();
  }

  async function refreshQueue() {
    if (!room) return;
    const { data } = await supabase.from(TABLES.listeningQueue)
      .select("*").eq("room_code", room.code).order("created_at");
    queue = data ?? []; renderQueue();
  }

  function renderQueue() {
    const el = root.querySelector("[data-queue]");
    if (!el) return;
    el.innerHTML = queue.map((item) => `<li>
      <span><strong>${esc(providerLabel[item.provider] ?? item.provider)}</strong>
      <small>${esc(item.track_url)} · added by ${esc(item.added_by_name)}</small></span>
      <span class="listen-queue-actions">
        ${isHost() ? `<button type="button" class="listen-btn" data-play-queued="${item.id}">Play</button>` : ""}
        ${isHost() || item.added_by === user.id ? `<button type="button" class="listen-btn" data-remove-queued="${item.id}">Remove</button>` : ""}
      </span></li>`).join("") || `<li><span>Queue is empty.</span></li>`;
    el.querySelectorAll("[data-play-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const item = queue.find((q) => q.id === btn.dataset.playQueued);
      if (!item) return;
      await supabase.from(TABLES.listeningQueue).delete().eq("id", item.id);
      await setState({ provider: item.provider, video_id: item.video_id,
        track_url: item.track_url, is_playing: true, position_seconds: 0 });
    }));
    el.querySelectorAll("[data-remove-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      await supabase.from(TABLES.listeningQueue).delete().eq("id", btn.dataset.removeQueued);
      void refreshQueue();
    }));
  }

  async function refreshMessages() {
    if (!room) return;
    const { data } = await supabase.from(TABLES.listeningMessages)
      .select("*").eq("room_code", room.code).order("created_at", { ascending: false })
      .limit(LISTENING.maxMessages);
    messages = (data ?? []).reverse(); renderMessages();
  }

  function renderMessages() {
    const el = root.querySelector("[data-messages]");
    if (!el) return;
    el.innerHTML = messages.map((m) => `<li><span><strong>${esc(m.sender_name)}</strong>
      <small>${esc(m.body)}</small></span></li>`).join("") || `<li><span>No messages yet.</span></li>`;
  }

  async function sendMessage(body) {
    body = body.trim();
    if (!body) return;
    const { error } = await supabase.from(TABLES.listeningMessages).insert({
      room_code: room.code, sender_id: user.id, sender_name: displayName, body,
    });
    if (error) setStatus("Message could not send.");
  }

  // --- YouTube IFrame API (official embed; modestbranding, rel=0) ---
  function loadYouTubeApi() {
    if (window.YT?.Player) { createPlayer(); return; }
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); createPlayer(); };
    if (!document.querySelector(`script[src="${EXTERNAL_URLS.youtubeIframeApi}"]`)) {
      const script = document.createElement("script");
      script.src = EXTERNAL_URLS.youtubeIframeApi;
      document.head.append(script);
    }
  }

  function createPlayer() {
    const mount = document.getElementById("listenPlayer");
    if (!mount || player) { if (playerReady) loadVideo(); return; }
    player = new window.YT.Player("listenPlayer", {
      width: "100%", height: "100%",
      playerVars: { controls: 0, modestbranding: 1, rel: 0, playsinline: 1, disablekb: 1 },
      events: {
        onReady: () => { playerReady = true; loadVideo(); startDriftCorrection(); },
        onStateChange: (event) => {
          // Listeners tapping the video must not break sync.
          if (!isHost() && !applyingRemote && room?.provider === "youtube") syncPlayer(true);
          if (isHost() && event.data === window.YT.PlayerState.ENDED && queue.length)
            root.querySelector("[data-play-queued]")?.click();
        },
      },
    });
  }

  function loadVideo() {
    if (!playerReady || room?.provider !== "youtube" || !room.video_id) return;
    applyingRemote = true;
    player.loadVideoById({ videoId: room.video_id, startSeconds: expectedPosition() });
    if (!room.is_playing) setTimeout(() => player.pauseVideo(), LISTENING.pauseDelayMs);
    setTimeout(() => { applyingRemote = false; }, LISTENING.applyingMs);
  }

  function syncPlayer(force = false) {
    if (!playerReady || room?.provider !== "youtube") { createPlayer(); return; }
    if (player.getVideoData?.().video_id !== room.video_id) { loadVideo(); return; }
    applyingRemote = true;
    const drift = Math.abs((player.getCurrentTime?.() || 0) - expectedPosition());
    if (force || drift > LISTENING.driftThresholdSeconds) player.seekTo(expectedPosition(), true);
    if (room.is_playing) player.playVideo(); else player.pauseVideo();
    setTimeout(() => { applyingRemote = false; }, LISTENING.applyingMs);
  }

  function startDriftCorrection() {
    clearInterval(driftTimer);
    driftTimer = setInterval(() => { if (!document.hidden) syncPlayer(); }, LISTENING.driftCheckMs);
  }

  async function leave(message) {
    clearInterval(driftTimer); clearInterval(clockTimer);
    if (isHost() && !message) await supabase.from(TABLES.listeningRooms).delete().eq("code", room.code);
    await channel?.unsubscribe();
    channel = null; room = null; queue = []; messages = [];
    history.replaceState(null, "", "listen.html");
    renderLobby(message ?? "");
  }

  renderLobby();
}
