// Jam: synced playback; everyone in the room can add, reorder,
// remove, play, pause, seek and skip. Host keeps end-room. YouTube plays in
// an official embed (ads, if any, are YouTube's — none added by us).
// Spotify audio is DRM-protected and cannot be streamed to other
// people, so those links open in each listener's own app
// with a shared synced timer instead.
import { TABLES, LISTENING, EXTERNAL_URLS, STORAGE_KEYS } from "./config.js?v=20261221-reels-turns";
import { ensureUsername } from "./username-gate.js";

const root = document.getElementById("listenRoot");
if (root) void init();

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const fmtTotal = (s) => s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : fmt(s);

function parseLink(raw) {
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtube.com" || host === "music.youtube.com") {
    const pathId = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{6,32})/)?.[1];
    const id = url.searchParams.get("v") || pathId;
    if (id && /^[A-Za-z0-9_-]{6,32}$/.test(id))
      return { provider: "youtube", videoId: id, url: raw.trim() };
  }
  if (host === "youtu.be" && url.pathname.length > 1) {
    const id = url.pathname.slice(1).split("/")[0];
    if (/^[A-Za-z0-9_-]{6,32}$/.test(id))
      return { provider: "youtube", videoId: id, url: raw.trim() };
  }
  if (host === "open.spotify.com") return { provider: "spotify", videoId: null, url: raw.trim() };
  if (host === "instagram.com" && url.protocol === "https:") {
    const reelId = url.pathname.match(/^\/reels?\/([A-Za-z0-9_-]{1,32})\/?$/)?.[1];
    if (reelId) return {
      provider: "instagram", videoId: null,
      url: `https://www.instagram.com/reel/${reelId}/`,
    };
  }
  return null;
}
const providerLabel = { youtube: "YouTube", spotify: "Spotify", instagram: "Instagram" };
const trackTitle = (t) => t?.track_title || t?.title
  || (t?.provider === "instagram" ? "Instagram Reel" : `${providerLabel[t?.provider] ?? "YouTube"} song`);
const trackSubtitle = (t) => t?.track_subtitle || t?.subtitle || providerLabel[t?.provider] || "";
const trackThumb = (t) => t?.track_thumbnail || t?.thumbnail ||
  (t?.provider === "youtube" && (t.video_id || t.videoId)
    ? `${EXTERNAL_URLS.youtubeThumbnail}${t.video_id || t.videoId}/hqdefault.jpg` : "");
const trackMetaHtml = (t, extra = "") => `
  ${trackThumb(t) ? `<img class="listen-thumb" src="${esc(trackThumb(t))}" alt="" loading="lazy">` : `<span class="listen-thumb listen-thumb-empty" aria-hidden="true"></span>`}
  <span class="listen-queue-text"><strong>${esc(trackTitle(t))}</strong>
  <small>${esc(trackSubtitle(t))}${extra}</small></span>`;

const trackKey = (t) => t ? `${t.provider ?? ""}|${t.video_id || t.videoId || ""}|${t.track_url || t.url || ""}` : "";

async function init() {
  let supabase;
  try { ({ supabase } = await import("./supabase.js?v=20261220-jam-lobbysync")); }
  catch { root.innerHTML = `<section class="listen-card"><p class="listen-status">Jam could not load. Check your connection.</p></section>`; return; }
  const authResult = await Promise.race([supabase.auth.getUser(),
    new Promise((resolve) => setTimeout(() => resolve({ data: { user: null } }), LISTENING.joinTimeoutMs))]);
  const user = authResult?.data?.user ?? null;
  if (!user) {
    root.innerHTML = `<section class="listen-card"><h2>Sign in first</h2><p>Rooms are for signed-in students so everyone in the room can queue safely.</p><p><a class="listen-btn listen-btn-primary" href="signin.html">Sign in</a></p></section>`;
    return;
  }
  await ensureUsername({ supabase, user });
  let displayName = user.user_metadata?.full_name || user.email?.split("@")[0] || "Listener";
  const { data: profile } = await Promise.race([
    supabase.from(TABLES.userProfiles).select("display_name, username").eq("id", user.id).maybeSingle(),
    new Promise((resolve) => setTimeout(() => resolve({ data: null }), LISTENING.joinTimeoutMs))]);
  if (profile?.display_name) displayName = profile.display_name;
  else if (profile?.username) displayName = `@${profile.username}`;

  let room = null, queue = [], messages = [], playedHistory = [], skipVotes = [], members = [], channel = null, player = null, playerReady = false;
  let callChannel = null, localMedia = null, callJoined = false, micEnabled = true, cameraEnabled = true;
  let reelsTurn = null, reelsShareStream = null, reelsTurnTimer = null;
  const callPeers = new Map();
  let joiningCode = null, creatingRoom = false, enterSeq = 0;
  let myRoom = null, myRoomMembers = 0, lobbyTimer = null, lobbyRefreshing = false; // host's one active room, if any
  // Session storage survives internal navigation and refresh in this
  // tab, but is cleared when the website/tab is closed. Only manual
  // Leave/End (or the room ending) clears it sooner.
  const savedRoomCode = () => { try { return sessionStorage.getItem(STORAGE_KEYS.jamRoom); } catch { return null; } };
  const saveRoomCode = (code) => { try { sessionStorage.setItem(STORAGE_KEYS.jamRoom, code); } catch { /* storage unavailable */ } };
  const clearSavedRoomCode = () => { try { sessionStorage.removeItem(STORAGE_KEYS.jamRoom); } catch { /* storage unavailable */ } };
  let endedTrackKey = null, endedHandling = false;
  let applyingRemote = false, driftTimer = null, clockTimer = null, memberTimer = null;
  let syncNeeded = true, manualSyncKey = null;
  let searchProvider = LISTENING.searchProviders[0].id, searchResults = [], searchTimer = null;
  let searchSeq = 0, searchAbort = null;
  const searchMeta = () => LISTENING.searchProviders.find((item) => item.id === searchProvider);
  // No Jam await may hang the UI: every network call races a timeout.
  const withTimeout = (promise, ms = LISTENING.joinTimeoutMs) => Promise.race([
    Promise.resolve(promise),
    new Promise((resolve) => setTimeout(
      () => resolve({ data: null, error: new Error("timeout") }), ms)),
  ]);

  const isHost = () => room && room.host_id === user.id;
  const activeSearchMeta = () => searchMeta();
  const expectedPosition = () => {
    if (!room) return 0;
    const pos = room.position_seconds +
      (room.is_playing ? (Date.now() - new Date(room.state_updated_at).getTime()) / 1000 : 0);
    return room.track_duration_seconds ? Math.min(pos, room.track_duration_seconds) : pos;
  };

  async function refreshMyRoom() {
    const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
      .select("*").eq("host_id", user.id)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }).limit(1).maybeSingle());
    if (error) return myRoom; // transient failure must not hide a live room
    myRoom = data ?? null;
    myRoomMembers = 0;
    if (myRoom) {
      const { count } = await withTimeout(supabase.from(TABLES.listeningMembers)
        .select("user_id", { count: "exact", head: true })
        .eq("room_code", myRoom.code)
        .gt("last_seen_at", new Date(Date.now() - LISTENING.memberStaleMs).toISOString()));
      myRoomMembers = Math.max(1, count ?? 0); // host always counts
    }
    return myRoom;
  }

  const expiryText = (roomRow) => {
    const mins = Math.max(0, Math.round((new Date(roomRow.expires_at) - Date.now()) / 60000));
    const at = new Date(roomRow.expires_at)
      .toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    return `Auto-closes in ${mins} min (${at}) if inactive`;
  };

  function myRoomHtml() {
    if (!myRoom) return "";
    const track = myRoom.track_url
      ? `${trackTitle(myRoom)}${trackSubtitle(myRoom) ? ` · ${trackSubtitle(myRoom)}` : ""} · ${myRoom.is_playing ? "Playing" : "Paused"}`
      : `No song yet`;
    return `
      <section class="listen-card listen-my-room">
        <div class="listen-my-room-head">
          <h2>Your active room</h2>
          <span class="listen-code">${esc(myRoom.code)}</span>
        </div>
        <div class="listen-my-room-meta">
          <p>${esc(track)}</p>
          <p>${myRoomMembers} in room · ${esc(expiryText(myRoom))}</p>
          <p>You can create a new room after this one ends or expires.</p>
        </div>
        <div class="listen-my-room-actions">
          <button class="listen-btn listen-btn-primary" type="button" data-enter-my-room>Enter room</button>
          <button class="listen-btn" type="button" data-end-my-room>End room</button>
        </div>
      </section>`;
  }

  const myRoomSignature = () => myRoom
    ? [myRoom.code, myRoomMembers, myRoom.track_url, myRoom.is_playing,
       Math.round((new Date(myRoom.expires_at) - Date.now()) / 60000)].join("|")
    : "";
  // A room created on another device (same account) must appear here
  // without a manual reload: poll while in the lobby, and refresh on
  // focus / tab return / BFCache restore. Re-render only on change,
  // preserving the typed join code, status and Create open state.
  async function refreshLobby() {
    if (room || creatingRoom || joiningCode || lobbyRefreshing || document.hidden) return;
    lobbyRefreshing = true;
    try {
      const before = myRoomSignature();
      const typed = root.querySelector("[data-join-code]")?.value ?? "";
      const status = root.querySelector(".listen-status")?.textContent ?? "";
      const createOpen = root.querySelector(".listen-create")?.open ?? false;
      await refreshMyRoom();
      if (room || myRoomSignature() === before) return;
      renderLobby(status, { code: typed });
      const details = root.querySelector(".listen-create");
      if (details && createOpen) details.open = true;
    } finally { lobbyRefreshing = false; }
  }

  function renderLobby(status = "", { autoJoin = false, code = "" } = {}) {
    clearInterval(lobbyTimer);
    lobbyTimer = setInterval(() => void refreshLobby(), LISTENING.lobbyRefreshMs);
    // Expired rooms are hidden by RLS; do not delete from the client
    // (a skewed device clock could match live host rooms).
    root.innerHTML = `
    <div class="listen-lobby">
      ${myRoomHtml()}
      ${myRoom ? "" : `<details class="listen-card listen-create">
        <summary><span>Create a room</span><span class="listen-chevron" aria-hidden="true"></span></summary>
        <p>You become the host. Everyone in the room can add, reorder, remove, play, pause, seek and skip. A random 6 digit room code is generated for you to share. Rooms auto-close after 60 minutes of inactivity.</p>
        <form class="listen-form" data-create>
          <button class="listen-btn listen-btn-primary" type="submit" data-create-btn>Create room</button>
        </form>
      </details>`}
      <section class="listen-card"><h2>Join a room</h2>
        <p>Enter the 6 digit code your friend shared.</p>
        <form class="listen-form" data-join>
          <input name="code" data-join-code maxlength="6" inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" placeholder="Room code (6 digits)" aria-label="Room code" value="${esc(code)}" required>
          <button class="listen-btn listen-btn-primary" type="submit" data-join-btn>Join</button>
        </form>
      </section>
    </div>
    <p class="listen-status" role="status">${esc(status)}</p>
    `;
    root.querySelector("[data-create]")?.addEventListener("submit", (e) => { e.preventDefault(); void createRoom(); });
    root.querySelector("[data-enter-my-room]")?.addEventListener("click", () => { if (myRoom) void enterRoom(myRoom); });
    root.querySelector("[data-end-my-room]")?.addEventListener("click", () => void endMyRoom());
    const joinInput = root.querySelector("[data-join-code]");
    joinInput.addEventListener("input", () => {
      joinInput.value = joinInput.value.replace(/\D/g, "").slice(0, LISTENING.codeLength);
    });
    root.querySelector("[data-join]").addEventListener("submit", (e) => {
      e.preventDefault();
      void joinRoom(joinInput.value);
    });
    // Auto-rejoin only on first load. Re-rendering the lobby after a
    // failed manual join / leave must never retry the saved or URL
    // code: that looped forever on mobile, wiping the typed code.
    if (autoJoin) {
      const codeParam = new URLSearchParams(location.search).get("room") || savedRoomCode();
      if (codeParam) void joinRoom(codeParam);
    }
  }

  async function createRoom() {
    if (creatingRoom || room) return;
    if (myRoom) { void enterRoom(myRoom); return; }
    creatingRoom = true;
    const seq = ++enterSeq; // supersede any pending auto-rejoin
    const btn = root.querySelector("[data-create-btn]");
    if (btn) { btn.disabled = true; btn.textContent = "Creating…"; }
    try {
      // Server enforces one active room per host and returns the
      // existing room instead of creating a second one. The insert
      // can land in the DB long before the RPC response reaches the
      // browser (slow auth lock / network), which left the button
      // stuck on "Creating…" even though the room existed. So race
      // the RPC against polling for the created room and enter as
      // soon as either path sees it.
      const rpc = withTimeout(
        supabase.rpc(LISTENING.createRoomRpc, { p_host_name: displayName }),
        LISTENING.createTimeoutMs);
      const deadline = Date.now() + LISTENING.createTimeoutMs;
      let rpcResult = null, pollInFlight = null;
      rpc.then((result) => { rpcResult = result; });
      while (!room && seq === enterSeq) {
        const winner = await Promise.race([
          rpc.then((result) => ({ result })),
          new Promise((resolve) => setTimeout(
            () => resolve({ poll: true }), LISTENING.createPollMs)),
        ]);
        if (winner.result) { rpcResult = winner.result; break; }
        if (Date.now() >= deadline) break;
        // Poll in the background of the race: refreshMyRoom has its
        // own timeout, so cap this wait at one poll interval too.
        pollInFlight ??= refreshMyRoom().finally(() => { pollInFlight = null; });
        await Promise.race([
          pollInFlight,
          new Promise((resolve) => setTimeout(resolve, LISTENING.createPollMs)),
        ]);
        if (myRoom && seq === enterSeq && !room) { await enterRoom(myRoom); return; }
        if (rpcResult) break;
      }
      if (room || seq !== enterSeq) return;
      const { data, error } = rpcResult ?? await rpc;
      if (data && !error) {
        myRoom = data;
        await enterRoom(data);
        return;
      }
      // RPC timed out / errored: the room may still exist. Check
      // once, but never leave "Creating…" on screen while checking.
      renderLobby("Checking whether your room was created…");
      await Promise.race([
        refreshMyRoom(),
        new Promise((resolve) => setTimeout(resolve, LISTENING.createPollMs * 3)),
      ]);
      if (room || seq !== enterSeq) return;
      if (myRoom) { await enterRoom(myRoom); return; }
      renderLobby(error?.message === "timeout"
        ? "Creating timed out. Check your connection and try again."
        : `Could not create a room (${error?.message ?? "no room returned"}). Try again.`);
    } catch (error) {
      if (!room && seq === enterSeq)
        renderLobby(`Could not create a room (${error.message}). Try again.`);
    } finally {
      creatingRoom = false;
      const stuck = root.querySelector("[data-create-btn]");
      if (!room && stuck?.disabled) {
        stuck.disabled = false;
        stuck.textContent = "Create room";
      }
    }
  }

  async function endMyRoom() {
    if (!myRoom || !confirm("End your room for everyone?")) return;
    await supabase.from(TABLES.listeningRooms).delete().eq("code", myRoom.code);
    if (savedRoomCode() === myRoom.code) clearSavedRoomCode();
    myRoom = null; myRoomMembers = 0;
    renderLobby("Room ended. You can create a new one now.");
  }

  async function joinRoom(rawCode) {
    const code = String(rawCode ?? "").replace(/\D/g, "").slice(0, LISTENING.codeLength);
    if (joiningCode || room?.code === code) return;
    if (code.length !== LISTENING.codeLength) {
      renderLobby("Enter the 6 digit room code.", { code });
      return;
    }
    joiningCode = code;
    const seq = ++enterSeq;
    const btn = root.querySelector("[data-join-btn]");
    const input = root.querySelector("[data-join-code]");
    if (btn) { btn.disabled = true; btn.textContent = "Joining…"; }
    if (input) input.disabled = true;
    if (myRoom?.code === code) { joiningCode = null; await enterRoom(myRoom); return; }
    try {
      const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
        .select("*").eq("code", code).gt("expires_at", new Date().toISOString()).maybeSingle());
      if (seq !== enterSeq || room) return; // superseded by create/manual join
      if (error || !data) {
        if (savedRoomCode() === code) clearSavedRoomCode();
        if (new URLSearchParams(location.search).get("room") === code) {
          try { history.replaceState(null, "", "listen"); } catch { /* URL cleanup only */ }
        }
        renderLobby(error?.message === "timeout"
          ? "Joining timed out. Check your connection and try again."
          : error
            ? `Could not join right now (${error.message}). Try again.`
            : "That room code was not found, or the room has ended.", { code });
        return;
      }
      await enterRoom(data);
    } catch (error) {
      if (!room) renderLobby(`Could not join right now (${error.message}). Try again.`, { code });
    } finally { joiningCode = null; }
  }

  async function heartbeatMember() {
    if (!room) return false;
    const row = {
      room_code: room.code, user_id: user.id, display_name: displayName,
      is_host: isHost(), last_seen_at: new Date().toISOString(),
    };
    let { error } = await withTimeout(supabase.from(TABLES.listeningMembers)
      .upsert(row, { onConflict: "room_code,user_id" }));
    if (error) ({ error } = await withTimeout(supabase.from(TABLES.listeningMembers)
      .upsert(row, { onConflict: "room_code,user_id" })));
    if (error) {
      console.warn("Jam heartbeat failed", error.message);
      return false;
    }
    return true;
  }

  async function enterRoom(data) {
    syncNeeded = true; manualSyncKey = null;
    clearInterval(lobbyTimer); lobbyTimer = null;
    room = data;
    enterSeq++;
    // Render first, before anything that can throw or hang: a
    // shadowed `history` local once made replaceState throw here,
    // so Enter silently did nothing. Any failure below must still
    // leave a visible room (or a visible error), never the lobby.
    try { renderRoom(); }
    catch (error) {
      console.error("Jam render failed", error);
      root.innerHTML = `<section class="listen-card"><p class="section-kicker">ROOM CODE</p>
        <div class="listen-code">${esc(room.code)}</div>
        <p class="listen-status">You are in the room, but controls failed to load (${esc(error.message)}). Refresh to retry.</p>
        <button type="button" class="listen-btn" data-leave>Leave</button></section>`;
      root.querySelector("[data-leave]")?.addEventListener("click", () => void leave());
    }
    saveRoomCode(room.code);
    clearInterval(memberTimer);
    // Heartbeat even when hidden: the host may be looking at Admin
    // in another tab and must still count as in the room.
    memberTimer = setInterval(() => { void heartbeatMember(); void refreshMembers(); },
      LISTENING.memberHeartbeatMs);
    try { history.replaceState(null, "", `listen?room=${room.code}`); }
    catch (error) { console.warn("Jam URL update failed", error); }
    void heartbeatMember();
    void Promise.allSettled([refreshQueue(), refreshMessages(), refreshHistory(), refreshSkipVotes(), refreshMembers()]
      .map((task) => withTimeout(task)));
    void subscribe().catch((e) => console.warn("Jam subscribe failed", e));
    try { loadYouTubeApi(); } catch (e) { console.warn("Jam player failed", e); }
    // Joining a room that is already playing: fetch the freshest
    // room state and force-seek to the room position immediately.
    if (room.track_url) void resyncRoom();
  }

  async function subscribe() {
    const old = channel; channel = null;
    if (old) await withTimeout(old.unsubscribe());
    if (!room) return;
    channel = supabase.channel(`listening-${room.code}-${enterSeq}`, { config: { presence: { key: user.id } } });
    channel
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningRooms, filter: `code=eq.${room.code}` },
        (payload) => {
          if (payload.eventType === "DELETE") {
            if (payload.old?.code && payload.old.code === room?.code) void leave("The host ended the room.");
            return;
          }
          const hostChanged = room && payload.new.host_id !== room.host_id;
          room = payload.new;
          if (hostChanged) { renderRoom(); void heartbeatMember(); }
          else { renderRoomState(); }
          syncPlayer();
        })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningQueue, filter: `room_code=eq.${room.code}` },
        () => void refreshQueue())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.listeningMessages, filter: `room_code=eq.${room.code}` },
        (payload) => { if (!messages.some((m) => m.id === payload.new.id)) messages = [...messages.slice(-LISTENING.maxMessages + 1), payload.new]; renderMessages(); })
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningHistory, filter: `room_code=eq.${room.code}` },
        () => void refreshHistory())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningSkipVotes, filter: `room_code=eq.${room.code}` },
        () => void refreshSkipVotes())
      .on("postgres_changes", { event: "*", schema: "public", table: TABLES.listeningMembers, filter: `room_code=eq.${room.code}` },
        () => void refreshMembers())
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
        <p class="listen-status">Host: ${esc(room.host_name)}${isHost() ? " (you)" : ""} · Share the code or this page link. Auto-closes after 60 minutes of inactivity.</p>
        <div class="listen-members" data-members></div></div>
        <div class="listen-controls listen-controls-flush listen-room-actions">
          <button type="button" class="listen-btn" data-copy>Copy invite link</button>
          <button type="button" class="listen-btn" data-leave>Leave</button>
          ${isHost() ? `<button type="button" class="listen-btn" data-end>End room</button>` : ""}
        </div>
      </div>
      <div class="listen-room-layout">
        <div class="listen-room-main">
          <div data-now></div>
          <button type="button" class="listen-btn listen-sync" data-sync hidden>${esc(LISTENING.syncLabel)}</button>
          <div class="listen-controls listen-playback" data-controls></div>
          <p class="listen-status" data-status role="status"></p>
          <h3 class="listen-section-title">Play something</h3>
          <div class="listen-tabs" role="tablist" aria-label="Search provider">
            ${LISTENING.searchProviders.map((item) => `<button type="button" role="tab" class="listen-tab" data-search-tab="${item.id}" aria-selected="${item.id === searchProvider}">${esc(item.label)}</button>`).join("")}
          </div>
          <form class="listen-form" data-search>
            <input name="query" type="search" autocomplete="off" placeholder="${esc(activeSearchMeta().placeholder)}" aria-label="Search songs">
            <button class="listen-btn listen-btn-primary" type="submit">Search</button>
          </form>
          <p class="listen-status" data-search-status role="status">${esc(activeSearchMeta().note)}</p>
          <ul class="listen-results" data-results></ul>
          <details class="listen-paste" data-paste>
            <summary>Paste a link instead</summary>
            <form class="listen-form" data-add>
              <input name="link" type="url" inputmode="url" placeholder="${esc(LISTENING.pastePlaceholder)}" aria-label="Track link" required>
              <button class="listen-btn listen-btn-primary" type="submit" data-action="play">Play now</button>
              <button class="listen-btn" type="submit" data-action="queue">Add to queue</button>
            </form>
          </details>
          <div class="listen-queue-head"><div class="listen-queue-heading"><h3 class="listen-section-title">Queue</h3><span class="listen-queue-total" data-queue-total></span></div><div class="listen-queue-head-actions"><button type="button" class="listen-btn" data-shuffle>Shuffle</button><button type="button" class="listen-btn" data-clear-queue>Clear</button></div></div>
          <ul class="listen-queue" data-queue></ul>
          <h3 class="listen-section-title" data-history-title>Recently played</h3>
          <ul class="listen-queue" data-history></ul>
        </div>
        <aside class="listen-room-sidebar">
          <section class="listen-room-chat" aria-label="Room chat">
            <h3 class="listen-chat-title">Room chat</h3>
            <ul class="listen-chat-messages" data-messages></ul>
            <p class="listen-status listen-chat-status" data-chat-status role="status"></p>
            <form class="listen-chat-form" data-chat>
              <input name="text" maxlength="${LISTENING.maxChatLength}" placeholder="Say something…" aria-label="Chat message" required>
              <button class="listen-btn listen-btn-primary" type="submit">Send</button>
            </form>
          </section>
          <section class="listen-call-panel" data-call-panel aria-label="Room video call">
            <h3 class="listen-chat-title">Room call</h3>
            <div class="listen-call-tiles" data-call-tiles></div>
            <p class="listen-status listen-call-status" data-call-status role="status">Join the call to share your camera and microphone.</p>
            <section class="listen-reels-turns" data-reels-turns aria-label="Instagram Reels turns">
              <h4>Instagram Reels turns</h4>
              <p>Open Instagram Reels in a browser tab. During your turn, choose that tab in the share picker, not your whole screen. Jam shows only the selected tab and stops sharing after 30 seconds; Instagram may still show its own controls. Jam never accesses your Instagram login.</p>
              <div class="listen-reels-stage" data-reels-stage hidden>
                <video data-reels-screen autoplay playsinline muted></video>
                <span class="listen-reels-screen-name" data-reels-screen-name></span>
              </div>
              <ol class="listen-reels-order" data-reels-order aria-label="Reels turn order" hidden></ol>
              <p class="listen-status" data-reels-status role="status">Join the call to start or take a turn.</p>
              <div class="listen-call-controls">
                <button type="button" class="listen-btn listen-btn-primary" data-reels-start hidden>Start 30-second turns</button>
                <button type="button" class="listen-btn" data-reels-share hidden>Share Reels tab</button>
                <button type="button" class="listen-btn" data-reels-stop hidden>Stop sharing</button>
                <button type="button" class="listen-btn" data-reels-end hidden>End turns</button>
              </div>
            </section>
            <div class="listen-call-controls">
              <button type="button" class="listen-btn listen-btn-primary" data-call-join>Join call</button>
              <button type="button" class="listen-btn" data-call-mic hidden>Mute mic</button>
              <button type="button" class="listen-btn" data-call-camera hidden>Turn camera off</button>
              <button type="button" class="listen-btn" data-call-leave hidden>Leave call</button>
            </div>
            <p class="listen-call-note">Media is sent peer-to-peer, not saved by Jam. Call availability depends on your network.</p>
          </section>
        </aside>
      </div>
    </section>`;
    const isInstagram = searchProvider === "instagram";
    root.querySelector("[data-search]").hidden = isInstagram;
    root.querySelector("[data-paste]").hidden = isInstagram;
    root.querySelector("[data-copy]")?.addEventListener("click", async (e) => {
      try { await navigator.clipboard.writeText(`${EXTERNAL_URLS.siteOrigin}/listen?room=${room.code}`); e.target.textContent = "Copied"; }
      catch { setStatus("Copy the room code instead: " + room.code); }
    });
    root.querySelector("[data-sync]")?.addEventListener("click", (e) => void resyncRoom(e.currentTarget));
    root.querySelector("[data-leave]")?.addEventListener("click", () => void leave());
    root.querySelector("[data-end]")?.addEventListener("click", () => void endRoom());
    root.querySelector("[data-clear-queue]")?.addEventListener("click", () => void clearQueue());
    root.querySelector("[data-shuffle]")?.addEventListener("click", () => void shuffleQueue());
    root.querySelector("[data-call-join]")?.addEventListener("click", () => void joinCall());
    root.querySelector("[data-call-mic]")?.addEventListener("click", () => void toggleCallTrack("audio"));
    root.querySelector("[data-call-camera]")?.addEventListener("click", () => void toggleCallTrack("video"));
    root.querySelector("[data-call-leave]")?.addEventListener("click", () => void leaveCall());
    root.querySelector("[data-reels-start]")?.addEventListener("click", () => void startReelsTurns());
    root.querySelector("[data-reels-share]")?.addEventListener("click", () => void shareReelsTab());
    root.querySelector("[data-reels-stop]")?.addEventListener("click", () => void stopReelsShare());
    root.querySelector("[data-reels-end]")?.addEventListener("click", () => void endReelsTurns());
    root.querySelector("[data-add]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const action = e.submitter?.dataset.action ?? "queue";
      void addTrack(new FormData(e.target).get("link").toString(), action);
      e.target.reset();
    });
    root.querySelectorAll("[data-search-tab]").forEach((tab) => tab.addEventListener("click", () => {
      searchProvider = tab.dataset.searchTab;
      searchSeq++;
      searchAbort?.abort();
      searchResults = [];
      root.querySelectorAll("[data-search-tab]").forEach((item) =>
        item.setAttribute("aria-selected", String(item.dataset.searchTab === searchProvider)));
      const input = root.querySelector("[data-search] input");
      const isInstagram = searchProvider === "instagram";
      root.querySelector("[data-search]").hidden = isInstagram;
      const paste = root.querySelector("[data-paste]");
      paste.hidden = isInstagram;
      if (isInstagram) paste.open = false;
      const queueHeading = root.querySelector(".listen-queue-heading .listen-section-title");
      if (queueHeading) queueHeading.textContent = room.provider === "instagram" ? "Reel queue" : "Queue";
      input.placeholder = activeSearchMeta().placeholder;
      setSearchStatus(activeSearchMeta().note);
      renderResults();
      if (isInstagram) root.querySelector("[data-call-panel]")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      if (!isInstagram && input.value.trim().length >= LISTENING.searchMinLength) void runSearch(input.value);
    }));
    root.querySelector("[data-search]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      void runSearch(new FormData(e.target).get("query").toString());
    });
    root.querySelector("[data-search] input")?.addEventListener("input", (e) => {
      clearTimeout(searchTimer);
      const query = e.target.value;
      if (query.trim().length < LISTENING.searchMinLength) {
        searchResults = []; renderResults(); setSearchStatus(activeSearchMeta().note); return;
      }
      searchTimer = setTimeout(() => void runSearch(query), LISTENING.searchDebounceMs);
    });
    root.querySelector("[data-chat]")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      if (await sendMessage(new FormData(form).get("text").toString())) form.reset();
    });
    renderCallParticipants();
    renderReelsTurns();
    renderRoomState(); renderQueue(); renderMessages(); renderMembers(); renderHistory();
  }

  function setStatus(text) {
    const el = root.querySelector("[data-status]");
    if (el) el.textContent = text;
  }

  function destroyYouTubePlayer() {
    if (!player) return;
    const oldPlayer = player;
    player = null;
    playerReady = false;
    try { oldPlayer.destroy(); }
    catch (error) { console.warn("Jam player cleanup failed", error); }
  }

  function renderRoomState() {
    const now = root.querySelector("[data-now]");
    const controls = root.querySelector("[data-controls]");
    if (!now || !controls || !room) return;
    const existingStage = now.querySelector("[data-player-stage]");
    const currentStageProvider = existingStage?.querySelector("#listenPlayer")
      ? "youtube"
      : existingStage?.querySelector(".listen-instagram-player") ? "instagram" : null;
    const invalidInstagramEmbed = room.provider === "instagram"
      && parseLink(room.track_url)?.provider !== "instagram";
    const stageWillChange = !room.track_url
      || (currentStageProvider && currentStageProvider !== room.provider)
      || (invalidInstagramEmbed && currentStageProvider === "instagram");
    const sidebar = root.querySelector(".listen-room-sidebar");
    if (existingStage && stageWillChange && sidebar && existingStage.contains(sidebar))
      restoreFullscreenChat();
    if (room.provider !== "youtube") destroyYouTubePlayer();
    if (!room.track_url) {
      destroyYouTubePlayer();
      now.innerHTML = `<div class="listen-player"><div class="listen-player-empty">${esc(LISTENING.emptyText)}</div></div>`;
      controls.innerHTML = "";
      updateSyncVisibility();
      return;
    }
    const nowMeta = `<div class="listen-now">${trackMetaHtml(room)}</div>`;
    const playerActions = `<div class="listen-player-actions"><button type="button" class="listen-player-action" data-player-chat aria-pressed="true" aria-label="Toggle room chat">Chat</button><button type="button" class="listen-player-action" data-player-call hidden>See room</button><button type="button" class="listen-player-action" data-fullscreen aria-label="Enter full screen">Full screen</button></div>`;
    const bindPlayerActions = () => {
      const fullscreenButton = now.querySelector("[data-fullscreen]");
      if (fullscreenButton) fullscreenButton.onclick = () => void enterPlayerFullscreen();
      const chatButton = now.querySelector("[data-player-chat]");
      if (chatButton) chatButton.onclick = (event) => toggleFullscreenChat(event.currentTarget);
      const callButton = now.querySelector("[data-player-call]");
      if (callButton) {
        callButton.onclick = () => root.querySelector("[data-call-panel]")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        callButton.textContent = "See room";
        callButton.hidden = !callJoined;
        callButton.setAttribute("aria-pressed", String(callJoined));
      }
    };
    if (room.provider === "youtube") {
      if (!now.querySelector("#listenPlayer")) now.innerHTML = `${nowMeta}<div class="listen-player-stage" data-player-stage><div class="listen-player" data-player-shell><div id="listenPlayer"></div>${playerActions}</div></div>`;
      else {
        const meta = now.querySelector(".listen-now");
        if (meta) meta.innerHTML = trackMetaHtml(room);
      }
      bindPlayerActions();
      if (window.YT?.Player) createPlayer();
      else loadYouTubeApi();
      if (playerReady && player?.getVideoData?.().video_id !== room.video_id) loadVideo();
    } else if (room.provider === "instagram") {
      const reel = parseLink(room.track_url);
      if (!reel || reel.provider !== "instagram") {
        now.innerHTML = `<div class="listen-note"><p>This Instagram Reel link can’t be embedded. Add a public Reel link instead.</p></div>`;
      } else {
        const existingStage = now.querySelector("[data-player-stage]");
        const existingPlayer = existingStage?.querySelector(".listen-instagram-player");
        if (!existingPlayer) {
          now.innerHTML = `${nowMeta}<div class="listen-player-stage" data-player-stage><div class="listen-player listen-instagram-player" data-player-shell data-track-url="${esc(reel.url)}"><iframe class="listen-instagram-embed" src="${esc(reel.url)}embed/" title="Instagram Reel" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>${playerActions}</div></div><a class="listen-instagram-open" href="${esc(reel.url)}" target="_blank" rel="noopener">Open in Instagram ↗</a>`;
        } else {
          const meta = now.querySelector(".listen-now");
          if (meta) meta.innerHTML = trackMetaHtml(room);
          if (existingPlayer.dataset.trackUrl !== reel.url) {
            existingPlayer.dataset.trackUrl = reel.url;
            const embed = existingPlayer.querySelector(".listen-instagram-embed");
            if (embed) embed.src = `${reel.url}embed/`;
            const openLink = now.querySelector(".listen-instagram-open");
            if (openLink) openLink.href = reel.url;
          }
        }
        bindPlayerActions();
      }
    } else {
      now.innerHTML = `<div class="listen-note"><div class="listen-now">${trackMetaHtml(room)}</div>
        <p>Open it in your own app, then press play when the timer starts. Audio cannot be streamed from ${esc(providerLabel[room.provider])} to other people.</p>
        <a class="listen-btn listen-btn-primary" href="${esc(room.track_url)}" target="_blank" rel="noopener">Open in ${esc(providerLabel[room.provider])}</a></div>`;
    }
    const isInstagram = room.provider === "instagram";
    const nextIsInstagram = queue[0]?.provider === "instagram" || (!queue.length && isInstagram);
    const queueHeading = root.querySelector(".listen-queue-heading .listen-section-title");
    if (queueHeading) queueHeading.textContent = isInstagram ? "Reel queue" : "Queue";
    const historyHeading = root.querySelector("[data-history-title]");
    if (historyHeading) historyHeading.textContent = isInstagram ? "Recently shared" : "Recently played";
    controls.innerHTML = `
      ${isInstagram ? "" : `<button type="button" class="listen-btn listen-btn-primary" data-toggle>${room.is_playing ? "Pause" : "Play"}</button>`}
      <button type="button" class="listen-btn" data-next ${queue.length ? "" : "disabled"}>${nextIsInstagram ? "Next Reel" : "Next"}</button>
      <button type="button" class="listen-btn" data-vote-skip aria-pressed="${skipVotes.some((v) => v.user_id === user.id)}">${isInstagram ? "Vote to skip Reel" : "Vote skip"} ${skipVotes.length}/${votesNeeded()}</button>
      ${isInstagram
        ? `<span class="listen-status listen-status-flush">Use the Instagram tab and take turns in the room call.</span>`
        : `<span class="listen-time" data-clock>${fmt(expectedPosition())}</span>
          ${room.provider === "youtube" ? `<input type="range" min="0" max="100" value="0" data-seek aria-label="Seek">` : ""}
          <span class="listen-time" data-duration></span>
          <span class="listen-status listen-status-flush">${room.is_playing ? "Playing" : "Paused"} · ${esc(providerLabel[room.provider] ?? "")}</span>`}`;
    controls.querySelector("[data-toggle]")?.addEventListener("click", () => void togglePlay());
    controls.querySelector("[data-next]")?.addEventListener("click", () => void playNext());
    controls.querySelector("[data-vote-skip]")?.addEventListener("click", () => void voteSkip());
    controls.querySelector("[data-seek]")?.addEventListener("change", (e) => {
      const duration = player?.getDuration?.() || 0;
      if (duration) void setState({ position_seconds: (Number(e.target.value) / 100) * duration });
    });
    updateSyncVisibility();
    clearInterval(clockTimer);
    if (isInstagram) { clockTimer = null; return; }
    clockTimer = setInterval(() => {
      updateSyncVisibility();
      const clock = root.querySelector("[data-clock]");
      if (clock) clock.textContent = fmt(expectedPosition());
      const seek = root.querySelector("[data-seek]");
      const duration = player?.getDuration?.() || 0;
      const dur = root.querySelector("[data-duration]");
      if (dur) dur.textContent = duration ? fmt(duration) : "";
      if (seek && duration && document.activeElement !== seek)
        seek.value = String(Math.min(100, (expectedPosition() / duration) * 100));
    }, LISTENING.clockMs);
  }

  function setCallStatus(message) {
    const status = root.querySelector("[data-call-status]");
    if (status) status.textContent = message;
  }

  function renderCallParticipants() {
    const tiles = root.querySelector("[data-call-tiles]");
    if (!tiles) return;
    const participants = [];
    if (localMedia) participants.push({
      userId: user.id, name: displayName, stream: localMedia,
      camera: cameraEnabled, mic: micEnabled, local: true,
      sharingReels: Boolean(reelsShareStream),
    });
    for (const [userId, peer] of callPeers) participants.push({
      userId, name: peer.name, stream: peer.stream,
      camera: peer.camera !== false, mic: peer.mic !== false, local: false,
      sharingReels: peer.sharingReels === true,
    });
    tiles.innerHTML = participants.map((participant, index) => `
      <article class="listen-call-tile${participant.camera ? "" : " is-camera-off"}${participant.sharingReels ? " is-reels-sharing" : ""}">
        <video data-call-video="${index}" autoplay playsinline ${participant.local ? "muted" : ""} ${participant.local && !participant.camera ? "hidden" : ""}></video>
        <span class="listen-call-placeholder" ${participant.camera ? "hidden" : ""}>${esc(participant.name)} · Camera off</span>
        <span class="listen-call-name">${esc(participant.name)}${participant.local ? " (you)" : ""} · ${participant.mic ? "Mic on" : "Muted"}</span>
      </article>`).join("");
    participants.forEach((participant, index) => {
      const video = tiles.querySelector(`[data-call-video="${index}"]`);
      if (video && participant.stream) {
        video.srcObject = participant.stream;
        void video.play().catch(() => {});
      }
    });
    const join = root.querySelector("[data-call-join]");
    const mic = root.querySelector("[data-call-mic]");
    const camera = root.querySelector("[data-call-camera]");
    const leave = root.querySelector("[data-call-leave]");
    const inCall = callJoined;
    if (join) join.hidden = Boolean(localMedia) || inCall;
    if (mic) { mic.hidden = !inCall; mic.textContent = micEnabled ? "Mute mic" : "Unmute mic"; }
    if (camera) { camera.hidden = !inCall; camera.textContent = cameraEnabled ? "Turn camera off" : "Turn camera on"; }
    if (leave) leave.hidden = !inCall;
    const callButton = root.querySelector("[data-player-call]");
    if (callButton) {
      callButton.textContent = "See room";
      callButton.hidden = !inCall;
      callButton.setAttribute("aria-pressed", String(inCall));
    }
    renderReelsTurns();
  }

  function currentReelsTurn() {
    if (!reelsTurn?.users?.length || !Number.isFinite(reelsTurn.startedAt)) return null;
    const elapsed = Math.max(0, Date.now() - reelsTurn.startedAt);
    const index = Math.floor(elapsed / 30000) % reelsTurn.users.length;
    return {
      person: reelsTurn.users[index],
      index,
      secondsLeft: 30 - Math.floor((elapsed % 30000) / 1000),
    };
  }

  function renderReelsTurns() {
    const status = root.querySelector("[data-reels-status]");
    const stage = root.querySelector("[data-reels-stage]");
    const video = root.querySelector("[data-reels-screen]");
    const name = root.querySelector("[data-reels-screen-name]");
    const order = root.querySelector("[data-reels-order]");
    const start = root.querySelector("[data-reels-start]");
    const share = root.querySelector("[data-reels-share]");
    const stop = root.querySelector("[data-reels-stop]");
    const end = root.querySelector("[data-reels-end]");
    if (!status || !stage || !video) return;
    const turn = currentReelsTurn();
    if (order) {
      order.hidden = !reelsTurn?.users?.length;
      order.innerHTML = (reelsTurn?.users ?? []).map((person, index) =>
        `<li${index === turn?.index ? ' class="is-active" aria-current="step"' : ""}>${esc(person.name)}</li>`
      ).join("");
    }
    const isMyTurn = turn?.person?.userId === user.id;
    const sharedStream = turn?.person?.userId === user.id
      ? reelsShareStream
      : (callPeers.get(turn?.person?.userId)?.sharingReels
        ? callPeers.get(turn.person.userId).stream : null);
    const visibleStream = sharedStream?.getVideoTracks()
      .some((track) => track.readyState === "live") ? sharedStream : null;
    if (reelsShareStream && !isMyTurn) void stopReelsShare();
    stage.hidden = !visibleStream;
    if (video.srcObject !== visibleStream) video.srcObject = visibleStream;
    if (name) name.textContent = visibleStream ? `${turn.person.name} is sharing Instagram Reels` : "";
    if (visibleStream && video.paused) void video.play().catch(() => {});
    if (start) {
      start.hidden = !callJoined || !isHost();
      start.textContent = reelsTurn ? "Restart 30-second turns" : "Start 30-second turns";
    }
    if (share) share.hidden = !callJoined || !isMyTurn || Boolean(reelsShareStream);
    if (stop) stop.hidden = !reelsShareStream;
    if (end) end.hidden = !callJoined || !isHost() || !Boolean(reelsTurn);
    if (!callJoined) {
      status.textContent = "Join the call to start or take a turn.";
    } else if (!turn) {
      status.textContent = isHost()
        ? "Start turns when everyone who wants to share has joined the call."
        : "Waiting for the room host to start Reels turns.";
    } else if (visibleStream) {
      status.textContent = `${turn.person.name}'s turn · ${turn.secondsLeft}s left.`;
    } else if (isMyTurn) {
      status.textContent = `Your turn · ${turn.secondsLeft}s left. Choose the Instagram Reels tab in the browser share picker.`;
    } else {
      status.textContent = `${turn.person.name}'s turn · ${turn.secondsLeft}s left.`;
    }
  }

  async function startReelsTurns() {
    if (!callJoined || !callChannel || !isHost()) return;
    const users = Object.values(callChannel.presenceState()).flat()
      .filter((person) => person.userId)
      .map((person) => ({ userId: person.userId, name: person.name || "Room member" }))
      .sort((left, right) => left.userId.localeCompare(right.userId));
    if (!users.some((person) => person.userId === user.id)) {
      setReelsStatus("Could not find you in the room call. Leave and rejoin, then try again.");
      return;
    }
    const previousTurn = reelsTurn;
    reelsTurn = { users, startedAt: Date.now() };
    const result = await updateCallPresence();
    if (!result) {
      reelsTurn = previousTurn;
      renderReelsTurns();
      setReelsStatus("Could not sync Reels turns to the room. Check your connection and try again.");
      return;
    }
    renderReelsTurns();
  }

  async function endReelsTurns() {
    if (!callJoined || !callChannel || !isHost()) return;
    if (reelsShareStream) await stopReelsShare();
    const previousTurn = reelsTurn;
    reelsTurn = null;
    if (!await updateCallPresence()) {
      reelsTurn = previousTurn;
      renderReelsTurns();
      setReelsStatus("Could not sync the end of Reels turns. Check your connection and try again.");
      return;
    }
    renderReelsTurns();
  }

  function setReelsStatus(message) {
    const status = root.querySelector("[data-reels-status]");
    if (status) status.textContent = message;
  }

  async function shareReelsTab() {
    const turn = currentReelsTurn();
    if (!callJoined || !localMedia || !callChannel || turn?.person?.userId !== user.id) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setReelsStatus("Screen sharing is not supported in this browser. Try a current desktop browser.");
      return;
    }
    const turnStartedAt = reelsTurn.startedAt;
    const turnNumber = Math.floor(Math.max(0, Date.now() - turnStartedAt) / 30000);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15, displaySurface: "browser" },
        audio: false,
        selfBrowserSurface: "exclude",
        monitorTypeSurfaces: "exclude",
      });
      const screenTrack = stream.getVideoTracks()[0];
      const currentTurnNumber = reelsTurn
        ? Math.floor(Math.max(0, Date.now() - reelsTurn.startedAt) / 30000) : -1;
      if (!screenTrack || currentReelsTurn()?.person?.userId !== user.id
        || reelsTurn?.startedAt !== turnStartedAt || currentTurnNumber !== turnNumber) {
        stream.getTracks().forEach((track) => track.stop());
        setReelsStatus("Your turn ended before sharing started. Wait for your next turn.");
        return;
      }
      const displaySurface = screenTrack.getSettings().displaySurface;
      if (displaySurface !== "browser") {
        stream.getTracks().forEach((track) => track.stop());
        setReelsStatus("Jam only accepts browser-tab shares. Choose the Instagram Reels tab in a browser that supports tab sharing.");
        return;
      }
      reelsShareStream = stream;
      try {
        for (const peer of callPeers.values()) {
          const sender = peer.connection.getSenders().find((item) => item.track?.kind === "video");
          if (!sender) throw new Error(`Missing video sender for ${peer.name}`);
          await sender.replaceTrack(screenTrack);
        }
      } catch (error) {
        console.error("Jam Reels screen share could not connect", error);
        await stopReelsShare();
        setReelsStatus("Could not share Reels with everyone. Try leaving and rejoining the call.");
        return;
      }
      screenTrack.onended = () => void stopReelsShare();
      if (!await updateCallPresence()) {
        await stopReelsShare({ sync: false });
        setReelsStatus("Could not sync your screen share to the room. Please try again.");
        return;
      }
      renderCallParticipants();
      setReelsStatus("Sharing your selected browser tab. Your screen share will stop when your 30-second turn ends.");
    } catch (error) {
      if (error?.name === "NotAllowedError") {
        setReelsStatus("Screen sharing was cancelled. You can try again during your turn.");
      } else {
        console.error("Jam Reels screen share failed", error);
        setReelsStatus("Could not start screen sharing. Check your browser permissions and try again.");
      }
    }
  }

  async function stopReelsShare({ restore = true, sync = true } = {}) {
    const stream = reelsShareStream;
    if (!stream) return;
    reelsShareStream = null;
    const screenTrack = stream.getVideoTracks()[0];
    if (screenTrack) screenTrack.onended = null;
    if (restore && localMedia) {
      const cameraTrack = localMedia.getVideoTracks()[0] ?? null;
      for (const peer of callPeers.values()) {
        const sender = peer.connection.getSenders().find((item) => item.track?.kind === "video");
        if (sender) {
          try { await sender.replaceTrack(cameraTrack); }
          catch (error) {
            console.error("Jam could not restore camera after Reels share", error);
            setReelsStatus("Screen sharing stopped, but your camera could not be restored. Rejoin the call.");
          }
        }
      }
    }
    stream.getTracks().forEach((track) => track.stop());
    renderCallParticipants();
    renderReelsTurns();
    if (sync && callChannel && !await updateCallPresence())
      setReelsStatus("Screen sharing stopped, but the room status could not sync. Check your connection.");
  }

  async function sendCallSignal(to, type, value) {
    if (!callChannel) return;
    try {
      const status = await callChannel.send({
        type: "broadcast", event: "call-signal",
        payload: { from: user.id, to, type, value },
      });
      if (status !== "ok") setCallStatus("Call signaling failed. Check your connection and rejoin.");
    } catch (error) {
      console.error("Jam call signaling failed", error);
      setCallStatus("Call signaling failed. Check your connection and rejoin.");
    }
  }

  function createCallPeer(peerId, name, initiate) {
    if (callPeers.has(peerId)) return callPeers.get(peerId);
    const connection = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    const peer = {
      connection, name, stream: new MediaStream(), pendingCandidates: [],
      camera: true, mic: true, sharingReels: false,
    };
    callPeers.set(peerId, peer);
    for (const track of localMedia.getTracks()) {
      const screenTrack = track.kind === "video" ? reelsShareStream?.getVideoTracks()[0] : null;
      connection.addTrack(screenTrack ?? track, screenTrack ? reelsShareStream : localMedia);
    }
    connection.onicecandidate = (event) => {
      if (event.candidate) void sendCallSignal(peerId, "candidate", event.candidate.toJSON());
    };
    connection.ontrack = (event) => {
      const incomingTracks = event.streams[0]?.getTracks() ?? [event.track];
      for (const track of incomingTracks) {
        if (!peer.stream.getTracks().some((current) => current.id === track.id))
          peer.stream.addTrack(track);
      }
      renderCallParticipants();
    };
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === "failed") {
        setCallStatus(`Could not connect to ${peer.name}. Check network or camera permissions.`);
      }
      renderCallParticipants();
    };
    renderCallParticipants();
    if (initiate) {
      void (async () => {
        try {
          const offer = await connection.createOffer();
          await connection.setLocalDescription(offer);
          await sendCallSignal(peerId, "offer", connection.localDescription.toJSON());
        } catch (error) {
          console.error("Jam call offer failed", error);
          setCallStatus(`Could not start a call with ${name}.`);
        }
      })();
    }
    return peer;
  }

  async function reconcileCallPeers() {
    if (!callChannel || !localMedia) return;
    const presence = Object.values(callChannel.presenceState()).flat();
    const hostPresence = presence.find((person) => person.userId === room?.host_id);
    const nextTurn = normalizeReelsTurn(hostPresence?.reelsTurn);
    if (JSON.stringify(nextTurn) !== JSON.stringify(reelsTurn)) {
      reelsTurn = nextTurn;
      if (!reelsTurn && reelsShareStream) void stopReelsShare();
      renderReelsTurns();
    }
    const peers = new Map(presence
      .filter((person) => person.userId && person.userId !== user.id)
      .map((person) => [person.userId, person]));
    for (const [peerId, peer] of callPeers) {
      if (!peers.has(peerId)) {
        peer.connection.close();
        callPeers.delete(peerId);
      }
    }
    for (const [peerId, person] of peers) {
      const peer = callPeers.get(peerId);
      if (peer) {
        peer.name = person.name || "Room member";
        peer.camera = person.camera !== false;
        peer.mic = person.microphone !== false;
        peer.sharingReels = person.sharingReels === true;
      } else {
        createCallPeer(peerId, person.name || "Room member", user.id.localeCompare(peerId) < 0);
        const newPeer = callPeers.get(peerId);
        if (newPeer) newPeer.sharingReels = person.sharingReels === true;
      }
    }
    renderCallParticipants();
    setCallStatus(callPeers.size
      ? `${callPeers.size} ${callPeers.size === 1 ? "person" : "people"} in the call.`
      : "You’re in the call. Waiting for others to join.");
  }

  async function handleCallSignal(payload) {
    if (!localMedia || !payload || payload.to !== user.id || !payload.from || payload.from === user.id) return;
    const person = Object.values(callChannel.presenceState()).flat()
      .find((entry) => entry.userId === payload.from);
    if (!person) return;
    const peer = callPeers.get(payload.from)
      || createCallPeer(payload.from, person?.name || "Room member", false);
    try {
      if (payload.type === "offer" && payload.value?.type === "offer") {
        await peer.connection.setRemoteDescription(payload.value);
        for (const candidate of peer.pendingCandidates.splice(0))
          await peer.connection.addIceCandidate(candidate);
        const answer = await peer.connection.createAnswer();
        await peer.connection.setLocalDescription(answer);
        await sendCallSignal(payload.from, "answer", peer.connection.localDescription.toJSON());
      } else if (payload.type === "answer" && payload.value?.type === "answer") {
        await peer.connection.setRemoteDescription(payload.value);
        for (const candidate of peer.pendingCandidates.splice(0))
          await peer.connection.addIceCandidate(candidate);
      } else if (payload.type === "candidate" && payload.value) {
        if (peer.connection.remoteDescription)
          await peer.connection.addIceCandidate(payload.value);
        else peer.pendingCandidates.push(payload.value);
      }
    } catch (error) {
      console.error("Jam call signal failed", error);
      setCallStatus(`Could not connect to ${peer.name}. Please leave and rejoin the call.`);
    }
  }

  async function joinCall() {
    if (!room || localMedia) return;
    const code = room.code;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      setCallStatus("Video calls are not supported by this browser.");
      return;
    }
    if (!await heartbeatMember()) {
      setCallStatus("Could not verify your room membership. Check your connection and try again.");
      return;
    }
    setCallStatus("Requesting camera and microphone permission…");
    try {
      localMedia = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    } catch (error) {
      console.warn("Jam call media permission was not granted", error);
      setCallStatus(error.name === "NotAllowedError"
        ? "Allow camera and microphone access in your browser to join the call."
        : "Could not start your camera and microphone. Check your devices and permissions.");
      return;
    }
    if (!room || room.code !== code) {
      localMedia.getTracks().forEach((track) => track.stop());
      localMedia = null;
      return;
    }
    micEnabled = true;
    cameraEnabled = true;
    reelsTurn = null;
    renderCallParticipants();
    renderReelsTurns();
    setCallStatus("Connecting to room call…");
    let finishSubscription;
    const subscribed = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), LISTENING.joinTimeoutMs);
      finishSubscription = (value) => { clearTimeout(timer); resolve(value); };
    });
    const newChannel = supabase.channel(`jam-call-${code}`, {
      config: { private: true, presence: { key: user.id } },
    });
    callChannel = newChannel;
    newChannel
      .on("broadcast", { event: "call-signal" }, ({ payload }) => void handleCallSignal(payload))
      .on("presence", { event: "sync" }, () => void reconcileCallPeers())
      .subscribe(async (state) => {
        if (state === "SUBSCRIBED") {
          try {
            if (callChannel !== newChannel) return;
            await newChannel.track(callPresencePayload());
            finishSubscription(true);
          } catch (error) {
            console.error("Jam call presence failed", error);
            finishSubscription(false);
          }
        } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(state)) {
          finishSubscription(false);
        }
      });
    if (!await subscribed) {
      await leaveCall();
      setCallStatus("Could not join the room call. Check your connection and try again.");
      return;
    }
    callJoined = true;
    renderCallParticipants();
    await reconcileCallPeers();
    clearInterval(reelsTurnTimer);
    reelsTurnTimer = setInterval(renderReelsTurns, 1000);
  }

  function callPresencePayload() {
    return {
      userId: user.id,
      name: displayName,
      camera: cameraEnabled,
      microphone: micEnabled,
      sharingReels: Boolean(reelsShareStream),
      ...(isHost() ? { reelsTurn } : {}),
    };
  }

  function normalizeReelsTurn(value) {
    if (!value || !Array.isArray(value.users) || !Number.isFinite(value.startedAt)) return null;
    const users = value.users
      .filter((person) => person && typeof person.userId === "string")
      .map((person) => ({ userId: person.userId, name: String(person.name || "Room member") }));
    return users.length ? { users, startedAt: value.startedAt } : null;
  }

  async function updateCallPresence() {
    if (!callChannel) return false;
    try {
      const result = await callChannel.track(callPresencePayload());
      if (result !== "ok") {
        setCallStatus("Your call controls changed, but room status could not sync.");
        return false;
      }
      return true;
    } catch (error) {
      console.error("Jam call controls failed to sync", error);
      setCallStatus("Your call controls changed, but room status could not sync.");
      return false;
    }
  }

  async function toggleCallTrack(kind) {
    if (!localMedia) return;
    const isAudio = kind === "audio";
    const track = localMedia.getTracks().find((item) => item.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    if (isAudio) micEnabled = track.enabled;
    else cameraEnabled = track.enabled;
    renderCallParticipants();
    await updateCallPresence();
  }

  async function leaveCall() {
    const oldChannel = callChannel;
    callChannel = null;
    callJoined = false;
    clearInterval(reelsTurnTimer);
    reelsTurnTimer = null;
    await stopReelsShare({ restore: false, sync: false });
    for (const peer of callPeers.values()) peer.connection.close();
    callPeers.clear();
    if (localMedia) localMedia.getTracks().forEach((track) => track.stop());
    localMedia = null;
    micEnabled = true;
    cameraEnabled = true;
    reelsTurn = null;
    renderCallParticipants();
    setCallStatus("You left the call.");
    if (oldChannel) {
      try {
        await oldChannel.untrack();
        await oldChannel.unsubscribe();
      } catch (error) {
        console.error("Jam call cleanup failed", error);
      }
    }
  }

  async function enterPlayerFullscreen() {
    const stage = root.querySelector("[data-player-stage]");
    if (!stage) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    const sidebar = root.querySelector(".listen-room-sidebar");
    const chat = root.querySelector(".listen-room-chat");
    stage.classList.add("is-chat-open");
    if (chat) chat.hidden = false;
    stage.querySelector("[data-player-chat]")?.setAttribute("aria-pressed", "true");
    if (sidebar) stage.append(sidebar);
    try {
      await stage.requestFullscreen();
    } catch {
      stage.classList.remove("is-chat-open");
      restoreFullscreenChat();
    }
  }

  function toggleFullscreenChat(button) {
    const stage = root.querySelector("[data-player-stage]");
    const chat = root.querySelector(".listen-room-chat");
    if (document.fullscreenElement && stage) {
      const open = !stage.classList.contains("is-chat-open");
      stage.classList.toggle("is-chat-open", open);
      button?.setAttribute("aria-pressed", String(open));
      if (chat) chat.hidden = !open;
      return;
    }
    if (chat) {
      chat.scrollIntoView({ behavior: "smooth", block: "nearest" });
      chat.classList.remove("is-chat-highlight");
      void chat.offsetWidth;
      chat.classList.add("is-chat-highlight");
      setTimeout(() => chat.classList.remove("is-chat-highlight"), 900);
    }
  }

  function restoreFullscreenChat() {
    const sidebar = root.querySelector(".listen-room-sidebar");
    const chat = root.querySelector(".listen-room-chat");
    const layout = root.querySelector(".listen-room-layout");
    if (sidebar && layout) layout.append(sidebar);
    if (chat) chat.hidden = false;
    root.querySelector("[data-player-chat]")?.setAttribute("aria-pressed", "true");
    root.querySelector("[data-player-stage]")?.classList.remove("is-chat-open");
  }

  const syncStateKey = () => room ? `${room.code}|${room.track_url}|${room.is_playing}|${room.state_updated_at}` : null;

  // Sync button only shows when actually out of sync: drift beyond
  // the threshold, play/pause mismatch, wrong/unready player, or
  // (non-YouTube) room state changed since the last manual sync.
  function updateSyncVisibility() {
    const btn = root.querySelector("[data-sync]");
    if (!room?.track_url) { syncNeeded = false; if (btn) btn.hidden = true; return; }
    if (room.provider === "instagram") { syncNeeded = false; if (btn) btn.hidden = true; return; }
    if (room.provider !== "youtube") {
      syncNeeded = manualSyncKey !== syncStateKey();
    } else if (!playerReady || !window.YT?.PlayerState ||
        player?.getVideoData?.().video_id !== room.video_id) {
      syncNeeded = true;
    } else {
      const state = player.getPlayerState?.();
      const states = window.YT.PlayerState;
      const stateMatches = room.is_playing
        ? state === states.PLAYING
        : state === states.PAUSED || state === states.CUED;
      const duration = player.getDuration?.() || room.track_duration_seconds || 0;
      const target = duration ? Math.min(expectedPosition(), Math.max(0, duration - 1)) : expectedPosition();
      const drift = Math.abs((player.getCurrentTime?.() || 0) - target);
      syncNeeded = !stateMatches || drift > LISTENING.driftThresholdSeconds;
    }
    if (btn && !btn.disabled) btn.hidden = !syncNeeded;
  }

  // Manual/auto resync: re-fetch the room row (in case a realtime
  // update was missed), then force the local player to the room's
  // exact position and play/pause state. Never writes room state,
  // so syncing cannot disturb anyone else.
  async function resyncRoom(button) {
    if (!room?.track_url) return;
    const code = room.code;
    if (button) { button.disabled = true; button.textContent = LISTENING.syncingLabel; }
    try {
      const { data, error } = await withTimeout(supabase.from(TABLES.listeningRooms)
        .select("*").eq("code", code).maybeSingle());
      if (error || !data) throw error ?? new Error("room not found");
      if (!room || room.code !== code) return; // left/switched meanwhile
      room = data;
      renderRoomState();
      syncPlayer(true);
      manualSyncKey = syncStateKey();
      if (button) setStatus(LISTENING.syncedLabel);
    } catch {
      // Fall back to forcing the last known room state locally.
      syncPlayer(true);
      if (button) setStatus(LISTENING.syncFailedLabel);
    } finally {
      const btn = root.querySelector("[data-sync]");
      if (btn) { btn.disabled = false; btn.textContent = LISTENING.syncLabel; }
      updateSyncVisibility();
    }
  }


  async function setState(patch) {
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
    if (searchProvider === "instagram") {
      searchResults = [];
      renderResults();
      setSearchStatus(activeSearchMeta().note);
      root.querySelector("[data-call-panel]")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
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
      setSearchStatus(searchResults.length ? activeSearchMeta().note : "No songs found. Try another search.");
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
        <span class="listen-result-main">
          ${result.thumbnail ? `<img class="listen-thumb" src="${esc(result.thumbnail)}" alt="" loading="lazy">` : `<span class="listen-thumb listen-thumb-empty" aria-hidden="true"></span>`}
          <span class="listen-result-text"><strong>${esc(result.title)}</strong>
          <small>${esc(result.subtitle)}${result.durationSeconds ? ` · ${fmt(result.durationSeconds)}` : ""}</small></span>
        </span>
        ${playNow ? `<button type="button" class="listen-btn listen-btn-primary" data-result="${index}">Play now</button>` : ""}
        <button type="button" class="listen-btn" data-result-queue="${index}">Queue</button>
      </li>`;
    }).join("");
    el.querySelectorAll("[data-result]").forEach((btn) => btn.addEventListener("click", () => {
      const result = searchResults[Number(btn.dataset.result)];
      if (!result) return;
      void addParsedTrack(
        { provider: result.provider, videoId: result.provider === "youtube" ? result.id : null, url: result.url,
          title: result.title, subtitle: result.subtitle, thumbnail: result.thumbnail, durationSeconds: result.durationSeconds ?? null },
        result.provider === "youtube" ? "play" : "queue");
    }));
    el.querySelectorAll("[data-result-queue]").forEach((btn) => btn.addEventListener("click", () => {
      const result = searchResults[Number(btn.dataset.resultQueue)];
      if (result) void addParsedTrack({ provider: result.provider,
        videoId: result.provider === "youtube" ? result.id : null, url: result.url,
        title: result.title, subtitle: result.subtitle, thumbnail: result.thumbnail, durationSeconds: result.durationSeconds ?? null }, "queue");
    }));
  }

  async function addTrack(raw, action) {
    const parsed = parseLink(raw);
    if (!parsed) {
      setStatus("Paste a valid YouTube or Spotify link.");
      return;
    }
    if (parsed.provider === "instagram") {
      parsed.title = "Instagram Reel";
      parsed.subtitle = "Shared Reel";
      await addParsedTrack(parsed, action);
      return;
    }
    try {
      const endpoint = parsed.provider === "youtube" ? EXTERNAL_URLS.youtubeOembed : EXTERNAL_URLS.spotifyOembed;
      const response = await fetch(`${endpoint}${encodeURIComponent(parsed.url)}`);
      if (response.ok) {
        const meta = await response.json();
        parsed.title = meta.title ?? null;
        parsed.subtitle = meta.author_name ?? providerLabel[parsed.provider];
        parsed.thumbnail = meta.thumbnail_url ?? null;
      }
    } catch { /* fallback title/thumbnail still render */ }
    await addParsedTrack(parsed, action);
  }

  async function addParsedTrack(parsed, action) {
    const key = trackKey(parsed);
    if (action === "queue" && (trackKey(room) === key || queue.some((q) => trackKey(q) === key))) {
      setStatus("Already in the room — duplicates are skipped."); return;
    }
    if (action === "play") {
      await setState({ provider: parsed.provider, video_id: parsed.videoId,
        track_url: parsed.url, track_title: parsed.title ?? null,
        track_subtitle: parsed.subtitle ?? null, track_thumbnail: parsed.thumbnail ?? null,
        track_duration_seconds: parsed.durationSeconds ?? null,
        is_playing: true, position_seconds: 0 });
      setStatus(parsed.provider === "instagram" ? "Reel shared with everyone." : "Playing for everyone.");
      return;
    }
    const { error } = await supabase.from(TABLES.listeningQueue).insert({
      room_code: room.code, added_by: user.id, added_by_name: displayName,
      provider: parsed.provider, video_id: parsed.videoId, track_url: parsed.url,
      track_title: parsed.title ?? null, track_subtitle: parsed.subtitle ?? null,
      track_thumbnail: parsed.thumbnail ?? null,
      duration_seconds: parsed.durationSeconds ?? null,
      sort_order: (queue.at(-1)?.sort_order ?? Date.now()) + 1000,
    });
    if (!error) void touchActivity();
    setStatus(error ? (error.code === "23505" ? "Already in the queue." : "Could not add to the queue.")
      : (parsed.provider === "instagram" ? "Added to the Reel queue." : "Added to the queue."));
    if (!error) void refreshQueue();
  }

  async function touchActivity() {
    if (!room) return;
    const { data } = await supabase.from(TABLES.listeningRooms)
      .update({ expires_at: new Date(Date.now() + LISTENING.roomExpiryMs).toISOString() })
      .eq("code", room.code).select().single();
    if (data) room = data;
  }

  async function playNext() {
    const item = queue[0] ?? null;
    if (!item) {
      setStatus(queue.length
        ? (room.provider === "instagram" ? "No Reels queued — add one." : "No songs queued — add one.")
        : "Queue is empty.");
      return;
    }
    const { error } = await supabase.from(TABLES.listeningQueue).delete().eq("id", item.id);
    if (error) { setStatus("Could not skip. Try again."); return; }
    await setState({ provider: item.provider, video_id: item.video_id,
      track_url: item.track_url, track_title: item.track_title ?? null,
      track_subtitle: item.track_subtitle ?? null, track_thumbnail: item.track_thumbnail ?? null,
      track_duration_seconds: item.duration_seconds ?? null,
      is_playing: true, position_seconds: 0 });
    void refreshQueue();
  }

  async function shuffleQueue() {
    if (queue.length < 2) return;
    const shuffled = [...queue].sort(() => Math.random() - 0.5);
    const base = Date.now();
    const results = await Promise.all(shuffled.map((item, i) =>
      supabase.from(TABLES.listeningQueue).update({ sort_order: base + i * 1000 }).eq("id", item.id)));
    setStatus(results.some((r) => r.error) ? "Could not shuffle." : "Queue shuffled.");
    void refreshQueue();
  }

  async function refreshQueue() {
    if (!room) return;
    const { data } = await withTimeout(supabase.from(TABLES.listeningQueue)
      .select("*").eq("room_code", room.code).order("sort_order").order("created_at"));
    queue = data ?? []; renderQueue();
  }

  function renderQueue() {
    const totalEl = root.querySelector("[data-queue-total]");
    if (totalEl) {
      const known = queue.reduce((sum, q) => sum + (q.duration_seconds || 0), 0);
      const unknown = queue.some((q) => !q.duration_seconds);
      totalEl.textContent = queue.length
        ? `${queue.length} item${queue.length === 1 ? "" : "s"}${known ? ` · ${fmtTotal(known)}${unknown ? "+" : ""}` : ""}` : "";
    }
    const next = root.querySelector("[data-next]");
    if (next) {
      next.disabled = !queue.length;
      next.textContent = queue[0]?.provider === "instagram"
        || (!queue.length && room?.provider === "instagram") ? "Next Reel" : "Next";
    }
    const el = root.querySelector("[data-queue]");
    if (!el) return;
    el.innerHTML = queue.map((item, index) => `<li>
      <span class="listen-queue-main">${trackMetaHtml(item, `${item.duration_seconds ? ` · ${fmt(item.duration_seconds)}` : ""} · added by ${esc(item.added_by_name)}`)}</span>
      <span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="-1" ${index === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
        <button type="button" class="listen-btn" data-move-queued="${item.id}" data-dir="1" ${index === queue.length - 1 ? "disabled" : ""} aria-label="Move down">↓</button>
        <button type="button" class="listen-btn" data-play-queued="${item.id}">${item.provider === "instagram" ? "Share" : "Play"}</button>
        <button type="button" class="listen-btn" data-remove-queued="${item.id}">Remove</button>
      </span></li>`).join("") || `<li><span>Queue is empty. Anyone can add a song or Reel.</span></li>`;
    el.querySelectorAll("[data-play-queued]").forEach((btn) => btn.addEventListener("click", async () => {
      const item = queue.find((q) => q.id === btn.dataset.playQueued);
      if (!item) return;
      const { error } = await supabase.from(TABLES.listeningQueue).delete().eq("id", item.id);
      if (error) { setStatus("Could not share that item. Try again."); return; }
      await setState({ provider: item.provider, video_id: item.video_id,
        track_url: item.track_url, track_title: item.track_title ?? null,
        track_subtitle: item.track_subtitle ?? null, track_thumbnail: item.track_thumbnail ?? null,
        track_duration_seconds: item.duration_seconds ?? null,
        is_playing: true, position_seconds: 0 });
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


  const presentMembers = () => members.filter(
    (m) => Date.now() - new Date(m.last_seen_at).getTime() < LISTENING.memberStaleMs);
  const votesNeeded = () => Math.max(1, Math.floor(presentMembers().length / 2) + 1);

  async function refreshMembers() {
    if (!room) return;
    const { data } = await withTimeout(supabase.from(TABLES.listeningMembers)
      .select("*").eq("room_code", room.code).order("joined_at"));
    members = data ?? [];
    // Host gone long enough: longest-present member claims the room.
    const host = members.find((m) => m.user_id === room.host_id);
    const hostGone = !host ||
      Date.now() - new Date(host.last_seen_at).getTime() > LISTENING.hostTransferStaleMs;
    if (!isHost() && hostGone) {
      const { data: transferred } = await supabase.rpc("transfer_listening_host",
        { p_room_code: room.code });
      if (transferred) setStatus("Host left — you are the host now.");
    }
    renderRoomState();
  }

  async function refreshSkipVotes() {
    if (!room) return;
    const { data } = await withTimeout(supabase.from(TABLES.listeningSkipVotes)
      .select("*").eq("room_code", room.code)
      .eq("track_url", room.track_url ?? ""));
    skipVotes = data ?? [];
    renderRoomState();
    if (room.track_url && skipVotes.length >= votesNeeded() && presentMembers().length > 1)
      void skipByVote();
  }

  let voteSkipBusy = false;
  async function skipByVote() {
    if (voteSkipBusy || !room?.track_url) return;
    voteSkipBusy = true;
    try {
      await supabase.from(TABLES.listeningSkipVotes).delete().eq("room_code", room.code);
      skipVotes = [];
      if (queue.length) await playNext();
      else await setState({ is_playing: false, position_seconds: 0 });
      setStatus("Skipped by vote.");
    } finally { voteSkipBusy = false; }
  }

  async function voteSkip() {
    if (!room?.track_url) return;
    if (skipVotes.some((v) => v.user_id === user.id)) {
      await supabase.from(TABLES.listeningSkipVotes).delete()
        .eq("room_code", room.code).eq("user_id", user.id);
    } else {
      const { error } = await supabase.from(TABLES.listeningSkipVotes).insert({
        room_code: room.code, user_id: user.id, track_url: room.track_url });
      if (error && error.code !== "23505") { setStatus("Vote could not be counted."); return; }
    }
    void touchActivity();
    await refreshSkipVotes();
  }

  async function clearQueue() {
    if (!queue.length) { setStatus("Queue is already empty."); return; }
    if (!confirm("Clear the whole queue for everyone?")) return;
    const { error } = await supabase.from(TABLES.listeningQueue)
      .delete().eq("room_code", room.code);
    setStatus(error ? "Could not clear the queue." : "Queue cleared.");
    void refreshQueue();
  }

  async function refreshHistory() {
    if (!room) return;
    const { data } = await withTimeout(supabase.from(TABLES.listeningHistory)
      .select("*").eq("room_code", room.code)
      .order("played_at", { ascending: false }).limit(LISTENING.maxHistory));
    playedHistory = data ?? []; renderHistory();
  }

  function renderHistory() {
    const el = root.querySelector("[data-history]");
    if (!el) return;
    el.innerHTML = playedHistory.map((item) => `<li>
      <span class="listen-queue-main">${trackMetaHtml(item, `${item.duration_seconds ? ` · ${fmt(item.duration_seconds)}` : ""}`)}</span>
      <span class="listen-queue-actions">
        <button type="button" class="listen-btn" data-requeue="${item.id}">Queue again</button>
      </span></li>`).join("") || `<li><span>Nothing played yet.</span></li>`;
    el.querySelectorAll("[data-requeue]").forEach((btn) => btn.addEventListener("click", () => {
      const item = playedHistory.find((h) => h.id === btn.dataset.requeue);
      if (item) void addParsedTrack({ provider: item.provider, videoId: item.video_id,
        url: item.track_url, title: item.track_title, subtitle: item.track_subtitle,
        thumbnail: item.track_thumbnail, durationSeconds: item.duration_seconds }, "queue");
    }));
  }

  async function refreshMessages() {
    if (!room) return;
    const { data } = await withTimeout(supabase.from(TABLES.listeningMessages)
      .select("*").eq("room_code", room.code).order("created_at", { ascending: false })
      .limit(LISTENING.maxMessages));
    messages = (data ?? []).reverse(); renderMessages();
  }

  function renderMessages() {
    const el = root.querySelector("[data-messages]");
    if (!el) return;
    el.innerHTML = messages.map((m) => `<li><span><strong>${esc(m.sender_name)}</strong>
      <small>${esc(m.body)}</small></span></li>`).join("");
    el.scrollTop = el.scrollHeight;
  }

  async function sendMessage(body) {
    body = body.trim();
    if (!body || !room) return false;
    const status = root.querySelector("[data-chat-status]");
    const { data, error } = await supabase.from(TABLES.listeningMessages).insert({
      room_code: room.code, sender_id: user.id, sender_name: displayName, body,
    }).select().single();
    if (error) {
      if (status) status.textContent = "Message could not send. Try again.";
      return false;
    }
    if (status) status.textContent = "";
    void touchActivity();
    if (data && !messages.some((m) => m.id === data.id)) {
      messages = [...messages.slice(-LISTENING.maxMessages + 1), data];
      renderMessages();
    }
    return true;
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
    if (!window.YT?.Player) { loadYouTubeApi(); return; }
    const mount = document.getElementById("listenPlayer");
    if (!mount || player) { if (playerReady) loadVideo(); return; }
    player = new window.YT.Player("listenPlayer", {
      width: "100%", height: "100%",
      playerVars: { controls: 0, modestbranding: 1, rel: 0, playsinline: 1, disablekb: 1 },
      events: {
        onReady: () => { playerReady = true; loadVideo(); startDriftCorrection(); },
        onStateChange: (event) => {
          if (!applyingRemote && room?.provider === "youtube" && room.track_url && window.YT?.PlayerState) {
            if (event.data === window.YT.PlayerState.PAUSED) {
              void setState({
                is_playing: false,
                position_seconds: player.getCurrentTime?.() || 0
              });
              return;
            }
            if (event.data === window.YT.PlayerState.PLAYING) {
              void setState({
                is_playing: true,
                position_seconds: player.getCurrentTime?.() || 0
              });
              return;
            }
          }
          if (event.data !== window.YT.PlayerState.ENDED || room?.provider !== "youtube") return;
          const key = `${room.code}|${room.video_id}|${room.state_updated_at}`;
          if (endedHandling || endedTrackKey === key) return;
          endedHandling = true; endedTrackKey = key;
          player.pauseVideo();
          void (async () => {
            try {
              if (queue.length) await playNext();
              // Empty queue: stop paused at 0, never replay.
              else await setState({ is_playing: false, position_seconds: 0 });
            } finally { endedHandling = false; }
          })();
        },
      },
    });
  }

  function loadVideo() {
    if (!playerReady || room?.provider !== "youtube" || !room.video_id) return;
    applyingRemote = true;
    if (room.is_playing)
      player.loadVideoById({ videoId: room.video_id, startSeconds: expectedPosition() });
    else
      player.cueVideoById({ videoId: room.video_id, startSeconds: room.position_seconds || 0 });
    setTimeout(() => { applyingRemote = false; }, LISTENING.applyingMs);
  }

  function syncPlayer(force = false) {
    if (!playerReady || room?.provider !== "youtube") { createPlayer(); return; }
    if (player.getVideoData?.().video_id !== room.video_id) { loadVideo(); return; }
    applyingRemote = true;
    const duration = player.getDuration?.() || room.track_duration_seconds || 0;
    const target = duration ? Math.min(expectedPosition(), Math.max(0, duration - 1)) : expectedPosition();
    const drift = Math.abs((player.getCurrentTime?.() || 0) - target);
    if (force || drift > LISTENING.driftThresholdSeconds) player.seekTo(target, true);
    if (room.is_playing) player.playVideo(); else player.pauseVideo();
    setTimeout(() => { applyingRemote = false; }, LISTENING.applyingMs);
  }

  function startDriftCorrection() {
    clearInterval(driftTimer);
    driftTimer = setInterval(() => { if (!document.hidden) syncPlayer(); }, LISTENING.driftCheckMs);
  }

  async function endRoom() {
    if (!isHost() || !confirm("End this room for everyone?")) return;
    await supabase.from(TABLES.listeningRooms).delete().eq("code", room.code);
    await leave("Room ended.");
  }

  async function leave(message) {
    clearSavedRoomCode();
    if (callChannel || localMedia) await leaveCall();
    clearInterval(driftTimer); clearInterval(clockTimer); clearInterval(memberTimer);
    if (room && !message) {
      // Leaving removes presence; if the host leaves, the next present
      // member claims host via transfer_listening_host.
      await withTimeout(supabase.from(TABLES.listeningMembers).delete()
        .eq("room_code", room.code).eq("user_id", user.id));
    }
    if (channel) await withTimeout(channel.unsubscribe());
    channel = null; room = null; queue = []; messages = []; playedHistory = []; skipVotes = []; members = []; searchResults = [];
    clearTimeout(searchTimer); searchAbort?.abort();
    try { history.replaceState(null, "", "listen"); } catch { /* URL cleanup only */ }
    renderLobby(message ?? "");
    await refreshMyRoom();
    if (!room) renderLobby(message ?? "");
  }

  // Internal navigation/refresh must not leave the room: pagehide
  // only re-saves the code for auto-rejoin; presence is removed only
  // by manual Leave/End above.
  window.addEventListener("pagehide", () => {
    if (room) saveRoomCode(room.code);
    if (callChannel || localMedia) void leaveCall();
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    if (room) { void heartbeatMember(); void refreshMembers(); void subscribe(); syncPlayer(true); }
    else if (savedRoomCode()) void joinRoom(savedRoomCode());
    else void refreshLobby();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (room) { void heartbeatMember(); void refreshMembers(); if (room.track_url) void resyncRoom(); }
    else void refreshLobby();
  });
  document.addEventListener("fullscreenchange", () => {
    const button = root.querySelector("[data-fullscreen]");
    if (document.fullscreenElement) {
      button?.setAttribute("aria-label", "Exit full screen");
      button && (button.textContent = "Exit full screen");
    } else {
      restoreFullscreenChat();
      button?.setAttribute("aria-label", "Enter full screen");
      button && (button.textContent = "Full screen");
    }
  });
  window.addEventListener("focus", () => { if (!room) void refreshLobby(); });

  await refreshMyRoom();
  renderLobby("", { autoJoin: true });
}
