// Jam: synced playback; everyone in the room can add, reorder,
// remove and play queued songs. Host keeps pause/seek/end-room. YouTube plays in
// an official embed (ads, if any, are YouTube's — none added by us).
// Spotify audio is DRM-protected and cannot be streamed to other
// people, so those links open in each listener's own app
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
  return null;
}
const providerLabel = { youtube: "YouTube", spotify: "Spotify" };

async function init() {
  let supabase;
  try { ({ supabase } = await import("./supabase.js")); }
  catch { root.innerHTML = `<section class="listen-card"><p class="listen-status">Jam could not load. Check your connection.</p></section>`; return; }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    root.innerHTML = `<section class="listen-card"><h2>Sign in first</h2><p>Rooms are for signed-in students so everyone in the room can queue safely.</p><p><a class="listen-btn listen-btn-primary" href="signin.html">Sign in</a></p></section>`;
    return;
  }
  let displayName = user.user_metadata?.full_name || user.email?.split("@")[0] || "Listener";
  const { data: profile } = await supabase.from(TABLES.userProfiles)
    .select("display_name, username").eq("id", user.id).maybeSingle();
  if (profile?.display_name) displayName = profile.display_name;
  else if (profile?.username) displayName = `@${profile.username}`;

  let room = null, queue = [], messages = [], channel = null, player = null, playerReady = false;
  let applyingRemote = false, driftTimer = null, clockTimer = null, memberTimer = null;
  let searchProvider = LISTENING.searchProviders[0].id, searchResults = [], searchTimer = null;
  let searchSeq = 0, searchAbort = null;
  const searchMeta = () => LISTENING.searchProviders.find((item) => item.id === searchProvider);

  const isHost = () => room && room.host_id === user.id;
  const expectedPosition = () => !room ? 0
    : room.position_seconds + (room.is_playing ? (Date.now() - new Date(room.state_updated_at).getTime()) / 1000 : 0);

  function renderLobby(status = "") {
    root.innerHTML = `
    <div class="listen-lobby">
      <details class="listen-card listen-create">
        <summary><span>Create a room</span><span class="listen-chevron" aria-hidden="true"></span></summary>
        <p>You become the host and control pause and seek. Everyone in the room can add, reorder, remove and play songs. A random 6 digit room code is generated for you to share.</p>
        <form class="listen-form" data-create>
          <button class="listen-btn listen-btn-primary" type="submit">Create room</button>
        </form>
      </details>
      <section class="listen-card"><h2>Join a room</h2>
        <p>Enter the 6 digit code your friend shared.</p>
        <form class="listen-form" data-join>
          <input name="code" maxlength="6" inputmode="numeric" pattern="[0-9]{6}" autocomplete="off" placeholder="Room code (6 digits)" aria-label="Room code" required>
          <button class="listen-btn listen-btn-primary" type="submit">Join</button>
        </form>
      </section>
    </div>
    <p class="listen-status" role="status">${esc(status)}</p>
    <div class="listen-note"><strong>How it works:</strong> Search YouTube or Spotify inside the room — no link pasting needed. YouTube plays right here, synced for everyone, with no ads added by us (YouTube may still show its own). Spotify can't be streamed to others, so it opens in each person's own app with a shared timer to press play together.</div>`;
    root.querySelector("[data-create]").addEventListener("submit", (e) => { e.preventDefault(); void createRoom(); });
    root.querySelector("[data-join]").addEventListener("submit", (e) => {
      e.preventDefault();
      void joinRoom(new FormData(e.target).get("code").toString().trim());
    });
    const codeParam = new URLSearchParams(location.search).get("room");
    if (codeParam) void joinRoom(codeParam);
  }

  async function createRoom() {
    for (let attempt = 0; attempt < LISTENING.codeAttempts; attempt++) {
      const code = Array.from({ length: LISTENING.codeLength },
        () => LISTENING.codeAlphabet[Math.floor(Math.random() * LISTENING.codeAlphabet.length)]).join("");
      const { data, error } = await supabase.from(TABLES.listeningRooms).insert({
        code, host_id: user.id, host_name: displayName,
        expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString(),
      }).select().single();
      if (!error) { await enterRoom(data); return; }
      if (error.code !== "23505") { renderLobby("Could not create a room right now. Try again."); return; }
    }
    renderLobby("Could not create a room right now. Try again.");
  }

  async function joinRoom(code) {
    const { data, error } = await supabase.from(TABLES.listeningRooms)
      .select("*").eq("code", code).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error || !data) { renderLobby("That room code was not found, or the room has ended."); return; }
    await enterRoom(data);
  }

  async function heartbeatMember() {
    if (!room) return;
    await supabase.from(TABLES.listeningMembers).upsert({
      room_code: room.code, user_id: user.id, display_name: displayName,
      is_host: isHost(), last_seen_at: new Date().toISOString(),
    }, { onConflict: "room_code,user_id" });
  }

  async function enterRoom(data) {
    room = data;
    void heartbeatMember();
    clearInterval(memberTimer);
    memberTimer = setInterval(() => { if (!document.hidden) void heartbeatMember(); },
      LISTENING.memberHeartbeatMs);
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
      <h3 class="listen-section-title">Play something</h3>
      <div class="listen-tabs" role="tablist" aria-label="Search provider">
        ${LISTENING.searchProviders.map((item) => `<button type="button" role="tab" class="listen-tab" data-search-tab="${item.id}" aria-selected="${item.id === searchProvider}">${esc(item.label)}</button>`).join("")}
      </div>
      <form class="listen-form" data-search>
        <input name="query" type="search" autocomplete="off" placeholder="${esc(searchMeta().placeholder)}" aria-label="Search songs">
        <button class="listen-btn listen-btn-primary" type="submit">Search</button>
      </form>
      <p class="listen-status" data-search-status role="status">${esc(searchMeta().note)}</p>
      <ul class="listen-results" data-results></ul>
      <details class="listen-paste" data-paste>
        <summary>Paste a link instead</summary>
        <form class="listen-form" data-add>
          <input name="link" type="url" inputmode="url" placeholder="Paste a YouTube or Spotify link" aria-label="Track link" required>
          <button class="listen-btn listen-btn-primary" type="submit" data-action="play">Play now</button>
          <button class="listen-btn" type="submit" data-action="queue">Add to queue</button>
        </form>
      </details>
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
    root.querySelectorAll("[data-search-tab]").forEach((tab) => tab.addEventListener("click", () => {
      searchProvider = tab.dataset.searchTab;
      searchResults = [];
      root.querySelectorAll("[data-search-tab]").forEach((item) =>
        item.setAttribute("aria-selected", String(item.dataset.searchTab === searchProvider)));
      const input = root.querySelector("[data-search] input");
      input.placeholder = searchMeta().placeholder;
      setSearchStatus(searchMeta().note);
      renderResults();
      if (input.value.trim().length >= LISTENING.searchMinLength) void runSearch(input.value);
    }));
    root.querySelector("[data-search]").addEventListener("submit", (e) => {
      e.preventDefault();
      void runSearch(new FormData(e.target).get("query").toString());
    });
    root.querySelector("[data-search] input").addEventListener("input", (e) => {
      clearTimeout(searchTimer);
      const query = e.target.value;
      if (query.trim().length < LISTENING.searchMinLength) {
        searchResults = []; renderResults(); setSearchStatus(searchMeta().note); return;
      }
      searchTimer = setTimeout(() => void runSearch(query), LISTENING.searchDebounceMs);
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
      now.innerHTML = `<div class="listen-player"><div class="listen-player-empty">Nothing playing yet. Search for a song below.</div></div>`;
      controls.innerHTML = "";
      return;
    }
    if (room.provider === "youtube") {
      if (!now.querySelector("#listenPlayer")) now.innerHTML = `<div class="listen-player"><div id="listenPlayer"></div></div>`;
      if (playerReady && player?.getVideoData?.().video_id !== room.video_id) loadVideo();
    } else {
      now.innerHTML = `<div class="listen-note"><strong>${esc(providerLabel[room.provider])} track</strong>
        <p>${esc(room.track_url)}</p>
        <p>Open it in your own app, then press play when the timer starts. Audio can't be streamed from ${esc(providerLabel[room.provider])} to other people.</p>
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

  async function setState(patch, anyone = false) {
    if (!isHost() && !anyone) return;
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

  function setSearchStatus(text) {
    const el = root.querySelector("[data-search-status]");
    if (el) el.textContent = text;
  }

  async function runSearch(rawQuery) {
    const query = rawQuery.trim();
    if (query.length < LISTENING.searchMinLength) return;
    const seq = ++searchSeq;
    searchAbort?.abort();
    searchAbort = new AbortController();
    setSearchStatus(`Searching ${searchMeta().label}…`);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(`${searchMeta().endpoint}?q=${encodeURIComponent(query)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
        signal: searchAbort.signal,
      });
      const data = await response.json().catch(() => null);
      if (seq !== searchSeq) return;
      if (!response.ok) {
        searchResults = []; renderResults();
        setSearchStatus(data?.error ?? "Search failed. Paste a link below instead.");
        if (data?.code === "not_configured") root.querySelector("[data-paste]")?.setAttribute("open", "");
        return;
      }
      searchResults = data.results ?? [];
      renderResults();
      setSearchStatus(searchResults.length ? searchMeta().note : "No songs found. Try another search.");
    } catch (error) {
      if (seq !== searchSeq || error.name === "AbortError") return;
      searchResults = []; renderResults();
      setSearchStatus("Search failed. Check your connection, or paste a link below.");
    }
  }

  function renderResults() {
    const el = root.querySelector("[data-results]");
    if (!el) return;
    el.innerHTML = searchResults.map((result, index) => {
      const playNow = result.provider === "youtube";
      return `<li class="listen-result">
        <button type="button" class="listen-result-main" data-result="${index}">
          ${result.thumbnail ? `<img class="listen-thumb" src="${esc(result.thumbnail)}" alt="" loading="lazy">` : `<span class="listen-thumb listen-thumb-empty" aria-hidden="true"></span>`}
          <span class="listen-result-text"><strong>${esc(result.title)}</strong>
          <small>${esc(result.subtitle)}${result.durationSeconds ? ` · ${fmt(result.durationSeconds)}` : ""}</small></span>
          <span class="listen-result-action">${playNow ? "Play now" : "Add to queue"}</span>
        </button>
        <button type="button" class="listen-btn" data-result-queue="${index}">Queue</button>
      </li>`;
    }).join("");
    el.querySelectorAll("[data-result]").forEach((btn) => btn.addEventListener("click", () => {
      const result = searchResults[Number(btn.dataset.result)];
      if (!result) return;
      void addParsedTrack(
        { provider: result.provider, videoId: result.provider === "youtube" ? result.id : null, url: result.url },
        result.provider === "youtube" ? "play" : "queue");
    }));
    el.querySelectorAll("[data-result-queue]").forEach((btn) => btn.addEventListener("click", () => {
      const result = searchResults[Number(btn.dataset.resultQueue)];
      if (result) void addParsedTrack({ provider: result.provider, videoId: result.id, url: result.url }, "queue");
    }));
  }

  async function addTrack(raw, action) {
    const parsed = parseLink(raw);
    if (!parsed) { setStatus("That link is not YouTube or Spotify."); return; }
    await addParsedTrack(parsed, action);
  }

  async function addParsedTrack(parsed, action) {
    if (action === "play") {
      await setState({ provider: parsed.provider, video_id: parsed.videoId,
        track_url: parsed.url, is_playing: true, position_seconds: 0 }, true);
      setStatus("Playing for everyone.");
      return;
    }
    const { error } = await supabase.from(TABLES.listeningQueue).insert({
      room_code: room.code, added_by: user.id, added_by_name: displayName,
      provider: parsed.provider, video_id: parsed.videoId, track_url: parsed.url,
      sort_order: (queue.at(-1)?.sort_order ?? Date.now()) + 1000,
    });
    setStatus(error ? "Could not add to the queue." : "Added to the queue.");
    if (!error) void refreshQueue();
  }

  async function refreshQueue() {
    if (!room) return;
    const { data } = await supabase.from(TABLES.listeningQueue)
      .select("*").eq("room_code", room.code).order("sort_order").order("created_at");
    queue = data ?? []; renderQueue();
  }

  function renderQueue() {
    const el = root.querySelector("[data-queue]");
    if (!el) return;
    el.innerHTML = queue.map((item, index) => `<li>
      <span><strong>${esc(providerLabel[item.provider] ?? item.provider)}</strong>
      <small>${esc(item.track_url)} · added by ${esc(item.added_by_name)}</small></span>
      <span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="-1" ${index === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
        <button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="1" ${index === queue.length - 1 ? "disabled" : ""} aria-label="Move down">↓</button>
        <button type="button" class="listen-btn" data-play-queued="${item.id}">Play</button>
        <button type="button" class="listen-btn" data-remove-queued="${item.id}">Remove</button>
      </span></li>`).join("") || `<li><span>Queue is empty. Anyone can add a song.</span></li>`;
    el.querySelectorAll("[data-play-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const item = queue.find((q) => q.id === btn.dataset.playQueued);
      if (!item) return;
      const { error } = await supabase.from(TABLES.listeningQueue).delete().eq("id", item.id);
      if (error) { setStatus("Could not play that song. Try again."); return; }
      await setState({ provider: item.provider, video_id: item.video_id,
        track_url: item.track_url, is_playing: true, position_seconds: 0 }, true);
      void refreshQueue();
    }));
    el.querySelectorAll("[data-remove-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const { error } = await supabase.from(TABLES.listeningQueue).delete().eq("id", btn.dataset.removeQueued);
      setStatus(error ? "Could not remove that song." : "Removed from the queue.");
      void refreshQueue();
    }));
    el.querySelectorAll("[data-move-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const index = queue.findIndex((q) => q.id === btn.dataset.moveQueued);
      const other = queue[index + Number(btn.dataset.dir)];
      if (index < 0 || !other) return;
      const item = queue[index];
      const a = item.sort_order ?? index * 1000;
      const b = other.sort_order ?? (index + Number(btn.dataset.dir)) * 1000;
      const [first, second] = await Promise.all([
        supabase.from(TABLES.listeningQueue).update({ sort_order: b }).eq("id", item.id),
        supabase.from(TABLES.listeningQueue).update({ sort_order: a === b ? b + Number(btn.dataset.dir) : a }).eq("id", other.id),
      ]);
      if (first.error || second.error) setStatus("Could not reorder the queue.");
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
    clearInterval(driftTimer); clearInterval(clockTimer); clearInterval(memberTimer);
    if (room && !isHost())
      await supabase.from(TABLES.listeningMembers).delete()
        .eq("room_code", room.code).eq("user_id", user.id);
    if (isHost() && !message) await supabase.from(TABLES.listeningRooms).delete().eq("code", room.code);
    await channel?.unsubscribe();
    channel = null; room = null; queue = []; messages = []; searchResults = [];
    clearTimeout(searchTimer); searchAbort?.abort();
    history.replaceState(null, "", "listen.html");
    renderLobby(message ?? "");
  }

  renderLobby();
}
