import { supabase } from "./supabase.js";

const styleId = "dayboard-message-notifications-style";
if (!document.getElementById(styleId)) {
  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = `
    .message-toast-stack { position: fixed; top: 18px; right: 18px; z-index: 10050; display: grid; width: min(360px, calc(100vw - 36px)); gap: 10px; pointer-events: none; }
    .message-toast { position: relative; display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 12px; padding: 14px 14px 14px 16px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); color: var(--ink); box-shadow: 0 18px 50px rgba(23,28,39,.22); pointer-events: auto; cursor: pointer; animation: message-toast-in .18s ease-out; }
    .message-toast strong { display: block; margin-bottom: 3px; font-size: 13px; }
    .message-toast p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
    .message-toast button { align-self: start; width: 28px; height: 28px; border: 0; border-radius: 50%; background: var(--surface-muted); color: var(--ink); cursor: pointer; }
    @keyframes message-toast-in { from { opacity: 0; transform: translateY(-8px) } to { opacity: 1; transform: translateY(0) } }
  `;
  document.head.append(style);
}

let session = null;
let initialized = false;
let pollingTimer = null;
let realtimeChannel = null;
let audioContext = null;
let conversationCache = new Map();
const knownMessageIds = new Set();
const notifiedMessageIds = new Set();

function isPeoplePage() {
  return /\/people\.html(?:$|[/?#])/i.test(location.pathname);
}

function isLookingAtIncomingThread(conversationId) {
  if (!isPeoplePage() || document.visibilityState !== "visible" || !document.hasFocus()) return false;
  const openConversationId = new URLSearchParams(location.search).get("c");
  return openConversationId === conversationId;
}

function unlockAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioContext) audioContext = new AudioContextClass();
    if (audioContext.state === "suspended") void audioContext.resume();
  } catch {}
}

function playMessageSound() {
  unlockAudio();
  if (!audioContext) return;
  try {
    const now = audioContext.currentTime;
    [0, 0.12].forEach((delay, index) => {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = index === 0 ? 660 : 880;
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.12, now + delay + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.18);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(now + delay);
      oscillator.stop(now + delay + 0.19);
    });
  } catch {}
}

function ensureToastStack() {
  let stack = document.querySelector(".message-toast-stack");
  if (!stack) {
    stack = document.createElement("div");
    stack.className = "message-toast-stack";
    stack.setAttribute("aria-live", "polite");
    stack.setAttribute("aria-label", "New message notifications");
    document.body.append(stack);
  }
  return stack;
}

function showToast(conversationId, name, body) {
  const stack = ensureToastStack();
  const toast = document.createElement("article");
  toast.className = "message-toast";
  toast.setAttribute("role", "status");

  const copy = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = `New message from ${name}`;
  const text = document.createElement("p");
  text.textContent = body.length > 120 ? `${body.slice(0, 117)}...` : body;
  copy.append(title, text);

  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "\u00d7";
  close.addEventListener("click", (event) => {
    event.stopPropagation();
    toast.remove();
  });

  toast.append(copy, close);
  toast.addEventListener("click", () => {
    location.href = `people.html?c=${encodeURIComponent(conversationId)}`;
  });
  stack.append(toast);
  window.setTimeout(() => toast.remove(), 8000);
}

async function refreshConversationCache() {
  const { data } = await supabase.rpc("list_direct_conversations");
  conversationCache = new Map((data ?? []).map((conversation) => [conversation.conversation_id, conversation]));
}

async function notifyIncomingMessage(message) {
  if (!session || message.sender_id === session.user.id || notifiedMessageIds.has(message.id)) return;
  notifiedMessageIds.add(message.id);

  if (isLookingAtIncomingThread(message.conversation_id)) return;

  if (!conversationCache.has(message.conversation_id)) await refreshConversationCache();
  const conversation = conversationCache.get(message.conversation_id);
  const name = conversation?.display_name || (conversation?.username ? `@${conversation.username}` : "A student");
  showToast(message.conversation_id, name, message.body || "Sent you a message");
  playMessageSound();

  if ("Notification" in window && Notification.permission === "granted") {
    try {
      const notification = new Notification(`New message from ${name}`, {
        body: message.body || "Open the conversation",
        tag: `direct-message-${message.conversation_id}`,
      });
      notification.onclick = () => {
        window.focus();
        location.href = `people.html?c=${encodeURIComponent(message.conversation_id)}`;
      };
    } catch {}
  }
}

async function pollIncomingMessages() {
  if (!session) return;
  const { data, error } = await supabase
    .from("direct_messages")
    .select("id,sender_id,body,conversation_id,created_at")
    .gte("created_at", new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return;

  const messages = data ?? [];
  if (!initialized) {
    messages.forEach((message) => knownMessageIds.add(String(message.id)));
    initialized = true;
    await refreshConversationCache();
    return;
  }

  const newest = [...messages].reverse();
  for (const message of newest) {
    const id = String(message.id);
    if (knownMessageIds.has(id)) continue;
    knownMessageIds.add(id);
    await notifyIncomingMessage({ ...message, id });
  }
}

async function startNotifications() {
  const { data: { session: currentSession } } = await supabase.auth.getSession();
  session = currentSession ?? null;
  initialized = false;
  knownMessageIds.clear();
  notifiedMessageIds.clear();

  if (realtimeChannel) {
    await supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  if (pollingTimer) {
    window.clearInterval(pollingTimer);
    pollingTimer = null;
  }

  if (!session) return;
  await pollIncomingMessages();
  pollingTimer = window.setInterval(() => void pollIncomingMessages(), 5000);

  realtimeChannel = supabase
    .channel("dayboard-direct-message-notifications")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages" }, ({ new: message }) => {
      const id = String(message.id);
      if (knownMessageIds.has(id)) return;
      knownMessageIds.add(id);
      void notifyIncomingMessage({ ...message, id });
    })
    .subscribe();
}

["pointerdown", "keydown"].forEach((eventName) => {
  window.addEventListener(eventName, () => {
    unlockAudio();
    if ("Notification" in window && Notification.permission === "default") {
      try {
        const permissionRequest = Notification.requestPermission();
        if (permissionRequest?.catch) void permissionRequest.catch(() => {});
      } catch {}
    }
  }, { once: true });
});

supabase.auth.onAuthStateChange(() => void startNotifications());
void startNotifications();
