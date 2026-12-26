import { TABLES, CHANNELS, CALLS, RPCS, SITE_SETTING_KEYS } from "./config.js";
import { getInitials, identityLabel, isSafeAvatarUrl } from "./profile-utils.js?v=20261226-grouptripsearchgroupplanstatus725";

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
    <p id="callCaptionLine" class="call-caption-line" aria-live="polite" hidden></p>
    <div id="callGroupGrid" class="call-group-grid" hidden></div>
    <div id="callInvitePanel" class="call-invite-panel" hidden>
      <h3 id="callInviteTitle"></h3>
      <form id="callInviteSearch" class="call-invite-search">
        <input id="callInviteUsername" type="search" autocomplete="off">
        <button id="callInviteAdd" type="submit"></button>
      </form>
      <div id="callInviteList" class="call-invite-list"></div>
      <p id="callInviteStatus" class="call-invite-status" role="status"></p>
      <div class="call-invite-actions">
        <button id="callInviteCancel" type="button"></button>
        <button id="callInviteConfirm" type="button" class="call-accept"></button>
      </div>
    </div>
    <video id="callLocalVideo" class="call-local-video is-mirrored" autoplay playsinline muted hidden></video>
    <div class="call-controls">
      <button id="callMute" type="button" aria-pressed="false"></button>
      <button id="callCamera" type="button" aria-pressed="false"></button>
      <button id="callFlip" type="button"></button>
      <button id="callSpeaker" type="button" aria-pressed="false"></button>
      <button id="callShare" type="button" aria-pressed="false"></button>
      <button id="callCaptions" type="button" aria-pressed="false"></button>
      <button id="callMinimise" type="button" aria-pressed="false"></button>
      <button id="callAddPeople" type="button"></button>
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
  const groupVoiceButton = document.querySelector("#groupVoiceCall");
  const groupVideoButton = document.querySelector("#groupVideoCall");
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
    addPeople: overlay.querySelector("#callAddPeople"),
    groupGrid: overlay.querySelector("#callGroupGrid"),
    invitePanel: overlay.querySelector("#callInvitePanel"),
    inviteTitle: overlay.querySelector("#callInviteTitle"),
    inviteSearch: overlay.querySelector("#callInviteSearch"),
    inviteUsername: overlay.querySelector("#callInviteUsername"),
    inviteAdd: overlay.querySelector("#callInviteAdd"),
    inviteList: overlay.querySelector("#callInviteList"),
    inviteStatus: overlay.querySelector("#callInviteStatus"),
    inviteCancel: overlay.querySelector("#callInviteCancel"),
    inviteConfirm: overlay.querySelector("#callInviteConfirm"),
    quality: overlay.querySelector("#callQuality"),
    captions: overlay.querySelector("#callCaptions"),
    captionLine: overlay.querySelector("#callCaptionLine"),
    cameraState: overlay.querySelector("#callCameraState"),
  };
  const labels = CALLS.labels;
  let enabled = true;
  let conversation = null;
  let call = null; // active direct_calls row (ringing or accepted)
  let group = null; // active group call + participant/peer maps
  let invitePicker = null;
  let peerConnection = null;
  let localStream = null;
  let remoteStream = null;
  let remoteCameraOff = false;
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
  // Live captions: recognition runs on this device only for the
  // person who turned captions on; the text is broadcast live to the
  // call and never stored. Everyone in the call can read captions.
  let captionsOn = false;
  let captionRecognition = null;
  let captionChannel = null;
  let captionChannelKey = null;
  let captionClearTimer = null;
  let captionRestartTimer = null;
  let captionBroadcastTimer = null;
  let pendingCaption = null;
  let ownUsername = null;

  // Single-label identity: the call overlay shows @username, never the
  // display name. Username is auto-assigned to everyone, so the generic
  // fallback only covers a profile that has not loaded at all.
  const peerName = (peer) => identityLabel(peer);
  const setStatus = (text) => { if (statusEl) statusEl.textContent = text; };

  const syncButtons = () => {
    const ready = enabled && Boolean(conversation?.peer_id) && !call && !group;
    if (voiceButton) { voiceButton.disabled = !ready; voiceButton.hidden = !enabled; }
    if (videoButton) { videoButton.disabled = !ready; videoButton.hidden = !enabled; }
    const groupReady = ready && features.groupCalls;
    if (groupVoiceButton) { groupVoiceButton.disabled = !groupReady; groupVoiceButton.hidden = !enabled || !features.groupCalls; }
    if (groupVideoButton) { groupVideoButton.disabled = !groupReady; groupVideoButton.hidden = !enabled || !features.groupCalls; }
  };

  // Flip camera is a phone thing: show it only on a touch device
  // that really has a front/rear pair. A laptop webcam has no rear
  // camera, so the button never appears there.
  const syncFlipVisibility = () => {
    els.flip.hidden = !canFlipCamera || overlayMode === "incoming"
      || (call?.kind || group?.row?.kind) !== "video" || Boolean(screenStream);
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

  // The invite picker temporarily hides the direct-call video elements.
  // Closing it must restore them from the live tracks: opening/cancelling
  // Add people never stops or replaces either stream, so visibility and
  // playback are re-derived here instead of trusting the picker state.
  const restoreDirectCallVideo = () => {
    if (group || call?.kind !== "video") return;
    const localTrack = localStream?.getVideoTracks()[0] || null;
    if (localStream && els.localVideo.srcObject !== localStream) {
      els.localVideo.srcObject = localStream;
    }
    els.localVideo.classList.toggle("is-mirrored", facingMode === "user" && !screenStream);
    els.localVideo.hidden = !localTrack?.enabled;

    const remoteTrack = remoteStream?.getVideoTracks()[0] || null;
    if (remoteStream) {
      if (els.remoteVideo.srcObject !== remoteStream) els.remoteVideo.srcObject = remoteStream;
      if (els.remoteAudio.srcObject !== remoteStream) els.remoteAudio.srcObject = remoteStream;
    }
    const cameraOff = remoteCameraOff || Boolean(remoteTrack && (remoteTrack.muted || !remoteTrack.enabled));
    const showRemote = Boolean(remoteTrack && !cameraOff);
    els.remoteVideo.hidden = !showRemote;
    els.avatar.hidden = showRemote;
    els.cameraState.textContent = labels.cameraOffState;
    els.cameraState.hidden = !cameraOff;

    // Mobile browsers can pause a video while it is display:none. Replay
    // after the overlay is visible again; tracks themselves are untouched.
    window.requestAnimationFrame(() => {
      if (!els.localVideo.hidden) void els.localVideo.play().catch(() => {});
      if (!els.remoteVideo.hidden) void els.remoteVideo.play().catch(() => {});
      if (remoteStream) void els.remoteAudio.play().catch(() => {});
    });
  };


  const captionCallKey = () => (group?.row?.id ? `group:${group.row.id}` : (call?.id ? `direct:${call.id}` : null));
  const captionsSupported = () => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  const syncCaptionsButton = (incoming) => {
    els.captions.hidden = incoming || !features.captions;
    els.captions.textContent = labels.captions;
    els.captions.setAttribute("aria-pressed", String(captionsOn));
    els.captions.classList.toggle("is-on", captionsOn);
  };
  const showCaptionLine = (text) => {
    if (captionClearTimer) window.clearTimeout(captionClearTimer);
    els.captionLine.textContent = text;
    els.captionLine.hidden = !text;
    if (text) {
      captionClearTimer = window.setTimeout(() => {
        els.captionLine.textContent = "";
        els.captionLine.hidden = true;
        captionClearTimer = null;
      }, CALLS.captions.clearAfterMs);
    }
  };
  const ensureCaptionChannel = () => {
    const key = captionCallKey();
    if (!features.captions || !key) return;
    if (captionChannel && captionChannelKey === key) return;
    if (captionChannel) void supabase.removeChannel(captionChannel);
    captionChannelKey = key;
    captionChannel = supabase
      .channel(`${CHANNELS.callCaptionsLive}:${key}`)
      .on("broadcast", { event: "caption" }, ({ payload }) => {
        if (!payload || payload.userId === session.user.id) return;
        const text = String(payload.text || "").trim().slice(0, CALLS.captions.maxChars);
        if (!text) return;
        const who = identityLabel({ username: payload.username }, "");
        showCaptionLine(who ? `${who}: ${text}` : text);
      })
      .subscribe();
  };
  const broadcastCaption = (text) => {
    pendingCaption = text;
    if (captionBroadcastTimer) return;
    const send = () => {
      captionBroadcastTimer = null;
      if (!pendingCaption || !captionChannel) return;
      const outgoing = pendingCaption;
      pendingCaption = null;
      void captionChannel.send({
        type: "broadcast",
        event: "caption",
        payload: { userId: session.user.id, username: ownUsername, text: outgoing },
      }).catch(() => {});
    };
    captionBroadcastTimer = window.setTimeout(send, CALLS.captions.broadcastThrottleMs);
  };
  const loadOwnUsername = async () => {
    if (ownUsername) return;
    ownUsername = group?.participants.get(session.user.id)?.username
      || session.user.user_metadata?.username || null;
    if (ownUsername) return;
    const { data } = await supabase.from(TABLES.userProfiles)
      .select("username").eq("id", session.user.id).maybeSingle();
    ownUsername = data?.username || null;
  };
  const stopCaptionRecognition = () => {
    if (captionRestartTimer) window.clearTimeout(captionRestartTimer);
    captionRestartTimer = null;
    const recognition = captionRecognition;
    captionRecognition = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try { recognition.stop(); } catch { /* already stopped */ }
    }
  };
  const startCaptionRecognition = () => {
    if (!captionsOn || !features.captions || captionRecognition) return;
    if (localStream?.getAudioTracks()[0]?.enabled === false) return; // muted: never transcribe
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return;
    const recognition = new Recognition();
    captionRecognition = recognition;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || "en-IN";
    recognition.onresult = (event) => {
      if (!captionsOn || localStream?.getAudioTracks()[0]?.enabled === false) return;
      let text = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        text += event.results[index][0]?.transcript || "";
      }
      text = text.trim().slice(0, CALLS.captions.maxChars);
      if (!text) return;
      const who = identityLabel({ username: ownUsername }, "");
      showCaptionLine(who ? `${who}: ${text}` : text);
      broadcastCaption(text);
    };
    recognition.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        captionsOn = false;
        stopCaptionRecognition();
        syncCaptionsButton(overlayMode === "incoming");
        showCaptionLine(labels.captionsBlocked);
      } else if (event.error === "audio-capture" || event.error === "network") {
        captionsOn = false;
        stopCaptionRecognition();
        syncCaptionsButton(overlayMode === "incoming");
        showCaptionLine(labels.captionsFailed);
      }
      // no-speech / aborted: onend restarts while captions stay on.
    };
    recognition.onend = () => {
      if (captionRecognition === recognition) captionRecognition = null;
      if (!captionsOn || !(call || group)) return;
      if (captionRestartTimer) window.clearTimeout(captionRestartTimer);
      captionRestartTimer = window.setTimeout(startCaptionRecognition, CALLS.captions.restartDelayMs);
    };
    try { recognition.start(); } catch { captionRecognition = null; }
  };
  const stopCaptions = () => {
    captionsOn = false;
    stopCaptionRecognition();
    if (captionBroadcastTimer) window.clearTimeout(captionBroadcastTimer);
    captionBroadcastTimer = null;
    pendingCaption = null;
    if (captionChannel) void supabase.removeChannel(captionChannel);
    captionChannel = null;
    captionChannelKey = null;
    showCaptionLine("");
    syncCaptionsButton(true);
  };

  const showOverlay = (peer, stateText, mode) => {
    overlayMode = mode;
    overlay.classList.remove("is-group-call", "is-invite-picker");
    els.groupGrid.hidden = true;
    els.invitePanel.hidden = true;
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
    els.addPeople.hidden = mode !== "active" || !features.groupCalls || Boolean(group);
    syncCaptionsButton(mode === "incoming");
    if (mode !== "incoming") ensureCaptionChannel();
    els.addPeople.textContent = labels.addPeople;
    els.quality.hidden = mode !== "active";
    els.mute.textContent = localStream?.getAudioTracks()[0]?.enabled === false ? labels.unmute : labels.mute;
    els.camera.textContent = localStream?.getVideoTracks()[0]?.enabled === false ? labels.cameraOn : labels.cameraOff;
    els.flip.textContent = labels.flipCamera;
    els.share.textContent = screenStream ? labels.stopSharing : labels.shareScreen;
    els.speaker.textContent = speakerOn ? labels.earpiece : labels.speaker;
    els.minimise.textContent = overlay.classList.contains("is-minimised") ? labels.expand : labels.minimise;
    els.accept.textContent = labels.accept;
    els.decline.textContent = labels.decline;
    restoreDirectCallVideo();
    overlay.hidden = false;
  };

  const setRemoteCameraOff = (off) => {
    remoteCameraOff = Boolean(off);
    if (call?.kind !== "video" || invitePicker) return;
    els.cameraState.textContent = labels.cameraOffState;
    els.cameraState.hidden = !off;
    els.avatar.hidden = !off;
    els.remoteVideo.hidden = off;
  };
  const hideOverlay = () => {
    overlay.hidden = true;
    overlayMode = null;
    overlay.classList.remove("is-minimised", "is-video-call", "is-portrait-video", "is-landscape-video", "is-group-call", "is-invite-picker");
    els.groupGrid.hidden = true;
    els.invitePanel.hidden = true;
    els.quality.hidden = true;
    els.cameraState.hidden = true;
    showCaptionLine("");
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
    const connections = [
      ...(peerConnection ? [peerConnection] : []),
      ...(group ? [...group.peers.values()].map((peer) => peer.pc) : []),
    ];
    if (!connections.length || !startedAt) return;
    try {
      let rtt = null; let lost = 0; let received = 0;
      for (const connection of connections) {
      const stats = await connection.getStats();
      stats.forEach((report) => {
        if (report.type === "candidate-pair" && report.state === "succeeded" && report.currentRoundTripTime != null) {
          rtt = report.currentRoundTripTime * 1000;
        }
        if (report.type === "inbound-rtp") {
          lost += report.packetsLost || 0;
          received += report.packetsReceived || 0;
        }
      });
      }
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

  const cleanupGroupPeers = () => {
    if (!group) return;
    if (group.ringTimer) window.clearTimeout(group.ringTimer);
    if (group.expiryTimer) window.clearTimeout(group.expiryTimer);
    group.peers.forEach((peer) => {
      if (peer.watchdogTimer) window.clearTimeout(peer.watchdogTimer);
      if (peer.restartTimer) window.clearTimeout(peer.restartTimer);
      peer.pc.onicecandidate = null;
      peer.pc.ontrack = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.oniceconnectionstatechange = null;
      peer.pc.close();
      if (peer.tileVideo) peer.tileVideo.srcObject = null;
    });
    group.peers.clear();
    els.groupGrid.replaceChildren();
  };

  const cleanupMedia = ({ preserveLocal = false, preserveGroup = false } = {}) => {
    stopCaptions();
    if (ringTimer) window.clearTimeout(ringTimer);
    if (connectTimer) window.clearTimeout(connectTimer);
    if (iceRestartTimer) window.clearTimeout(iceRestartTimer);
    if (!preserveGroup) {
      if (durationTimer) window.clearInterval(durationTimer);
      if (qualityTimer) window.clearInterval(qualityTimer);
      durationTimer = qualityTimer = null;
      startedAt = null;
    }
    ringTimer = connectTimer = iceRestartTimer = null;
    iceRestartAttempts = 0;
    iceRestartInFlight = false;
    awaitingRestartRemote = false;
    lastIceRestartAt = 0;
    stopRingtone();
    if (!preserveLocal) {
      screenStream?.getTracks().forEach((track) => track.stop());
      screenStream = null;
      cameraTrackBeforeShare = null;
    }
    lastQuality = null;
    pendingCandidates = [];
    outgoingCandidates = [];
    if (!preserveLocal) {
      localStream?.getTracks().forEach((track) => track.stop());
      localStream = null;
    }
    remoteStream = null;
    remoteCameraOff = false;
    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.onconnectionstatechange = null;
      peerConnection.oniceconnectionstatechange = null;
      peerConnection.close();
      peerConnection = null;
    }
    els.remoteVideo.srcObject = null;
    if (!preserveLocal) els.localVideo.srcObject = null;
    els.remoteAudio.srcObject = null;
    if (!preserveGroup) {
      cleanupGroupPeers();
      group = null;
      invitePicker = null;
    }
  };

  // Local teardown only; the DB status write happens in finishCall /
  // the realtime handler so both sides converge on one final state.
  const teardown = (message) => {
    cleanupMedia();
    call = null;
    group = null;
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
    remoteCameraOff = false;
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
      if (call?.kind === "video" && !invitePicker) restoreDirectCallVideo();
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
    if (peerConnection) stream.getTracks().forEach((track) => peerConnection.addTrack(track, stream));
    if (group) {
      group.peers.forEach((peer) => {
        stream.getTracks().forEach((track) => {
          if (!peer.pc.getSenders().some((sender) => sender.track === track)) peer.pc.addTrack(track, stream);
        });
      });
      renderGroupGrid();
    }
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
    if (!enabled || !conversation?.peer_id || call || group) return;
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
    if (group && row.id === group.convertingDirectCallId
      && ["declined", "cancelled", "missed", "ended", "failed"].includes(row.status)) {
      // The direct leg ending is expected during conversion; the
      // group overlay and local media must stay up.
      if (call?.id === row.id) {
        call = null;
        if (peerConnection) {
          peerConnection.onicecandidate = null;
          peerConnection.ontrack = null;
          peerConnection.onconnectionstatechange = null;
          peerConnection.oniceconnectionstatechange = null;
          peerConnection.close();
          peerConnection = null;
        }
        remoteStream = null;
        els.remoteVideo.srcObject = null;
        els.remoteAudio.srcObject = null;
      }
      syncGroupOverlay();
      return;
    }
    if (group && !mine && row.callee_id === session.user.id && row.status === "ringing") {
      await supabase.from(TABLES.directCalls).update({ status: "declined" }).eq("id", row.id);
      return;
    }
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
        invitePicker = null;
        els.invitePanel.hidden = true;
        overlay.classList.remove("is-invite-picker");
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
      overlayMode = "active";
      els.state.textContent = labels.connecting;
      els.end.textContent = labels.end;
      els.addPeople.hidden = !features.groupCalls;
      els.addPeople.textContent = labels.addPeople;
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
      // Conversion race: the host may end the direct leg before the
      // group participant event reaches this page. If an accepted
      // group invite from the same peer/conversation exists, move
      // into the group instead of tearing local media down.
      if (row.status === "ended" && call.status === "accepted" && !group) {
        const { data: myParticipants } = await supabase
          .from(TABLES.groupCallParticipants)
          .select("group_call_id,user_id,status,created_at,updated_at")
          .eq("user_id", session.user.id)
          .eq("status", "accepted")
          .order("updated_at", { ascending: false });
        for (const participant of myParticipants || []) {
          const { data: groupRow } = await supabase
            .from(TABLES.groupCalls).select("*").eq("id", participant.group_call_id).maybeSingle();
          if (groupRow && groupRow.origin_conversation_id === call.conversation_id
            && groupRow.host_id === call.peer?.peer_id
            && ["ringing", "active"].includes(groupRow.status)) {
            await handleIncomingGroup(participant);
            if (group) {
              group.convertingDirectCallId = row.id;
              call = null;
              if (peerConnection) {
                peerConnection.onicecandidate = null;
                peerConnection.ontrack = null;
                peerConnection.onconnectionstatechange = null;
                peerConnection.oniceconnectionstatechange = null;
                peerConnection.close();
                peerConnection = null;
              }
              remoteStream = null;
              els.remoteVideo.srcObject = null;
              els.remoteAudio.srcObject = null;
              syncGroupOverlay();
              return;
            }
          }
        }
      }
      const message = row.status === "declined" ? labels.declined
        : row.status === "failed" ? labels.failed
        : row.status === "missed" ? labels.noAnswer
        : labels.ended;
      teardown(message);
    }
  };

  // --- Group calls (mesh, up to CALLS.group.maxParticipants) ---
  // Every accepted participant connects directly to every other
  // accepted participant. The lower user id offers to the higher one,
  // so pairs never glare. Supabase rows carry only recipient-specific
  // offer/answer/candidate/feature signals; media stays peer-to-peer.
  const activeKind = () => group?.row?.kind || call?.kind || null;
  const groupLiveParticipants = () => group
    ? [...group.participants.values()].filter((person) => ["ringing", "accepted"].includes(person.status))
    : [];
  const groupAcceptedParticipants = () => group
    ? [...group.participants.values()].filter((person) => person.status === "accepted")
    : [];
  const participantStateLabel = (person) => {
    if (person.user_id === session.user.id) return labels.youState;
    if (group?.peers.get(person.user_id)?.failed) return labels.failedState;
    return {
      ringing: labels.ringing,
      accepted: labels.joined,
      declined: labels.declinedState,
      missed: labels.missedState,
      left: labels.leftState,
      failed: labels.failedState,
    }[person.status] || person.status;
  };
  const makeAvatar = (person, className) => {
    const avatar = document.createElement("div");
    avatar.className = className;
    avatar.setAttribute("aria-hidden", "true");
    if (isSafeAvatarUrl(person?.avatar_url)) {
      const image = document.createElement("img");
      image.src = person.avatar_url;
      image.alt = "";
      avatar.append(image);
    } else {
      avatar.textContent = getInitials(null, person?.username);
    }
    return avatar;
  };

  const renderGroupGrid = () => {
    if (!group) return;
    const people = [...group.participants.values()].sort((a, b) => {
      if (a.user_id === session.user.id) return -1;
      if (b.user_id === session.user.id) return 1;
      return String(a.username || a.user_id).localeCompare(String(b.username || b.user_id));
    });
    els.groupGrid.dataset.count = String(Math.max(1, people.length));
    const tiles = people.map((person) => {
      const isSelf = person.user_id === session.user.id;
      const peer = isSelf ? null : group.peers.get(person.user_id);
      let tile = isSelf ? group.localTile : peer?.tile;
      if (!tile) {
        tile = document.createElement("article");
        tile.className = "call-group-tile";
        const video = document.createElement("video");
        video.className = "call-group-tile-video";
        video.autoplay = true;
        video.playsInline = true;
        video.muted = isSelf;
        const audio = document.createElement("audio");
        audio.autoplay = true;
        const avatar = makeAvatar(person, "call-group-tile-avatar");
        const meta = document.createElement("div");
        meta.className = "call-group-tile-meta";
        const name = document.createElement("strong");
        const state = document.createElement("span");
        meta.append(name, state);
        tile.append(video, audio, avatar, meta);
        tile._video = video;
        tile._audio = audio;
        tile._avatar = avatar;
        tile._name = name;
        tile._state = state;
        if (isSelf) group.localTile = tile;
        else if (peer) { peer.tile = tile; peer.tileVideo = video; peer.tileAudio = audio; }
        else tile.dataset.userId = person.user_id;
      }
      if (!isSelf && peer && peer.tile !== tile) {
        peer.tile = tile;
        peer.tileVideo = tile._video;
        peer.tileAudio = tile._audio;
      }
      const stream = isSelf ? localStream : peer?.stream;
      if (tile._video.srcObject !== (stream || null)) tile._video.srcObject = stream || null;
      if (!isSelf && tile._audio.srcObject !== (stream || null)) tile._audio.srcObject = stream || null;
      const cameraOff = isSelf
        ? localStream?.getVideoTracks()[0]?.enabled === false
        : Boolean(peer?.cameraOff);
      const showVideo = group.row.kind === "video" && stream?.getVideoTracks().length && !cameraOff
        && person.status === "accepted";
      tile._video.hidden = !showVideo;
      tile._avatar.hidden = Boolean(showVideo);
      tile._video.classList.toggle("is-mirrored", isSelf && facingMode === "user" && !screenStream);
      tile._name.textContent = isSelf ? labels.you : peerName(person);
      tile._state.textContent = cameraOff && group.row.kind === "video" && person.status === "accepted"
        ? labels.cameraOffState
        : participantStateLabel(person);
      tile.classList.toggle("is-self", isSelf);
      tile.classList.toggle("is-ringing", person.status === "ringing");
      tile.classList.toggle("is-terminal", ["declined", "missed", "left", "failed"].includes(person.status));
      if (showVideo) void tile._video.play().catch(() => {});
      if (!isSelf && stream) void tile._audio.play().catch(() => {});
      return tile;
    });
    els.groupGrid.replaceChildren(...tiles);
  };

  const syncGroupOverlay = () => {
    if (!group) return;
    const incoming = group.myStatus === "ringing";
    overlayMode = incoming ? "incoming" : (groupAcceptedParticipants().length >= 2 ? "active" : "outgoing");
    overlay.classList.add("is-group-call");
    overlay.classList.remove("is-invite-picker", "is-video-call", "is-portrait-video", "is-landscape-video");
    els.groupGrid.hidden = false;
    els.invitePanel.hidden = true;
    els.remoteVideo.hidden = true;
    els.localVideo.hidden = true;
    els.avatar.hidden = true;
    els.cameraState.hidden = true;
    const liveCount = groupLiveParticipants().length;
    els.title.textContent = `${group.row.kind === "video" ? labels.groupVideo : labels.groupVoice} · ${liveCount} ${liveCount === 1 ? labels.groupPerson : labels.groupPeople}`;
    if (incoming) {
      els.state.textContent = group.row.kind === "video" ? labels.incomingGroupVideo : labels.incomingGroupVoice;
    } else if (!startedAt) {
      els.state.textContent = groupAcceptedParticipants().length >= 2 ? labels.connecting : labels.groupWaiting;
    }
    els.accept.hidden = !incoming;
    els.decline.hidden = !incoming;
    els.accept.disabled = false;
    els.decline.disabled = false;
    els.end.hidden = incoming;
    els.end.textContent = labels.leave;
    els.mute.hidden = incoming;
    els.camera.hidden = incoming || group.row.kind !== "video";
    els.share.hidden = incoming || group.row.kind !== "video" || !features.screenShare
      || !navigator.mediaDevices?.getDisplayMedia;
    els.speaker.hidden = incoming || typeof els.remoteAudio.setSinkId !== "function";
    els.minimise.hidden = incoming;
    els.addPeople.hidden = incoming || !features.groupCalls;
    syncCaptionsButton(incoming);
    if (!incoming) ensureCaptionChannel();
    els.addPeople.disabled = liveCount >= CALLS.group.maxParticipants;
    els.addPeople.textContent = labels.addPeople;
    els.quality.hidden = !startedAt;
    els.mute.textContent = localStream?.getAudioTracks()[0]?.enabled === false ? labels.unmute : labels.mute;
    els.camera.textContent = localStream?.getVideoTracks()[0]?.enabled === false ? labels.cameraOn : labels.cameraOff;
    els.flip.textContent = labels.flipCamera;
    els.share.textContent = screenStream ? labels.stopSharing : labels.shareScreen;
    els.speaker.textContent = speakerOn ? labels.earpiece : labels.speaker;
    els.minimise.textContent = overlay.classList.contains("is-minimised") ? labels.expand : labels.minimise;
    els.accept.textContent = labels.accept;
    els.decline.textContent = labels.decline;
    syncFlipVisibility();
    renderGroupGrid();
    overlay.hidden = false;
    syncButtons();
  };

  const startGroupDuration = () => {
    if (!group || startedAt || group.myStatus !== "accepted") return;
    if (groupAcceptedParticipants().length < 2 && !group.row.started_at) return;
    startedAt = group.row.started_at ? Date.parse(group.row.started_at) : Date.now();
    if (!Number.isFinite(startedAt) || startedAt > Date.now()) startedAt = Date.now();
    tickDuration();
    if (durationTimer) window.clearInterval(durationTimer);
    durationTimer = window.setInterval(tickDuration, 1000);
    void pollQuality();
    if (qualityTimer) window.clearInterval(qualityTimer);
    qualityTimer = window.setInterval(() => void pollQuality(), CALLS.qualityPollMs);
    els.quality.hidden = false;
  };

  const sendGroupSignal = async (recipientId, kind, payload) => {
    if (!group?.row?.id || recipientId === session.user.id) return;
    const { error } = await supabase.from(TABLES.groupCallSignals).insert({
      group_call_id: group.row.id,
      sender_id: session.user.id,
      recipient_id: recipientId,
      kind,
      payload,
    });
    if (error) console.error("Group call signal could not be sent.", error);
  };
  const sendGroupFeature = async (payload, recipientId = null) => {
    if (!group) return;
    const recipients = recipientId
      ? [recipientId]
      : groupAcceptedParticipants().map((person) => person.user_id).filter((id) => id !== session.user.id);
    await Promise.all(recipients.map((id) => sendGroupSignal(id, "feature", payload)));
  };

  const closeGroupPeer = (userId) => {
    const peer = group?.peers.get(userId);
    if (!peer) return;
    if (peer.watchdogTimer) window.clearTimeout(peer.watchdogTimer);
    if (peer.restartTimer) window.clearTimeout(peer.restartTimer);
    peer.pc.onicecandidate = null;
    peer.pc.ontrack = null;
    peer.pc.onconnectionstatechange = null;
    peer.pc.oniceconnectionstatechange = null;
    peer.pc.close();
    if (peer.tileVideo) peer.tileVideo.srcObject = null;
    if (peer.tileAudio) peer.tileAudio.srcObject = null;
    group.peers.delete(userId);
  };

  const groupPeerFailed = (userId) => {
    const peer = group?.peers.get(userId);
    if (!peer) return;
    peer.failed = true;
    renderGroupGrid();
    const acceptedOthers = groupAcceptedParticipants().filter((person) => person.user_id !== session.user.id);
    if (acceptedOthers.length <= 1) {
      void leaveGroupCall("failed", labels.failed);
    } else {
      setStatus(labels.failed);
    }
  };
  const doGroupIceRestart = async (userId) => {
    const peer = group?.peers.get(userId);
    if (!peer || peer.failed || peer.pc.connectionState === "connected") return;
    if (peer.restartAttempts >= CALLS.iceRestartMaxAttempts) { groupPeerFailed(userId); return; }
    peer.restartAttempts += 1;
    peer.awaitingRemote = true;
    try {
      const offer = await peer.pc.createOffer({ iceRestart: true });
      await peer.pc.setLocalDescription(offer);
      await sendGroupSignal(userId, "feature", {
        feature: "ice-restart-offer",
        offer: { type: offer.type, sdp: offer.sdp },
      });
    } catch (error) {
      console.error("Group call ICE restart could not be offered.", error);
      peer.awaitingRemote = false;
    }
  };
  const requestGroupIceRestart = (userId) => {
    const peer = group?.peers.get(userId);
    if (!peer || peer.failed || peer.pc.connectionState === "connected") return;
    if (Date.now() - peer.lastRestartAt < CALLS.iceRestartGraceMs) return;
    peer.lastRestartAt = Date.now();
    if (session.user.id < userId) {
      void doGroupIceRestart(userId);
    } else if (peer.restartAttempts < CALLS.iceRestartMaxAttempts) {
      peer.restartAttempts += 1;
      void sendGroupSignal(userId, "feature", { feature: "ice-restart-request" });
    } else {
      groupPeerFailed(userId);
    }
  };
  const scheduleGroupWatchdog = (userId, delayMs = CALLS.iceRestartAfterMs) => {
    const peer = group?.peers.get(userId);
    if (!peer) return;
    if (peer.watchdogTimer) window.clearTimeout(peer.watchdogTimer);
    peer.watchdogTimer = window.setTimeout(() => {
      const current = group?.peers.get(userId);
      if (!current || current.failed || current.pc.connectionState === "connected") return;
      if (current.restartAttempts >= CALLS.iceRestartMaxAttempts) { groupPeerFailed(userId); return; }
      requestGroupIceRestart(userId);
      scheduleGroupWatchdog(userId);
    }, delayMs);
  };

  const flushGroupCandidates = async (peer) => {
    peer.awaitingRemote = false;
    const queued = peer.pendingCandidates;
    peer.pendingCandidates = [];
    for (const payload of queued) {
      try { await peer.pc.addIceCandidate(payload); }
      catch (error) { console.error("Group call candidate could not be applied.", error); }
    }
  };

  const maybeOfferGroupPeer = async (userId) => {
    const peer = group?.peers.get(userId);
    if (!peer || peer.failed || session.user.id > userId) return;
    if (peer.pc.signalingState !== "stable" || peer.pc.remoteDescription) return;
    try {
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      await sendGroupSignal(userId, "offer", { type: offer.type, sdp: offer.sdp });
    } catch (error) {
      console.error("Group call offer could not be sent.", error);
    }
  };

  const ensureGroupPeer = (userId) => {
    if (!group || userId === session.user.id || group.myStatus !== "accepted") return null;
    const person = group.participants.get(userId);
    if (person?.status !== "accepted") return null;
    let peer = group.peers.get(userId);
    if (peer) return peer;
    const pc = new RTCPeerConnection({
      iceServers: iceServersForCall(),
      iceCandidatePoolSize: CALLS.iceCandidatePoolSize,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    });
    peer = {
      pc,
      stream: new MediaStream(),
      pendingCandidates: [],
      seenSignalIds: new Set(),
      restartAttempts: 0,
      lastRestartAt: 0,
      awaitingRemote: false,
      cameraOff: false,
      failed: false,
      watchdogTimer: null,
      restartTimer: null,
      tile: null,
      tileVideo: null,
      tileAudio: null,
    };
    group.peers.set(userId, peer);
    if (localStream) {
      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) void sendGroupSignal(userId, "candidate", event.candidate.toJSON());
    };
    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => {
        if (!peer.stream.getTracks().includes(track)) peer.stream.addTrack(track);
      });
      if (event.track && !peer.stream.getTracks().includes(event.track)) peer.stream.addTrack(event.track);
      if (event.track?.kind === "video") {
        event.track.addEventListener("mute", () => { peer.cameraOff = true; renderGroupGrid(); });
        event.track.addEventListener("unmute", () => { peer.cameraOff = false; renderGroupGrid(); });
        peer.cameraOff = event.track.muted;
      }
      renderGroupGrid();
    };
    pc.onconnectionstatechange = () => {
      if (!group || group.peers.get(userId) !== peer) return;
      if (pc.connectionState === "connected") {
        if (peer.watchdogTimer) window.clearTimeout(peer.watchdogTimer);
        if (peer.restartTimer) window.clearTimeout(peer.restartTimer);
        peer.restartAttempts = 0;
        peer.awaitingRemote = false;
        peer.failed = false;
        startGroupDuration();
        renderGroupGrid();
      } else if (pc.connectionState === "failed") {
        requestGroupIceRestart(userId);
        scheduleGroupWatchdog(userId);
      } else if (pc.connectionState === "disconnected") {
        if (peer.restartTimer) window.clearTimeout(peer.restartTimer);
        peer.restartTimer = window.setTimeout(() => {
          if (group?.peers.get(userId) === peer && pc.connectionState !== "connected") {
            requestGroupIceRestart(userId);
            scheduleGroupWatchdog(userId);
          }
        }, CALLS.iceRestartGraceMs);
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (group?.peers.get(userId) === peer && pc.iceConnectionState === "failed") {
        requestGroupIceRestart(userId);
        scheduleGroupWatchdog(userId);
      }
    };
    scheduleGroupWatchdog(userId);
    renderGroupGrid();
    void maybeOfferGroupPeer(userId);
    return peer;
  };

  const handleGroupSignal = async (signal) => {
    if (!group || signal.group_call_id !== group.row.id || signal.recipient_id !== session.user.id) return;
    if (group.myStatus !== "accepted") return;
    const peer = ensureGroupPeer(signal.sender_id);
    if (!peer || peer.seenSignalIds.has(signal.id)) return;
    peer.seenSignalIds.add(signal.id);
    try {
      if (signal.kind === "offer") {
        peer.awaitingRemote = true;
        await peer.pc.setRemoteDescription(signal.payload);
        await flushGroupCandidates(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        await sendGroupSignal(signal.sender_id, "answer", { type: answer.type, sdp: answer.sdp });
      } else if (signal.kind === "answer") {
        await peer.pc.setRemoteDescription(signal.payload);
        await flushGroupCandidates(peer);
      } else if (signal.kind === "candidate") {
        if (!peer.pc.remoteDescription || peer.awaitingRemote) peer.pendingCandidates.push(signal.payload);
        else await peer.pc.addIceCandidate(signal.payload);
      } else if (signal.kind === "feature") {
        const payload = signal.payload || {};
        if (payload.feature === "camera") {
          peer.cameraOff = payload.enabled === false;
          renderGroupGrid();
        } else if (payload.feature === "ice-restart-request") {
          if (session.user.id < signal.sender_id) await doGroupIceRestart(signal.sender_id);
        } else if (payload.feature === "ice-restart-offer" && payload.offer) {
          peer.awaitingRemote = true;
          await peer.pc.setRemoteDescription(payload.offer);
          await flushGroupCandidates(peer);
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          await sendGroupSignal(signal.sender_id, "feature", {
            feature: "ice-restart-answer",
            answer: { type: answer.type, sdp: answer.sdp },
          });
        } else if (payload.feature === "ice-restart-answer" && payload.answer) {
          await peer.pc.setRemoteDescription(payload.answer);
          await flushGroupCandidates(peer);
        }
      }
    } catch (error) {
      peer.awaitingRemote = false;
      console.error("Group call signal could not be applied.", error);
    }
  };

  const fetchGroupSignals = async () => {
    if (!group || group.myStatus !== "accepted") return;
    const { data, error } = await supabase
      .from(TABLES.groupCallSignals)
      .select("id,group_call_id,sender_id,recipient_id,kind,payload,created_at")
      .eq("group_call_id", group.row.id)
      .eq("recipient_id", session.user.id)
      .order("id", { ascending: true });
    if (error) { console.error("Group call signals could not be loaded.", error); return; }
    for (const signal of data || []) await handleGroupSignal(signal);
  };

  const scheduleGroupExpiry = () => {
    if (!group || group.myStatus !== "accepted") return;
    if (group.expiryTimer) window.clearTimeout(group.expiryTimer);
    group.expiryTimer = window.setTimeout(async () => {
      if (!group) return;
      await supabase.rpc(RPCS.cleanupGroupCalls);
      await refreshGroupParticipants();
      if (groupLiveParticipants().some((person) => person.status === "ringing")) scheduleGroupExpiry();
    }, CALLS.ringTimeoutMs + 1000);
  };

  const setupGroup = (row, myStatus, participants = []) => {
    group = {
      row,
      myStatus,
      participants: new Map(participants.map((person) => [person.user_id, person])),
      peers: new Map(),
      localTile: null,
      ringTimer: null,
      expiryTimer: null,
      refreshTimer: null,
      convertingDirectCallId: null,
    };
    if (!group.participants.has(session.user.id)) {
      group.participants.set(session.user.id, {
        user_id: session.user.id,
        username: session.user.user_metadata?.username || null,
        display_name: null,
        avatar_url: session.user.user_metadata?.avatar_url || null,
        status: myStatus,
      });
    }
    syncGroupOverlay();
    scheduleGroupExpiry();
    return group;
  };

  const refreshGroupParticipants = async () => {
    if (!group) return;
    const groupId = group.row.id;
    const [{ data: profiles, error }, { data: row }] = await Promise.all([
      supabase.rpc(RPCS.groupCallParticipantProfiles, { p_group_call_id: groupId }),
      supabase.from(TABLES.groupCalls).select("*").eq("id", groupId).maybeSingle(),
    ]);
    if (!group || group.row.id !== groupId) return;
    if (error) { console.error("Group call participants could not be loaded.", error); return; }
    if (row) group.row = row;
    group.participants = new Map((profiles || []).map((person) => [person.user_id, person]));
    const mine = group.participants.get(session.user.id);
    if (mine) group.myStatus = mine.status;
    // Keep tiles stable across refreshes.
    group.peers.forEach((peer, userId) => {
      const person = group.participants.get(userId);
      if (!person || person.status !== "accepted") closeGroupPeer(userId);
    });
    if (group.myStatus === "accepted") {
      groupAcceptedParticipants().forEach((person) => ensureGroupPeer(person.user_id));
      void fetchGroupSignals();
      startGroupDuration();
    }
    if (["cancelled", "ended", "failed"].includes(group.row.status)) {
      teardown(group.row.status === "failed" ? labels.failed : labels.ended);
      return;
    }
    if (["declined", "missed", "left", "failed"].includes(group.myStatus)) {
      teardown(group.myStatus === "failed" ? labels.failed : labels.ended);
      return;
    }
    syncGroupOverlay();
  };
  const scheduleGroupRefresh = () => {
    if (!group || group.refreshTimer) return;
    group.refreshTimer = window.setTimeout(() => {
      if (group) group.refreshTimer = null;
      void refreshGroupParticipants();
    }, 120);
  };

  const teardownGroup = (message) => {
    const convertingId = group?.convertingDirectCallId;
    cleanupMedia();
    call = null;
    group = null;
    invitePicker = null;
    finishing = false;
    accepting = false;
    hideOverlay();
    syncButtons();
    if (message) setStatus(message);
    void convertingId;
  };

  const leaveGroupCall = async (status = "left", message = labels.ended) => {
    if (!group || finishing) return;
    finishing = true;
    const groupId = group.row.id;
    const responseStatus = group.myStatus === "ringing"
      ? (status === "failed" ? "missed" : "declined")
      : status;
    stopRingtone();
    try {
      await supabase.rpc(RPCS.respondGroupCall, {
        p_group_call_id: groupId,
        p_status: responseStatus,
      });
    } catch (error) {
      console.error("Group call could not be left cleanly.", error);
    }
    finishing = false;
    teardownGroup(message);
  };

  const acceptGroupCall = async () => {
    if (!group || accepting || group.myStatus !== "ringing") return;
    accepting = true;
    stopRingtone();
    els.accept.disabled = true;
    els.decline.disabled = true;
    if (group.ringTimer) window.clearTimeout(group.ringTimer);
    const incoming = group;
    let stream;
    try {
      stream = await getMedia(incoming.row.kind);
    } catch (error) {
      setStatus(error?.message || labels.failed);
      accepting = false;
      await leaveGroupCall("failed", "");
      return;
    }
    if (!group || group !== incoming) {
      stream.getTracks().forEach((track) => track.stop());
      accepting = false;
      return;
    }
    try {
      const { data, error } = await supabase.rpc(RPCS.respondGroupCall, {
        p_group_call_id: incoming.row.id,
        p_status: "accepted",
      });
      if (error) throw error;
      if (data?.group_call) group.row = data.group_call;
      group.myStatus = "accepted";
      const mine = group.participants.get(session.user.id);
      if (mine) mine.status = "accepted";
      attachLocal(stream, incoming.row.kind);
      syncGroupOverlay();
      scheduleGroupExpiry();
      await refreshGroupParticipants();
      accepting = false;
    } catch (error) {
      console.error("Group call could not be answered.", error);
      stream.getTracks().forEach((track) => track.stop());
      accepting = false;
      teardownGroup(error?.message?.includes("already in a call") ? labels.busy : labels.failed);
    }
  };

  const handleIncomingGroup = async (participantRow) => {
    if (!participantRow || participantRow.user_id !== session.user.id) return;
    if (group?.row?.id === participantRow.group_call_id) { scheduleGroupRefresh(); return; }
    const { data: row, error } = await supabase
      .from(TABLES.groupCalls)
      .select("*")
      .eq("id", participantRow.group_call_id)
      .maybeSingle();
    if (error || !row || ["cancelled", "ended", "failed"].includes(row.status)) return;
    const converting = participantRow.status === "accepted" && call?.status === "accepted"
      && call.conversation_id === row.origin_conversation_id
      && call.peer?.peer_id === row.host_id;
    if (participantRow.status === "accepted" && !converting) return;
    if (participantRow.status === "ringing" && (call || group || !enabled || !features.groupCalls)) {
      await supabase.rpc(RPCS.respondGroupCall, {
        p_group_call_id: row.id,
        p_status: "declined",
      });
      return;
    }
    setupGroup(row, participantRow.status, []);
    if (converting) {
      group.convertingDirectCallId = call.id;
      if (localStream) attachLocal(localStream, row.kind);
      syncGroupOverlay();
      await refreshGroupParticipants();
      return;
    }
    await refreshGroupParticipants();
    if (!group || group.row.id !== row.id) return;
    syncGroupOverlay();
    startRingtone();
    const invitedAt = Date.parse(participantRow.updated_at || participantRow.created_at || "");
    const remaining = Number.isFinite(invitedAt)
      ? Math.max(0, CALLS.ringTimeoutMs - (Date.now() - invitedAt))
      : CALLS.ringTimeoutMs;
    group.ringTimer = window.setTimeout(() => {
      if (group?.row?.id === row.id && group.myStatus === "ringing") {
        void leaveGroupCall("missed", labels.noAnswer);
      }
    }, remaining);
  };

  const normalizeCandidate = (person) => ({
    user_id: person.user_id || person.peer_id || person.id,
    username: person.username || null,
    display_name: person.display_name || null,
    avatar_url: person.avatar_url || null,
    conversation_id: person.conversation_id || null,
  });

  const renderInvitePicker = () => {
    if (!invitePicker) return;
    overlay.classList.add("is-invite-picker");
    overlay.classList.remove("is-group-call", "is-video-call");
    els.groupGrid.hidden = true;
    els.invitePanel.hidden = false;
    els.remoteVideo.hidden = true;
    els.localVideo.hidden = true;
    els.avatar.hidden = true;
    els.quality.hidden = true;
    els.cameraState.hidden = true;
    els.title.textContent = invitePicker.mode === "invite" ? labels.invitePeople : labels.choosePeople;
    const selectedCount = invitePicker.selected.size;
    const capacity = invitePicker.mode === "invite"
      ? CALLS.group.maxParticipants - groupLiveParticipants().length
      : CALLS.group.maxParticipants - 1;
    els.state.textContent = `${selectedCount} / ${capacity} ${labels.groupPeople}`;
    els.inviteTitle.textContent = invitePicker.kind === "video" ? labels.groupVideo : labels.groupVoice;
    els.inviteUsername.placeholder = labels.searchUsername;
    els.inviteUsername.setAttribute("aria-label", labels.searchUsername);
    els.inviteAdd.textContent = labels.addByUsername;
    els.inviteCancel.textContent = labels.cancelInvite;
    els.inviteConfirm.textContent = invitePicker.mode === "invite" ? labels.sendInvites : labels.startGroupCall;
    const minSelected = invitePicker.mode === "invite" ? 1 : CALLS.group.minInviteesToStart;
    els.inviteConfirm.disabled = selectedCount < minSelected || selectedCount > capacity;
    const candidates = [...invitePicker.candidates.values()]
      .sort((a, b) => String(a.username || "").localeCompare(String(b.username || "")));
    if (!candidates.length) {
      const empty = document.createElement("p");
      empty.className = "call-invite-empty";
      empty.textContent = labels.noInviteCandidates;
      els.inviteList.replaceChildren(empty);
    } else {
      els.inviteList.replaceChildren(...candidates.map((person) => {
        const row = document.createElement("label");
        row.className = "call-invite-person";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = invitePicker.selected.has(person.user_id);
        checkbox.disabled = invitePicker.fixed.has(person.user_id);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) {
            if (invitePicker.selected.size >= capacity) {
              checkbox.checked = false;
              els.inviteStatus.textContent = labels.groupFull;
              return;
            }
            invitePicker.selected.add(person.user_id);
          } else {
            invitePicker.selected.delete(person.user_id);
          }
          els.inviteStatus.textContent = "";
          renderInvitePicker();
        });
        const avatar = makeAvatar(person, "call-invite-avatar");
        const copy = document.createElement("span");
        copy.className = "call-invite-copy";
        const name = document.createElement("strong");
        name.textContent = peerName(person);
        const detail = document.createElement("small");
        detail.textContent = invitePicker.fixed.has(person.user_id) ? labels.joined : "";
        copy.append(name, detail);
        row.append(checkbox, avatar, copy);
        return row;
      }));
    }
    overlay.hidden = false;
  };

  const openInvitePicker = async ({ mode, kind, fixedPerson = null }) => {
    if (!features.groupCalls || !enabled) { setStatus(labels.groupUnavailable); return; }
    invitePicker = {
      mode,
      kind,
      candidates: new Map(),
      selected: new Set(),
      fixed: new Set(),
      originConversationId: conversation?.conversation_id || call?.conversation_id || group?.row?.origin_conversation_id || null,
    };
    if (fixedPerson) {
      const fixed = normalizeCandidate(fixedPerson);
      invitePicker.candidates.set(fixed.user_id, fixed);
      invitePicker.selected.add(fixed.user_id);
      invitePicker.fixed.add(fixed.user_id);
    }
    els.inviteStatus.textContent = "";
    els.inviteUsername.value = "";
    renderInvitePicker();
    const { data, error } = await supabase.rpc(RPCS.listDirectConversations);
    if (!invitePicker || invitePicker.mode !== mode) return;
    if (error) {
      els.inviteStatus.textContent = error.message || labels.failed;
      return;
    }
    const excluded = new Set([session.user.id]);
    if (mode === "invite" && group) {
      groupLiveParticipants().forEach((person) => excluded.add(person.user_id));
    }
    (data || []).forEach((item) => {
      const person = normalizeCandidate(item);
      if (!person.user_id || excluded.has(person.user_id)) return;
      if (!invitePicker.candidates.has(person.user_id)) invitePicker.candidates.set(person.user_id, person);
      if (mode === "start" && conversation?.peer_id === person.user_id) {
        invitePicker.selected.add(person.user_id);
      }
    });
    renderInvitePicker();
  };

  const closeInvitePicker = () => {
    const mode = invitePicker?.mode;
    invitePicker = null;
    els.invitePanel.hidden = true;
    overlay.classList.remove("is-invite-picker");
    if (group) {
      syncGroupOverlay();
      renderGroupGrid();
    } else if (mode === "convert" && call) {
      showOverlay(call.peer, startedAt ? els.state.textContent : labels.connecting, "active");
      restoreDirectCallVideo();
      if (startedAt) tickDuration();
    } else {
      hideOverlay();
    }
  };

  const confirmInvitePicker = async () => {
    if (!invitePicker) return;
    const picker = invitePicker;
    const inviteeIds = [...picker.selected];
    els.inviteConfirm.disabled = true;
    els.inviteCancel.disabled = true;
    try {
      if (picker.mode === "invite") {
        if (!group) throw new Error(labels.groupUnavailable);
        const { data, error } = await supabase.rpc(RPCS.inviteGroupCall, {
          p_group_call_id: group.row.id,
          p_invitee_ids: inviteeIds,
        });
        if (error) throw error;
        if (data?.group_call) group.row = data.group_call;
        invitePicker = null;
        els.invitePanel.hidden = true;
        overlay.classList.remove("is-invite-picker");
        await refreshGroupParticipants();
        scheduleGroupExpiry();
        setStatus(data?.skipped_ids?.length ? labels.someBusy : labels.invitesSent);
        return;
      }
      let stream = localStream;
      if (picker.mode === "start") {
        stream = await getMedia(picker.kind);
      }
      const { data, error } = await supabase.rpc(RPCS.createGroupCall, {
        p_kind: picker.kind,
        p_origin_conversation_id: picker.originConversationId,
        p_invitee_ids: inviteeIds,
      });
      if (error) {
        if (picker.mode === "start") stream?.getTracks().forEach((track) => track.stop());
        throw error;
      }
      const row = data.group_call;
      const participants = [
        {
          user_id: session.user.id,
          username: session.user.user_metadata?.username || null,
          display_name: null,
          avatar_url: session.user.user_metadata?.avatar_url || null,
          status: "accepted",
        },
        ...inviteeIds
          .filter((id) => (data.invited_ids || []).includes(id))
          .map((id) => ({
            ...picker.candidates.get(id),
            user_id: id,
            status: picker.mode === "convert" && id === call?.peer?.peer_id ? "accepted" : "ringing",
          })),
      ];
      invitePicker = null;
      els.invitePanel.hidden = true;
      overlay.classList.remove("is-invite-picker");
      setupGroup(row, "accepted", participants);
      if (picker.mode === "convert" && call) {
        group.convertingDirectCallId = call.id;
        attachLocal(localStream, picker.kind);
      } else {
        attachLocal(stream, picker.kind);
      }
      syncGroupOverlay();
      scheduleGroupExpiry();
      await refreshGroupParticipants();
      if (data.skipped_ids?.length) setStatus(labels.someBusy);
      if (picker.mode === "convert" && call && group) {
        const directId = call.id;
        window.setTimeout(async () => {
          if (!group || group.convertingDirectCallId !== directId) return;
          const direct = call;
          call = null;
          if (peerConnection) {
            peerConnection.onicecandidate = null;
            peerConnection.ontrack = null;
            peerConnection.onconnectionstatechange = null;
            peerConnection.oniceconnectionstatechange = null;
            peerConnection.close();
            peerConnection = null;
          }
          remoteStream = null;
          els.remoteVideo.srcObject = null;
          els.remoteAudio.srcObject = null;
          if (direct?.id) {
            await supabase.from(TABLES.directCalls).update({ status: "ended" }).eq("id", direct.id);
          }
          syncButtons();
        }, CALLS.group.conversionDelayMs || 1500);
      }
    } catch (error) {
      console.error("Group call could not be started.", error);
      els.inviteStatus.textContent = error?.message?.includes("already in a call")
        ? labels.everyoneBusy
        : (error?.message || labels.failed);
    } finally {
      els.inviteConfirm.disabled = false;
      els.inviteCancel.disabled = false;
      if (invitePicker) renderInvitePicker();
    }
  };

  groupVoiceButton?.addEventListener("click", () => {
    document.querySelector("#threadSettingsMenu")?.setAttribute("hidden", "");
    void openInvitePicker({ mode: "start", kind: "voice" });
  });
  groupVideoButton?.addEventListener("click", () => {
    document.querySelector("#threadSettingsMenu")?.setAttribute("hidden", "");
    void openInvitePicker({ mode: "start", kind: "video" });
  });
  els.addPeople.addEventListener("click", () => {
    if (group) void openInvitePicker({ mode: "invite", kind: group.row.kind });
    else if (call?.status === "accepted") {
      void openInvitePicker({ mode: "convert", kind: call.kind, fixedPerson: call.peer });
    }
  });
  els.inviteCancel.addEventListener("click", closeInvitePicker);
  els.inviteConfirm.addEventListener("click", () => void confirmInvitePicker());
  els.inviteSearch.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!invitePicker) return;
    const username = els.inviteUsername.value.trim().replace(/^@+/, "").toLowerCase();
    if (!username) return;
    els.inviteAdd.disabled = true;
    try {
      const { data, error } = await supabase.rpc(RPCS.lookupProfileByUsername, { p_username: username });
      if (error) throw error;
      const found = data?.[0];
      if (!found) { els.inviteStatus.textContent = labels.usernameNotFound; return; }
      const person = normalizeCandidate(found);
      if (person.user_id === session.user.id) { els.inviteStatus.textContent = labels.cannotInviteSelf; return; }
      if (group && groupLiveParticipants().some((item) => item.user_id === person.user_id)) {
        els.inviteStatus.textContent = labels.alreadyInCall;
        return;
      }
      if (invitePicker.selected.has(person.user_id)) {
        els.inviteStatus.textContent = labels.alreadySelected;
        return;
      }
      invitePicker.candidates.set(person.user_id, person);
      invitePicker.selected.add(person.user_id);
      els.inviteUsername.value = "";
      els.inviteStatus.textContent = "";
      renderInvitePicker();
    } catch (error) {
      els.inviteStatus.textContent = error?.message || labels.failed;
    } finally {
      els.inviteAdd.disabled = false;
    }
  });

  voiceButton?.addEventListener("click", () => void startCall("voice"));
  videoButton?.addEventListener("click", () => void startCall("video"));
  els.accept.addEventListener("click", () => void (group ? acceptGroupCall() : acceptCall()));
  els.decline.addEventListener("click", () => void (group ? leaveGroupCall("declined", "") : finishCall("declined", "")));
  els.end.addEventListener("click", () => void (group ? leaveGroupCall("left", labels.ended) : finishCall("ended", labels.ended)));
  els.mute.addEventListener("click", () => {
    const track = localStream?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    els.mute.textContent = track.enabled ? labels.mute : labels.unmute;
    els.mute.setAttribute("aria-pressed", String(!track.enabled));
    if (!track.enabled) stopCaptionRecognition();
    else startCaptionRecognition();
  });
  els.captions.addEventListener("click", () => {
    if (!(call || group) || !features.captions) return;
    if (!captionsSupported()) { showCaptionLine(labels.captionsUnsupported); return; }
    captionsOn = !captionsOn;
    syncCaptionsButton(overlayMode === "incoming");
    if (captionsOn) {
      ensureCaptionChannel();
      void loadOwnUsername();
      startCaptionRecognition();
      // Usage count only; caption text itself is never stored.
      void supabase.rpc(RPCS.recordCallCaptionUse).then(() => {}, () => {});
    } else {
      stopCaptionRecognition();
      showCaptionLine("");
    }
  });
  els.camera.addEventListener("click", () => {
    const track = localStream?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    els.camera.textContent = track.enabled ? labels.cameraOff : labels.cameraOn;
    els.camera.setAttribute("aria-pressed", String(!track.enabled));
    els.localVideo.hidden = !track.enabled;
    if (call?.id) void sendFeatureSignal({ feature: "camera", enabled: track.enabled });
    if (group) { void sendGroupFeature({ feature: "camera", enabled: track.enabled }); renderGroupGrid(); }
  });


  const replaceVideoTrack = async (track) => {
    if (!track) return false;
    const senders = [
      ...(peerConnection ? peerConnection.getSenders() : []),
      ...(group ? [...group.peers.values()].flatMap((peer) => peer.pc.getSenders()) : []),
    ].filter((item) => item.track?.kind === "video");
    if (!senders.length) return false;
    await Promise.all(senders.map((sender) => sender.replaceTrack(track)));
    const old = localStream?.getVideoTracks()[0];
    if (old && old !== track) localStream.removeTrack(old);
    if (localStream && !localStream.getVideoTracks().includes(track)) localStream.addTrack(track);
    els.localVideo.srcObject = localStream;
    els.localVideo.hidden = !track.enabled;
    if (group) renderGroupGrid();
    return true;
  };
  els.flip.addEventListener("click", async () => {
    if (!(call || group) || activeKind() !== "video" || screenStream) return;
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
      if (group) {
        await Promise.all([...group.peers.values()].map(async (peer) => {
          await peer.tileAudio?.setSinkId?.(target).catch(() => {});
          await peer.tileVideo?.setSinkId?.(target).catch(() => {});
        }));
      }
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
    if (cameraTrackBeforeShare && (call || group)) {
      await replaceVideoTrack(cameraTrackBeforeShare).catch(() => {});
      els.localVideo.classList.toggle("is-mirrored", facingMode === "user");
    }
    cameraTrackBeforeShare = null;
    els.share.textContent = labels.shareScreen;
    els.share.setAttribute("aria-pressed", "false");
    syncFlipVisibility();
  };
  els.share.addEventListener("click", async () => {
    if (!(call || group) || activeKind() !== "video" || !features.screenShare) return;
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
      if (call?.id) void sendFeatureSignal({ feature: "screen_share" });
      if (group) void sendGroupFeature({ feature: "screen_share" });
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

  const groupChannel = supabase
    .channel(`${CHANNELS.groupCallsLive}:${session.user.id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.groupCallParticipants }, ({ new: participant }) => {
      if (participant.user_id === session.user.id) void handleIncomingGroup(participant);
      else if (group?.row?.id === participant.group_call_id) scheduleGroupRefresh();
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.groupCallParticipants }, ({ new: participant }) => {
      if (participant.user_id === session.user.id && !group) void handleIncomingGroup(participant);
      else if (group?.row?.id === participant.group_call_id) scheduleGroupRefresh();
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.groupCalls }, ({ new: row }) => {
      if (group?.row?.id === row.id) scheduleGroupRefresh();
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.groupCallSignals }, ({ new: signal }) => {
      if (signal.recipient_id === session.user.id) void handleGroupSignal(signal);
    })
    .subscribe((channelStatus) => {
      if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
        console.error(`Group call signaling is unavailable (${channelStatus}).`);
      }
    });

  // Admin feature switches (calls / screen share / ringtone), read on
  // every page so a disabled feature never rings anywhere.
  const settingsReady = (async () => {
    const { data } = await supabase.from(TABLES.siteSettings).select("key,value").in("key", [
      SITE_SETTING_KEYS.privateMessagesEnabled,
      SITE_SETTING_KEYS.privateMessageCallsEnabled,
      SITE_SETTING_KEYS.privateMessageCallScreenShareEnabled,
      SITE_SETTING_KEYS.privateMessageCallRingtoneEnabled,
      SITE_SETTING_KEYS.privateMessageCallTurnEnabled,
      SITE_SETTING_KEYS.privateMessageGroupCallsEnabled,
      SITE_SETTING_KEYS.privateMessageCallCaptionsEnabled,
    ]);
    const settings = Object.fromEntries((data || []).map((row) => [row.key, row.value]));
    if (settings[SITE_SETTING_KEYS.privateMessagesEnabled] === "false"
      || settings[SITE_SETTING_KEYS.privateMessageCallsEnabled] === "false") enabled = false;
    features.screenShare = settings[SITE_SETTING_KEYS.privateMessageCallScreenShareEnabled] !== "false";
    features.ringtone = settings[SITE_SETTING_KEYS.privateMessageCallRingtoneEnabled] !== "false";
    features.turnRelay = settings[SITE_SETTING_KEYS.privateMessageCallTurnEnabled] !== "false";
    features.groupCalls = settings[SITE_SETTING_KEYS.privateMessageGroupCallsEnabled] !== "false";
    features.captions = settings[SITE_SETTING_KEYS.privateMessageCallCaptionsEnabled] !== "false";
    if (!features.captions) stopCaptions();
    if (!features.ringtone) stopRingtone();
    syncButtons();
  })();

  // A call that started ringing before this page finished loading.
  void (async () => {
    await settingsReady;
    const { data: groupParticipant } = await supabase
      .from(TABLES.groupCallParticipants)
      .select("group_call_id,user_id,status,created_at,updated_at")
      .eq("user_id", session.user.id)
      .eq("status", "ringing")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (groupParticipant) {
      await handleIncomingGroup(groupParticipant);
      if (group) return;
    }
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
    if (group) {
      void supabase.rpc(RPCS.respondGroupCall, {
        p_group_call_id: group.row.id,
        p_status: group.myStatus === "ringing" ? "declined" : "left",
      });
    }
    cleanupMedia();
    void supabase.removeChannel(channel);
    void supabase.removeChannel(groupChannel);
  }, { once: true });

  syncButtons();
  const api = {
    // Quick call from elsewhere (People): same direct
    // call path as the thread Voice button, with the conversation
    // the caller ensured. Kind defaults to voice.
    async startCallTo(peer, kind = "voice") {
      if (!peer?.peer_id || !peer?.conversation_id) return false;
      conversation = peer;
      syncButtons();
      await startCall(kind === "video" ? "video" : "voice");
      return Boolean(call);
    },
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
