import { TABLES, CHANNELS, CALLS, MESSAGES, RPCS, SITE_SETTING_KEYS } from "./config.js";
import { getInitials, identityLabel, isSafeAvatarUrl } from "./profile-utils.js?v=20261222-officialdelete357";

// Voice/video calls, global across the whole signed-in website:
// nav.js mounts this on every page so an incoming call rings wherever
// the person is, not only on People/Messages. Messages additionally
// attaches its Voice/Video buttons + open conversation to the same
// singleton, so there is never a second overlay or signaling channel.
// Media is WebRTC peer-to-peer; Supabase carries only signaling:
// offer/answer on the direct_calls row, ICE candidates as
// direct_call_signals rows, both delivered by Realtime (RLS keeps
// every row visible to the two participants only).
let sharedCalls = null;

export function initGlobalCalls(args) {
  if (!args?.session?.user?.id) return { setConversation() {}, setEnabled() {} };
  if (sharedCalls?.userId === args.session.user.id) {
    sharedCalls.attach(args);
    return sharedCalls.api;
  }
  sharedCalls = createCalls(args);
  return sharedCalls.api;
}
// Messages entry point: same global singleton, plus thread buttons.
export const initMessageCalls = initGlobalCalls;

function ensureOverlay() {
  let overlay = document.querySelector("#callOverlay");
  if (overlay) return overlay;
  overlay = document.createElement("div");
  overlay.id = "callOverlay";
  overlay.className = "call-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "callTitle");
  overlay.hidden = true;
  overlay.innerHTML = `<div class="call-card">
    <video id="callRemoteVideo" class="call-remote-video" autoplay playsinline hidden></video>
    <audio id="callRemoteAudio" autoplay></audio>
    <div id="callAvatar" class="call-avatar" aria-hidden="true"></div>
    <h2 id="callTitle"></h2><p id="callState" role="status"></p>
    <p id="callCameraState" class="call-camera-state" role="status" hidden></p>
    <p id="callQuality" class="call-quality" role="status" hidden></p>
    <video id="callLocalVideo" class="call-local-video is-mirrored" autoplay playsinline muted hidden></video>
    <div class="call-controls">
      <button id="callMute" type="button" aria-pressed="false"></button>
      <button id="callCamera" type="button" aria-pressed="false"></button>
      <button id="callFlip" type="button"></button>
      <button id="callSpeaker" type="button" aria-pressed="false"></button>
      <button id="callShare" type="button" aria-pressed="false"></button>
      <button id="callMinimise" type="button" aria-pressed="false"></button>
      <button id="callAccept" type="button" class="call-accept"></button>
      <button id="callDecline" type="button" class="call-decline"></button>
      <button id="callEnd" type="button" class="call-end"></button>
    </div></div>`;
  document.body.append(overlay);
  return overlay;
}

function createCalls({ supabase, session, statusEl: initialStatusEl, resolvePeer: initialResolvePeer }) {
  let statusEl = initialStatusEl || null;
  let resolvePeer = initialResolvePeer || null;
  const voiceButton = document.querySelector("#voiceCall");
  const videoButton = document.querySelector("#videoCall");
  const overlay = ensureOverlay();
  const els = {
    title: overlay.querySelector("#callTitle"),
    state: overlay.querySelector("#callState"),
    avatar: overlay.querySelector("#callAvatar"),
    remoteVideo: overlay.querySelector("#callRemoteVideo"),
    localVideo: overlay.querySelector("#callLocalVideo"),
    remoteAudio: overlay.querySelector("#callRemoteAudio"),
    accept: overlay.querySelector("#callAccept"),
    decline: overlay.querySelector("#callDecline"),
    end: overlay.querySelector("#callEnd"),
    mute: overlay.querySelector("#callMute"),
    camera: overlay.querySelector("#callCamera"),
    flip: overlay.querySelector("#callFlip"),
    speaker: overlay.querySelector("#callSpeaker"),
    share: overlay.querySelector("#callShare"),
    minimise: overlay.querySelector("#callMinimise"),
    quality: overlay.querySelector("#callQuality"),
    cameraState: overlay.querySelector("#callCameraState"),
  };
  const labels = CALLS.labels;
  let enabled = true;
  let conversation = null;
  let call = null; // active direct_calls row (ringing or accepted)
  let peerConnection = null;
  let localStream = null;
  let remoteStream = null;
  let pendingCandidates = [];
  let outgoingCandidates = [];
  let ringTimer = null;
  let connectTimer = null;
  let iceRestartTimer = null;
  let iceRestartAttempts = 0;
  let iceRestartInFlight = false;
  let awaitingRestartRemote = false;
  let lastIceRestartAt = 0;
  let startedAt = null;
  let durationTimer = null;
  let finishing = false;
  let accepting = false;
  const features = { ...CALLS.featureDefaults };
  let facingMode = "user";
  let canFlipCamera = false;
  let overlayMode = null;
  let screenStream = null;
  let cameraTrackBeforeShare = null;
  let speakerOn = false;
  let ringtoneTimer = null;
  let ringtoneContext = null;
  let qualityTimer = null;
  let lastQuality = null;

  // Single-label identity: the call overlay shows @username, never the
  // display name. Username is auto-assigned to everyone, so the generic
  // fallback only covers a profile that has not loaded at all.
  const peerName = (peer) => identityLabel(peer);
  const setStatus = (text) => { if (statusEl) statusEl.textContent = text; };

  const syncButtons = () => {
    const official = conversation?.username === MESSAGES.welcome.username;
    const ready = enabled && Boolean(conversation?.peer_id) && !call && !official;
    if (voiceButton) { voiceButton.disabled = !ready; voiceButton.hidden = !enabled || official; }
    if (videoButton) { videoButton.disabled = !ready; videoButton.hidden = !enabled || official; }
  };

  // Flip camera is a phone thing: show it only on a touch device
  // that really has a front/rear pair. A laptop webcam has no rear
  // camera, so the button never appears there.
  const syncFlipVisibility = () => {
    els.flip.hidden = !canFlipCamera || overlayMode === "incoming"
      || call?.kind !== "video" || Boolean(screenStream);
  };
  const refreshFlipCamera = async () => {
    try {
      if (!window.matchMedia(CALLS.flipCamera.coarsePointerQuery).matches) {
        canFlipCamera = false;
      } else {
        const track = localStream?.getVideoTracks()[0];
        const modes = track?.getCapabilities?.().facingMode;
        if (Array.isArray(modes) && modes.length) {
          canFlipCamera = CALLS.flipCamera.facingModes.every((mode) => modes.includes(mode));
        } else {
          const devices = await navigator.mediaDevices.enumerateDevices();
          canFlipCamera = devices.filter((device) => device.kind === "videoinput").length > 1;
        }
      }
    } catch { canFlipCamera = false; }
    syncFlipVisibility();
  };
  navigator.mediaDevices?.addEventListener?.("devicechange", () => void refreshFlipCamera());

  const showOverlay = (peer, stateText, mode) => {
    overlayMode = mode;
    overlay.classList.toggle("is-video-call", call?.kind === "video");
    els.title.textContent = peerName(peer);
    els.state.textContent = stateText;
    els.avatar.replaceChildren();
    if (isSafeAvatarUrl(peer?.avatar_url)) {
      const image = document.createElement("img");
      image.src = peer.avatar_url;
      image.alt = "";
      els.avatar.append(image);
    } else {
      els.avatar.textContent = getInitials(null, peer?.username);
    }
    els.accept.hidden = mode !== "incoming";
    els.decline.hidden = mode !== "incoming";
    els.accept.disabled = false;
    els.decline.disabled = false;
    els.end.hidden = mode === "incoming";
    els.end.textContent = mode === "outgoing" ? labels.cancel : labels.end;
    els.mute.hidden = mode === "incoming";
    els.camera.hidden = mode === "incoming" || call?.kind !== "video";
    syncFlipVisibility();
    els.share.hidden = mode === "incoming" || call?.kind !== "video" || !features.screenShare
      || !navigator.mediaDevices?.getDisplayMedia;
    els.speaker.hidden = mode === "incoming" || typeof els.remoteAudio.setSinkId !== "function";
    els.minimise.hidden = mode === "incoming";
    els.quality.hidden = mode !== "active";
    els.mute.textContent = labels.mute;
    els.camera.textContent = labels.cameraOff;
    els.flip.textContent = labels.flipCamera;
    els.share.textContent = screenStream ? labels.stopSharing : labels.shareScreen;
    els.speaker.textContent = speakerOn ? labels.earpiece : labels.speaker;
    els.minimise.textContent = overlay.classList.contains("is-minimised") ? labels.expand : labels.minimise;
    els.accept.textContent = labels.accept;
    els.decline.textContent = labels.decline;
    overlay.hidden = false;
  };

  const setRemoteCameraOff = (off) => {
    if (call?.kind !== "video") return;
    els.cameraState.textContent = labels.cameraOffState;
    els.cameraState.hidden = !off;
    els.avatar.hidden = !off;
    els.remoteVideo.hidden = off;
  };
  const hideOverlay = () => {
    overlay.hidden = true;
    overlayMode = null;
    overlay.classList.remove("is-minimised", "is-video-call", "is-portrait-video", "is-landscape-video");
    els.quality.hidden = true;
    els.cameraState.hidden = true;
    els.remoteVideo.hidden = true;
    els.localVideo.hidden = true;
    els.avatar.hidden = false;
  };

  const tickDuration = () => {
    if (!startedAt) return;
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    const minutes = Math.floor(seconds / 60);
    els.state.textContent = `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  };


  const stopRingtone = () => {
    if (ringtoneTimer) window.clearInterval(ringtoneTimer);
    ringtoneTimer = null;
    try { navigator.vibrate?.(0); } catch {}
    void ringtoneContext?.close().catch(() => {});
    ringtoneContext = null;
  };
  const startRingtone = () => {
    if (!features.ringtone || ringtoneTimer) return;
    try { navigator.vibrate?.(CALLS.ringtone.vibratePattern); } catch {}
    const beep = () => {
      try {
        ringtoneContext ??= new (window.AudioContext || window.webkitAudioContext)();
        void ringtoneContext.resume().catch(() => {});
        const oscillator = ringtoneContext.createOscillator();
        const gain = ringtoneContext.createGain();
        oscillator.frequency.value = CALLS.ringtone.frequencyHz;
        gain.gain.value = CALLS.ringtone.gain;
        oscillator.connect(gain).connect(ringtoneContext.destination);
        oscillator.start();
        oscillator.stop(ringtoneContext.currentTime + CALLS.ringtone.beepMs / 1000);
      } catch { /* autoplay policy: overlay + vibration still ring */ }
      try { navigator.vibrate?.(CALLS.ringtone.vibratePattern); } catch {}
    };
    beep();
    ringtoneTimer = window.setInterval(beep, CALLS.ringtone.beepMs + CALLS.ringtone.gapMs);
  };

  const pollQuality = async () => {
    if (!peerConnection || !startedAt) return;
    try {
      const stats = await peerConnection.getStats();
      let rtt = null; let lost = 0; let received = 0;
      stats.forEach((report) => {
        if (report.type === "candidate-pair" && report.state === "succeeded" && report.currentRoundTripTime != null) {
          rtt = report.currentRoundTripTime * 1000;
        }
        if (report.type === "inbound-rtp") {
          lost += report.packetsLost || 0;
          received += report.packetsReceived || 0;
        }
      });
      const lossRatio = received + lost ? lost / (received + lost) : 0;
      const weak = (rtt != null && rtt > CALLS.qualityWeakRttMs) || lossRatio > CALLS.qualityWeakLossRatio;
      if (weak !== lastQuality) {
        lastQuality = weak;
        els.quality.textContent = weak ? labels.qualityWeak : labels.qualityGood;
        els.quality.classList.toggle("is-weak", weak);
      }
      els.quality.hidden = false;
    } catch { /* stats unavailable: keep last label */ }
  };

  const cleanupMedia = () => {
    if (ringTimer) window.clearTimeout(ringTimer);
    if (connectTimer) window.clearTimeout(connectTimer);
    if (iceRestartTimer) window.clearTimeout(iceRestartTimer);
    if (durationTimer) window.clearInterval(durationTimer);
    if (qualityTimer) window.clearInterval(qualityTimer);
    ringTimer = connectTimer = iceRestartTimer = durationTimer = qualityTimer = null;
    iceRestartAttempts = 0;
    iceRestartInFlight = false;
    awaitingRestartRemote = false;
    lastIceRestartAt = 0;
    stopRingtone();
    screenStream?.getTracks().forEach((track) => track.stop());
    screenStream = null;
    cameraTrackBeforeShare = null;
    lastQuality = null;
    startedAt = null;
    pendingCandidates = [];
    outgoingCandidates = [];
    localStream?.getTracks().forEach((track) => track.stop());
    localStream = null;
    remoteStream = null;
    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.onconnectionstatechange = null;
      peerConnection.oniceconnectionstatechange = null;
      peerConnection.close();
      peerConnection = null;
    }
    els.remoteVideo.srcObject = null;
    els.localVideo.srcObject = null;
    els.remoteAudio.srcObject = null;
  };

  // Local teardown only; the DB status write happens in finishCall /
  // the realtime handler so both sides converge on one final state.
  const teardown = (message) => {
    cleanupMedia();
    call = null;
    finishing = false;
    accepting = false;
    hideOverlay();
    syncButtons();
    if (message) setStatus(message);
  };

  const updateCallStatus = async (status, extra = {}) => {
    if (!call) return { error: null };
    const { data, error } = await supabase
      .from(TABLES.directCalls)
      .update({ status, ...extra })
      .eq("id", call.id)
      .select("id");
    if (!error && !data?.length) {
      return { error: new Error(labels.failed) };
    }
    return { error };
  };

  const finishCall = async (status, message) => {
    if (!call || finishing) return;
    finishing = true;
    const wasRinging = call.status === "ringing";
    const finalStatus = wasRinging && status === "ended" ? "cancelled" : status;
    await updateCallStatus(finalStatus);
    teardown(message);
  };

  const sendCandidate = async (candidate) => {
    if (!candidate) return;
    // ICE can gather before the call row exists (outgoing) — buffer
    // and flush once the insert returns the call id.
    if (!call?.id) { outgoingCandidates.push(candidate); return; }
    const { error } = await supabase.from(TABLES.directCallSignals).insert({
      call_id: call.id,
      sender_id: session.user.id,
      kind: "candidate",
      payload: candidate.toJSON ? candidate.toJSON() : candidate,
    });
    if (error) console.error("Call candidate could not be sent.", error);
  };

  const applyCandidate = async (payload) => {
    if (!peerConnection) return;
    if (!peerConnection.remoteDescription || awaitingRestartRemote) {
      pendingCandidates.push(payload);
      return;
    }
    try { await peerConnection.addIceCandidate(payload); }
    catch (error) { console.error("Call candidate could not be applied.", error); }
  };

  const flushCandidates = async () => {
    awaitingRestartRemote = false;
    const queued = pendingCandidates;
    pendingCandidates = [];
    for (const payload of queued) {
      try { await peerConnection.addIceCandidate(payload); }
      catch (error) { console.error("Call candidate could not be applied.", error); }
    }
  };

  const sendFeatureSignal = async (payload) => {
    if (!call?.id) return;
    const { error } = await supabase.from(TABLES.directCallSignals).insert({
      call_id: call.id,
      sender_id: session.user.id,
      kind: "feature",
      payload,
    });
    if (error) console.error("Call signal could not be sent.", error);
  };

  // ICE restart: a call stuck on "Connecting…" (strict NAT, network
  // switch, dead candidate pair) renegotiates fresh candidates —
  // including the TURN relay — instead of sitting there until the
  // connect timeout. Only the caller offers, so there is no glare;
  // the callee asks the caller to restart. Bounded attempts, then
  // the call honestly ends as failed.
  const doIceRestart = async () => {
    if (!call || call.status !== "accepted" || !peerConnection || finishing) return;
    if (peerConnection.connectionState === "connected") return;
    if (iceRestartAttempts >= CALLS.iceRestartMaxAttempts) {
      await finishCall("failed", labels.failed);
      return;
    }
    iceRestartAttempts += 1;
    iceRestartInFlight = true;
    awaitingRestartRemote = true;
    els.state.textContent = startedAt ? els.state.textContent : labels.reconnecting;
    try {
      const offer = await peerConnection.createOffer({ iceRestart: true });
      await peerConnection.setLocalDescription(offer);
      await sendFeatureSignal({ feature: "ice-restart-offer", offer: { type: offer.type, sdp: offer.sdp } });
    } catch (error) {
      console.error("Call ICE restart could not be offered.", error);
      iceRestartInFlight = false;
      awaitingRestartRemote = false;
    }
  };
  const requestIceRestart = () => {
    if (!call || call.status !== "accepted" || finishing) return;
    // ICE + connection "failed" usually fire together for one failure.
    if (Date.now() - lastIceRestartAt < CALLS.iceRestartGraceMs) return;
    lastIceRestartAt = Date.now();
    if (peerConnection?.connectionState === "connected") return;
    if (call.caller_id === session.user.id) {
      void doIceRestart();
    } else if (iceRestartAttempts < CALLS.iceRestartMaxAttempts) {
      iceRestartAttempts += 1;
      els.state.textContent = startedAt ? els.state.textContent : labels.reconnecting;
      void sendFeatureSignal({ feature: "ice-restart-request" });
    } else {
      void finishCall("failed", labels.failed);
    }
  };
  const scheduleIceWatchdog = (delayMs = CALLS.iceRestartAfterMs) => {
    if (connectTimer) window.clearTimeout(connectTimer);
    connectTimer = window.setTimeout(() => {
      if (!call || call.status !== "accepted" || finishing) return;
      if (peerConnection?.connectionState === "connected") return;
      if (iceRestartAttempts >= CALLS.iceRestartMaxAttempts) {
        void finishCall("failed", labels.failed);
        return;
      }
      requestIceRestart();
      scheduleIceWatchdog();
    }, delayMs);
  };
  const handleFeatureSignal = async (payload) => {
    if (!payload?.feature || !call || !peerConnection) return;
    if (payload.feature === "camera") {
      setRemoteCameraOff(payload.enabled === false);
      return;
    }
    if (payload.feature === "ice-restart-request") {
      if (call.caller_id === session.user.id) await doIceRestart();
      return;
    }
    if (payload.feature === "ice-restart-offer" && payload.offer) {
      awaitingRestartRemote = true;
      try {
        await peerConnection.setRemoteDescription(payload.offer);
        await flushCandidates();
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        await sendFeatureSignal({ feature: "ice-restart-answer", answer: { type: answer.type, sdp: answer.sdp } });
      } catch (error) {
        console.error("Call ICE restart offer could not be answered.", error);
        awaitingRestartRemote = false;
      }
      return;
    }
    if (payload.feature === "ice-restart-answer" && payload.answer) {
      try {
        await peerConnection.setRemoteDescription(payload.answer);
        iceRestartInFlight = false;
        await flushCandidates();
      } catch (error) {
        console.error("Call ICE restart answer could not be applied.", error);
        iceRestartInFlight = false;
        awaitingRestartRemote = false;
      }
    }
  };
  const handleSignal = async (signal) => {
    if (signal.kind === "candidate") await applyCandidate(signal.payload);
    else if (signal.kind === "feature") await handleFeatureSignal(signal.payload);
  };

  const iceServersForCall = () => {
    if (features.turnRelay) return CALLS.iceServers;
    return CALLS.iceServers
      .map((server) => ({
        ...server,
        urls: (Array.isArray(server.urls) ? server.urls : [server.urls])
          .filter((url) => !url.startsWith("turn:") && !url.startsWith("turns:")),
      }))
      .filter((server) => server.urls.length);
  };

  const createPeerConnection = () => {
    const pc = new RTCPeerConnection({
      iceServers: iceServersForCall(),
      iceCandidatePoolSize: CALLS.iceCandidatePoolSize,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    });
    peerConnection = pc;
    remoteStream = new MediaStream();
    els.remoteAudio.srcObject = remoteStream;
    els.remoteVideo.srcObject = remoteStream;
    pc.onicecandidate = (event) => { void sendCandidate(event.candidate); };
    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => remoteStream.addTrack(track));
      if (event.track?.kind === "video") {
        event.track.addEventListener("mute", () => setRemoteCameraOff(true));
        event.track.addEventListener("unmute", () => setRemoteCameraOff(false));
        if (event.track.muted) setRemoteCameraOff(true);
      }
      if (call?.kind === "video") {
        els.remoteVideo.hidden = false;
        els.avatar.hidden = true;
      }
      void els.remoteAudio.play().catch(() => {});
      void els.remoteVideo.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (!call || pc !== peerConnection) return;
      if (pc.connectionState === "connected") {
        if (connectTimer) window.clearTimeout(connectTimer);
        if (iceRestartTimer) window.clearTimeout(iceRestartTimer);
        connectTimer = null;
        iceRestartTimer = null;
        iceRestartAttempts = 0;
        iceRestartInFlight = false;
        awaitingRestartRemote = false;
        if (!startedAt) {
          startedAt = Date.now();
          tickDuration();
          durationTimer = window.setInterval(tickDuration, 1000);
          void pollQuality();
          qualityTimer = window.setInterval(() => void pollQuality(), CALLS.qualityPollMs);
        }
      } else if (pc.connectionState === "failed") {
        requestIceRestart();
        scheduleIceWatchdog();
      } else if (pc.connectionState === "disconnected") {
        if (!startedAt) els.state.textContent = labels.reconnecting;
        if (iceRestartTimer) window.clearTimeout(iceRestartTimer);
        iceRestartTimer = window.setTimeout(() => {
          if (pc === peerConnection && pc.connectionState !== "connected") {
            requestIceRestart();
            scheduleIceWatchdog();
          }
        }, CALLS.iceRestartGraceMs);
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (!call || pc !== peerConnection) return;
      if (pc.iceConnectionState === "failed") {
        requestIceRestart();
        scheduleIceWatchdog();
      }
    };
    return pc;
  };

  const getMedia = async (kind) => {
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      throw new Error(labels.unsupported);
    }
    // If the browser already recorded a block for this site it will not
    // prompt again — say so plainly instead of failing silently. When
    // permission is still "prompt", getUserMedia below is what raises
    // the Allow prompt, so it must run straight from the tap/click.
    try {
      const names = kind === "video" ? ["microphone", "camera"] : ["microphone"];
      for (const name of names) {
        const state = await navigator.permissions?.query({ name });
        if (state?.state === "denied") throw new Error(labels.permissionBlocked);
      }
    } catch (error) {
      if (error?.message === labels.permissionBlocked) throw error;
      // Permissions API unavailable for mic/camera here; fall through
      // and let getUserMedia prompt as usual.
    }
    setStatus(labels.permission);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: CALLS.media.audio,
        video: kind === "video" ? { ...CALLS.media.video, facingMode } : false,
      });
      setStatus("");
      return stream;
    } catch (error) {
      if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
        throw new Error(labels.permissionBlocked);
      }
      if (error?.name === "NotFoundError" || error?.name === "OverconstrainedError") {
        throw new Error(labels.noDevice);
      }
      throw error;
    }
  };

  const attachLocal = (stream, kind) => {
    localStream = stream;
    stream.getTracks().forEach((track) => peerConnection.addTrack(track, stream));
    if (kind === "video") {
      els.localVideo.srcObject = stream;
      els.localVideo.classList.toggle("is-mirrored", facingMode === "user");
      els.localVideo.hidden = false;
      void els.localVideo.play().catch(() => {});
      void refreshFlipCamera();
    }
  };

  const armConnectTimeout = () => scheduleIceWatchdog();

  const startCall = async (kind) => {
    if (!enabled || !conversation?.peer_id || call) return;
    const peer = conversation;
    let stream;
    try {
      stream = await getMedia(kind);
    } catch (error) {
      setStatus(error?.message || labels.failed);
      return;
    }
    const pc = createPeerConnection();
    attachLocal(stream, kind);
    call = { kind, status: "ringing", conversation_id: peer.conversation_id, peer };
    showOverlay(peer, `${labels.calling} ${peerName(peer)}…`, "outgoing");
    syncButtons();
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const { data, error } = await supabase
        .from(TABLES.directCalls)
        .insert({
          conversation_id: peer.conversation_id,
          caller_id: session.user.id,
          callee_id: peer.peer_id,
          kind,
          offer: { type: offer.type, sdp: offer.sdp },
        })
        .select("id,conversation_id,caller_id,callee_id,kind,status,offer,answer,created_at")
        .single();
      if (error) throw error;
      call = { ...data, peer };
      const buffered = outgoingCandidates;
      outgoingCandidates = [];
      for (const candidate of buffered) await sendCandidate(candidate);
      const { data: signals } = await supabase
        .from(TABLES.directCallSignals)
        .select("sender_id,kind,payload")
        .eq("call_id", call.id)
        .neq("sender_id", session.user.id)
        .order("id", { ascending: true });
      for (const signal of signals || []) await handleSignal(signal);
      ringTimer = window.setTimeout(() => {
        if (call?.status === "ringing") void finishCall("missed", labels.noAnswer);
      }, CALLS.ringTimeoutMs);
    } catch (error) {
      console.error("Call could not be started.", error);
      teardown(error?.message?.includes("already in a call") ? labels.busy : (error?.message || labels.failed));
    }
  };

  const acceptCall = async () => {
    if (!call || accepting || call.status !== "ringing" || call.callee_id !== session.user.id) return;
    accepting = true;
    stopRingtone();
    els.accept.disabled = true;
    els.decline.disabled = true;
    if (ringTimer) window.clearTimeout(ringTimer);
    ringTimer = null;
    const incoming = call;
    let stream;
    try {
      stream = await getMedia(incoming.kind);
    } catch (error) {
      // Mic/camera blocked or missing is a failed call, not a decline:
      // the caller must not be told the person refused.
      setStatus(error?.message || labels.failed);
      await finishCall("failed", "");
      return;
    }
    if (!call || call.id !== incoming.id) {
      // Caller hung up while the permission prompt was open.
      stream.getTracks().forEach((track) => track.stop());
      accepting = false;
      return;
    }
    const pc = createPeerConnection();
    attachLocal(stream, incoming.kind);
    showOverlay(incoming.peer, labels.connecting, "active");
    try {
      await pc.setRemoteDescription(incoming.offer);
      await flushCandidates();
      const { data: signals } = await supabase
        .from(TABLES.directCallSignals)
        .select("sender_id,kind,payload")
        .eq("call_id", incoming.id)
        .neq("sender_id", session.user.id)
        .order("id", { ascending: true });
      for (const signal of signals || []) await handleSignal(signal);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const { error } = await updateCallStatus("accepted", {
        answer: { type: answer.type, sdp: answer.sdp },
      });
      if (error) throw error;
      call = { ...incoming, status: "accepted" };
      accepting = false;
      armConnectTimeout();
    } catch (error) {
      console.error("Call could not be answered.", error);
      await finishCall("failed", labels.failed);
    }
  };

  const handleCallRow = async (row) => {
    if (!row) return;
    const mine = row.caller_id === session.user.id;
    if (!call) {
      // Incoming ringing call for me.
      if (!mine && row.callee_id === session.user.id && row.status === "ringing") {
        if (!enabled) {
          await supabase.from(TABLES.directCalls).update({ status: "declined" }).eq("id", row.id);
          return;
        }
        // user_profiles is own-row-only under RLS, so the caller can
        // never be read from it. The conversation list already carries
        // the peer @username/avatar; fall back to that same RPC when
        // the list has not loaded the conversation yet.
        let peer = resolvePeer?.(row) || null;
        if (!peer?.username) {
          const { data } = await supabase.rpc(RPCS.listDirectConversations);
          peer = data?.find((item) => item.conversation_id === row.conversation_id)
            || data?.find((item) => item.peer_id === row.caller_id)
            || peer;
        }
        call = { ...row, peer: peer || {} };
        showOverlay(call.peer, row.kind === "video" ? labels.incomingVideo : labels.incomingVoice, "incoming");
        startRingtone();
        syncButtons();
        ringTimer = window.setTimeout(() => {
          if (call?.id === row.id && call.status === "ringing") teardown(labels.noAnswer);
        }, CALLS.ringTimeoutMs);
      }
      return;
    }
    if (row.id !== call.id) {
      // Another call ringing me while busy: decline it.
      if (!mine && row.callee_id === session.user.id && row.status === "ringing") {
        await supabase.from(TABLES.directCalls).update({ status: "declined" }).eq("id", row.id);
      }
      return;
    }
    if (row.status === "accepted" && mine && call.status === "ringing") {
      call = { ...call, ...row, peer: call.peer };
      if (ringTimer) window.clearTimeout(ringTimer);
      ringTimer = null;
      els.state.textContent = labels.connecting;
      els.end.textContent = labels.end;
      try {
        await peerConnection.setRemoteDescription(row.answer);
        await flushCandidates();
        const { data: signals } = await supabase
          .from(TABLES.directCallSignals)
          .select("sender_id,kind,payload")
          .eq("call_id", row.id)
          .neq("sender_id", session.user.id)
          .order("id", { ascending: true });
        for (const signal of signals || []) await handleSignal(signal);
        armConnectTimeout();
      } catch (error) {
        console.error("Call answer could not be applied.", error);
        await finishCall("failed", labels.failed);
      }
      return;
    }
    if (["declined", "cancelled", "missed", "ended", "failed"].includes(row.status)) {
      const message = row.status === "declined" ? labels.declined
        : row.status === "failed" ? labels.failed
        : row.status === "missed" ? labels.noAnswer
        : labels.ended;
      teardown(message);
    }
  };

  voiceButton?.addEventListener("click", () => void startCall("voice"));
  videoButton?.addEventListener("click", () => void startCall("video"));
  els.accept.addEventListener("click", () => void acceptCall());
  els.decline.addEventListener("click", () => void finishCall("declined", ""));
  els.end.addEventListener("click", () => void finishCall("ended", labels.ended));
  els.mute.addEventListener("click", () => {
    const track = localStream?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    els.mute.textContent = track.enabled ? labels.mute : labels.unmute;
    els.mute.setAttribute("aria-pressed", String(!track.enabled));
  });
  els.camera.addEventListener("click", () => {
    const track = localStream?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    els.camera.textContent = track.enabled ? labels.cameraOff : labels.cameraOn;
    els.camera.setAttribute("aria-pressed", String(!track.enabled));
    els.localVideo.hidden = !track.enabled;
    if (call?.id) void sendFeatureSignal({ feature: "camera", enabled: track.enabled });
  });


  const replaceVideoTrack = async (track) => {
    const sender = peerConnection?.getSenders().find((item) => item.track?.kind === "video");
    if (!sender || !track) return false;
    await sender.replaceTrack(track);
    const old = localStream?.getVideoTracks()[0];
    if (old && old !== track) localStream.removeTrack(old);
    if (localStream && !localStream.getVideoTracks().includes(track)) localStream.addTrack(track);
    els.localVideo.srcObject = localStream;
    els.localVideo.hidden = !track.enabled;
    return true;
  };
  els.flip.addEventListener("click", async () => {
    if (!call || call.kind !== "video" || screenStream) return;
    const nextFacing = facingMode === "user" ? "environment" : "user";
    els.flip.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { ...CALLS.media.video, facingMode: { exact: nextFacing } },
      });
      const track = stream.getVideoTracks()[0];
      const wasEnabled = localStream?.getVideoTracks()[0]?.enabled !== false;
      track.enabled = wasEnabled;
      const old = localStream?.getVideoTracks()[0];
      if (!await replaceVideoTrack(track)) throw new Error(labels.failed);
      old?.stop();
      facingMode = nextFacing;
      els.localVideo.classList.toggle("is-mirrored", facingMode === "user");
    } catch (error) {
      if (error?.name === "OverconstrainedError" || error?.name === "NotFoundError") {
        canFlipCamera = false;
        syncFlipVisibility();
      }
      setStatus(error?.message || labels.noDevice);
    } finally { els.flip.disabled = false; }
  });
  els.speaker.addEventListener("click", async () => {
    if (typeof els.remoteAudio.setSinkId !== "function") return;
    els.speaker.disabled = true;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices.filter((device) => device.kind === "audiooutput");
      const speaker = outputs.find((device) => /speaker/i.test(device.label));
      const target = speakerOn ? "" : (speaker?.deviceId || outputs[0]?.deviceId || "");
      await els.remoteAudio.setSinkId(target);
      await els.remoteVideo.setSinkId?.(target).catch(() => {});
      speakerOn = !speakerOn;
      els.speaker.textContent = speakerOn ? labels.earpiece : labels.speaker;
      els.speaker.setAttribute("aria-pressed", String(speakerOn));
    } catch { setStatus(labels.unsupported); }
    finally { els.speaker.disabled = false; }
  });
  const stopScreenShare = async () => {
    if (!screenStream) return;
    const shared = screenStream;
    screenStream = null;
    shared.getTracks().forEach((track) => track.stop());
    if (cameraTrackBeforeShare && call) {
      await replaceVideoTrack(cameraTrackBeforeShare).catch(() => {});
      els.localVideo.classList.toggle("is-mirrored", facingMode === "user");
    }
    cameraTrackBeforeShare = null;
    els.share.textContent = labels.shareScreen;
    els.share.setAttribute("aria-pressed", "false");
    syncFlipVisibility();
  };
  els.share.addEventListener("click", async () => {
    if (!call || call.kind !== "video" || !features.screenShare) return;
    if (screenStream) { await stopScreenShare(); return; }
    els.share.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      cameraTrackBeforeShare = localStream?.getVideoTracks()[0] || null;
      if (!await replaceVideoTrack(track)) throw new Error(labels.screenShareFailed);
      screenStream = stream;
      els.localVideo.classList.remove("is-mirrored");
      els.localVideo.hidden = false;
      els.share.textContent = labels.stopSharing;
      els.share.setAttribute("aria-pressed", "true");
      syncFlipVisibility();
      track.addEventListener("ended", () => void stopScreenShare(), { once: true });
      // Admin usage stat only; no screen content ever touches the server.
      void sendFeatureSignal({ feature: "screen_share" });
    } catch (error) {
      cameraTrackBeforeShare = null;
      if (error?.name !== "NotAllowedError") setStatus(labels.screenShareFailed);
    } finally { els.share.disabled = false; }
  });
  els.minimise.addEventListener("click", () => {
    const minimised = overlay.classList.toggle("is-minimised");
    els.minimise.textContent = minimised ? labels.expand : labels.minimise;
    els.minimise.setAttribute("aria-pressed", String(minimised));
  });
  // Adaptive video size: card + remote frame follow the actual remote
  // track aspect (portrait phone vs landscape desktop/screen share).
  const syncVideoAspect = () => {
    const width = els.remoteVideo.videoWidth;
    const height = els.remoteVideo.videoHeight;
    if (!width || !height) return;
    overlay.style.setProperty("--call-video-ratio", `${width} / ${height}`);
    overlay.style.setProperty("--call-video-ratio-value", String(width / height));
    overlay.classList.toggle("is-portrait-video", height > width);
    overlay.classList.toggle("is-landscape-video", width >= height);
  };
  els.remoteVideo.addEventListener("loadedmetadata", syncVideoAspect);
  els.remoteVideo.addEventListener("resize", syncVideoAspect);

  const channel = supabase
    .channel(`${CHANNELS.directCallsLive}:${session.user.id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.directCalls }, ({ new: row }) => void handleCallRow(row))
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.directCalls }, ({ new: row }) => void handleCallRow(row))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.directCallSignals }, ({ new: signal }) => {
      if (call && signal.call_id === call.id && signal.sender_id !== session.user.id) {
        void handleSignal(signal);
      }
    })
    .subscribe((channelStatus) => {
      if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
        console.error(`Call signaling is unavailable (${channelStatus}).`);
      }
    });

  // Admin feature switches (calls / screen share / ringtone), read on
  // every page so a disabled feature never rings anywhere.
  void (async () => {
    const { data } = await supabase.from(TABLES.siteSettings).select("key,value").in("key", [
      SITE_SETTING_KEYS.privateMessagesEnabled,
      SITE_SETTING_KEYS.privateMessageCallsEnabled,
      SITE_SETTING_KEYS.privateMessageCallScreenShareEnabled,
      SITE_SETTING_KEYS.privateMessageCallRingtoneEnabled,
      SITE_SETTING_KEYS.privateMessageCallTurnEnabled,
    ]);
    const settings = Object.fromEntries((data || []).map((row) => [row.key, row.value]));
    if (settings[SITE_SETTING_KEYS.privateMessagesEnabled] === "false"
      || settings[SITE_SETTING_KEYS.privateMessageCallsEnabled] === "false") enabled = false;
    features.screenShare = settings[SITE_SETTING_KEYS.privateMessageCallScreenShareEnabled] !== "false";
    features.ringtone = settings[SITE_SETTING_KEYS.privateMessageCallRingtoneEnabled] !== "false";
    features.turnRelay = settings[SITE_SETTING_KEYS.privateMessageCallTurnEnabled] !== "false";
    if (!features.ringtone) stopRingtone();
    syncButtons();
  })();

  // A call that started ringing before this page finished loading.
  void (async () => {
    const { data } = await supabase
      .from(TABLES.directCalls)
      .select("id,conversation_id,caller_id,callee_id,kind,status,offer,answer,created_at")
      .eq("callee_id", session.user.id)
      .eq("status", "ringing")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) await handleCallRow(data);
  })();

  window.addEventListener("pagehide", () => {
    if (call) {
      // Best effort: mark the call over so the other side is not
      // left ringing/in-call when this tab goes away.
      const status = call.status === "ringing"
        ? (call.caller_id === session.user.id ? "cancelled" : "declined")
        : "ended";
      void supabase.from(TABLES.directCalls).update({ status }).eq("id", call.id);
    }
    cleanupMedia();
    void supabase.removeChannel(channel);
  }, { once: true });

  syncButtons();
  const api = {
    setConversation(next) {
      conversation = next || null;
      syncButtons();
    },
    setEnabled(next) {
      enabled = next !== false;
      syncButtons();
    },
  };
  return {
    userId: session.user.id,
    api,
    attach(next) {
      if (next.statusEl) statusEl = next.statusEl;
      if (next.resolvePeer) resolvePeer = next.resolvePeer;
      syncButtons();
    },
  };
}
