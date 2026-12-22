import { TABLES, CHANNELS, CALLS, RPCS } from "./config.js";
import { getInitials, identityLabel, isSafeAvatarUrl } from "./profile-utils.js?v=20261222-threadset342";

// Voice/video calls inside a Messages conversation.
// Media is WebRTC peer-to-peer; Supabase carries only signaling:
// offer/answer on the direct_calls row, ICE candidates as
// direct_call_signals rows, both delivered by Realtime (RLS keeps
// every row visible to the two participants only).
export function initMessageCalls({ supabase, session, statusEl, resolvePeer }) {
  const voiceButton = document.querySelector("#voiceCall");
  const videoButton = document.querySelector("#videoCall");
  const overlay = document.querySelector("#callOverlay");
  if (!voiceButton || !videoButton || !overlay || !session) {
    return { setConversation() {}, setEnabled() {} };
  }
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
  let startedAt = null;
  let durationTimer = null;
  let finishing = false;
  let accepting = false;

  // Single-label identity: the call overlay shows @username, never the
  // display name. Username is auto-assigned to everyone, so the generic
  // fallback only covers a profile that has not loaded at all.
  const peerName = (peer) => identityLabel(peer);
  const setStatus = (text) => { if (statusEl) statusEl.textContent = text; };

  const syncButtons = () => {
    const ready = enabled && Boolean(conversation?.peer_id) && !call;
    voiceButton.disabled = !ready;
    videoButton.disabled = !ready;
    voiceButton.hidden = !enabled;
    videoButton.hidden = !enabled;
  };

  const showOverlay = (peer, stateText, mode) => {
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
    els.mute.textContent = labels.mute;
    els.camera.textContent = labels.cameraOff;
    overlay.hidden = false;
  };

  const hideOverlay = () => {
    overlay.hidden = true;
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

  const cleanupMedia = () => {
    if (ringTimer) window.clearTimeout(ringTimer);
    if (connectTimer) window.clearTimeout(connectTimer);
    if (durationTimer) window.clearInterval(durationTimer);
    ringTimer = connectTimer = durationTimer = null;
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
    if (!peerConnection.remoteDescription) {
      pendingCandidates.push(payload);
      return;
    }
    try { await peerConnection.addIceCandidate(payload); }
    catch (error) { console.error("Call candidate could not be applied.", error); }
  };

  const flushCandidates = async () => {
    const queued = pendingCandidates;
    pendingCandidates = [];
    for (const payload of queued) {
      try { await peerConnection.addIceCandidate(payload); }
      catch (error) { console.error("Call candidate could not be applied.", error); }
    }
  };

  const createPeerConnection = () => {
    const pc = new RTCPeerConnection({ iceServers: CALLS.iceServers });
    peerConnection = pc;
    remoteStream = new MediaStream();
    els.remoteAudio.srcObject = remoteStream;
    els.remoteVideo.srcObject = remoteStream;
    pc.onicecandidate = (event) => { void sendCandidate(event.candidate); };
    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => remoteStream.addTrack(track));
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
        connectTimer = null;
        if (!startedAt) {
          startedAt = Date.now();
          tickDuration();
          durationTimer = window.setInterval(tickDuration, 1000);
        }
      } else if (pc.connectionState === "failed") {
        void finishCall("failed", labels.failed);
      } else if (pc.connectionState === "disconnected") {
        els.state.textContent = labels.connecting;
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
        video: kind === "video" ? CALLS.media.video : false,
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
      els.localVideo.hidden = false;
      void els.localVideo.play().catch(() => {});
    }
  };

  const armConnectTimeout = () => {
    if (connectTimer) window.clearTimeout(connectTimer);
    connectTimer = window.setTimeout(() => {
      if (call && peerConnection?.connectionState !== "connected") {
        void finishCall("failed", labels.failed);
      }
    }, CALLS.connectTimeoutMs);
  };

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
        .select("sender_id,payload")
        .eq("call_id", call.id)
        .neq("sender_id", session.user.id)
        .order("id", { ascending: true });
      for (const signal of signals || []) await applyCandidate(signal.payload);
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
        .select("sender_id,payload")
        .eq("call_id", incoming.id)
        .neq("sender_id", session.user.id)
        .order("id", { ascending: true });
      for (const signal of signals || []) await applyCandidate(signal.payload);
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
          .select("sender_id,payload")
          .eq("call_id", row.id)
          .neq("sender_id", session.user.id)
          .order("id", { ascending: true });
        for (const signal of signals || []) await applyCandidate(signal.payload);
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

  voiceButton.addEventListener("click", () => void startCall("voice"));
  videoButton.addEventListener("click", () => void startCall("video"));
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
  });

  const channel = supabase
    .channel(`${CHANNELS.directCallsLive}:${session.user.id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.directCalls }, ({ new: row }) => void handleCallRow(row))
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: TABLES.directCalls }, ({ new: row }) => void handleCallRow(row))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: TABLES.directCallSignals }, ({ new: signal }) => {
      if (call && signal.call_id === call.id && signal.sender_id !== session.user.id) {
        void applyCandidate(signal.payload);
      }
    })
    .subscribe((channelStatus) => {
      if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
        console.error(`Call signaling is unavailable (${channelStatus}).`);
      }
    });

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
  return {
    setConversation(next) {
      conversation = next || null;
      syncButtons();
    },
    setEnabled(next) {
      enabled = next !== false;
      syncButtons();
    },
  };
}
