import { supabase } from "./supabase.js";

const list = document.querySelector("#conversationList");
if (list) {
  const thread = document.querySelector("#messageList");
  const heading = document.querySelector("#threadHeading");
  const form = document.querySelector("#sendMessageForm");
  const body = document.querySelector("#messageBody");
  const status = document.querySelector("#messagesStatus");
  const layout = document.querySelector(".messages-layout");
  const back = document.querySelector("#threadBack");
  const resizeComposer = () => {
    body.style.height = "auto";
    const maxHeight = 160;
    body.style.height = `${Math.min(body.scrollHeight, maxHeight)}px`;
    body.style.overflowY = body.scrollHeight > maxHeight ? "auto" : "hidden";
  };
  let session = (await supabase.auth.getSession()).data?.session ?? null;
  let currentId = new URLSearchParams(location.search).get("c");
  let conversations = [];
  const syncMobileView = () => {
    if (!layout) return;
    layout.classList.toggle("is-mobile-thread", Boolean(currentId));
  };
  back?.addEventListener("click", () => {
    currentId = "";
    history.replaceState(null, "", "people.html");
    syncMobileView();
    void renderThread();
  });
  body.addEventListener("input", resizeComposer);
  resizeComposer();
  const loadConversations = async (refreshThread = true) => {
    const { data, error } = await supabase.rpc("list_direct_conversations");
    if (error) { status.textContent = `Messages are unavailable: ${error.message}`; return; }
    conversations = data ?? [];
    list.replaceChildren();
    conversations.forEach((conversation) => {
      const button = document.createElement("button"); button.type = "button"; button.className = "conversation-item";
      button.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      const name = document.createElement("strong"); name.textContent = conversation.display_name || `@${conversation.username}`;
      const preview = document.createElement("small"); preview.textContent = conversation.last_message || "Start a conversation";
      button.append(name, preview);
      button.addEventListener("click", () => { currentId = conversation.conversation_id; history.replaceState(null, "", `?c=${encodeURIComponent(currentId)}`); syncMobileView(); void renderThread(); void loadConversations(); });
      list.append(button);
    });
    if (!conversations.length) { const p = document.createElement("p"); p.className = "empty-conversations"; p.textContent = "No conversations yet. Find someone by username to start one."; list.append(p); }
    if (currentId && !conversations.some((c) => c.conversation_id === currentId)) currentId = "";
    if (!currentId && conversations.length && !window.matchMedia("(max-width:700px)").matches) currentId = conversations[0].conversation_id;
    syncMobileView();
    if (refreshThread) void renderThread();
  };
  const createMessageBubble = (message, pending = false) => {
    const article = document.createElement("article");
    article.className = `message-bubble${message.sender_id === session.user.id ? " is-mine" : ""}`;
    if (pending) article.dataset.pending = "true";
    const text = document.createElement("p");
    text.textContent = message.body;
    const time = document.createElement("time");
    time.dateTime = message.created_at;
    time.textContent = pending
      ? "Sending…"
      : new Date(message.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
    article.append(text, time);
    return article;
  };
  const renderThread = async () => {
    const conversation = conversations.find((item) => item.conversation_id === currentId);
    heading.textContent = conversation ? `${conversation.display_name} · @${conversation.username}` : "Choose a conversation";
    body.disabled = !conversation; form.querySelector("button").disabled = !conversation;
    if (!conversation) { thread.replaceChildren(); return; }
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase.from("direct_messages").select("id,sender_id,body,created_at").eq("conversation_id", currentId).gte("created_at", cutoff).order("created_at", { ascending: false }).limit(300);
    if (error) { status.textContent = `Could not load messages: ${error.message}`; return; }
    thread.replaceChildren(...(data ?? []).reverse().map((message) => createMessageBubble(message)));
    thread.scrollTop = thread.scrollHeight;
  };
  if (!session) {
    status.textContent = "Sign in to use messages.";
    const link = document.createElement("a"); link.href = "signin.html?return=people.html"; link.textContent = "Sign in"; status.append(" ", link);
  } else {
    const enabledResult = await supabase.from("site_settings").select("value").eq("key", "private_messages_enabled").maybeSingle();
    if (enabledResult.data?.value === "false") { status.textContent = "Private messages are currently unavailable."; form.hidden = true; }
    else status.textContent = "Only conversation participants can view messages. Admins may review them for moderation.";
    form.addEventListener("submit", async (event) => {
      event.preventDefault(); const value = body.value.trim(); if (!value || !currentId) return;
      const button = form.querySelector("button"); button.disabled = true;
      const conversationId = currentId;
      const pendingBubble = createMessageBubble({
        sender_id: session.user.id,
        body: value,
        created_at: new Date().toISOString(),
      }, true);
      thread.append(pendingBubble);
      thread.scrollTop = thread.scrollHeight;
      body.value = "";
      resizeComposer();
      const { error } = await supabase.from("direct_messages").insert({ conversation_id: conversationId, sender_id: session.user.id, body: value });
      button.disabled = false;
      if (error) {
        pendingBubble.remove();
        if (!body.value) { body.value = value; resizeComposer(); }
        status.textContent = `Message could not be sent: ${error.message}`;
        console.error("Direct message could not be sent.", error);
        return;
      }
      pendingBubble.removeAttribute("data-pending");
      const time = pendingBubble.querySelector("time");
      time.dateTime = new Date().toISOString();
      time.textContent = new Date(time.dateTime).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
      status.textContent = "Message sent.";
      void loadConversations(false);
    });
    body.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      if (!form.querySelector("button").disabled) form.requestSubmit();
    });
    await loadConversations();
    if (new URLSearchParams(location.search).has("c")) {
      requestAnimationFrame(() => document.querySelector(".people-inbox")?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
    window.setInterval(() => { if (document.visibilityState === "visible") void loadConversations(); }, 5000);
  }
}
