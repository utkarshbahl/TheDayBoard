import { supabase } from "./supabase.js";
import { getInitials, isSafeAvatarUrl } from "./profile-utils.js";

const list = document.querySelector("#conversationList");
if (list) {
  const thread = document.querySelector("#messageList");
  const heading = document.querySelector("#threadHeading");
  const form = document.querySelector("#sendMessageForm");
  const body = document.querySelector("#messageBody");
  const status = document.querySelector("#messagesStatus");
  const layout = document.querySelector(".messages-layout");
  const back = document.querySelector("#threadBack");
  const typingIndicator = document.querySelector("#typingIndicator");
  const typingIndicatorText = document.querySelector("#typingIndicatorText");
  let renderedConversationId = null;
  let sendInProgress = false;
  const resizeComposer = () => {
    body.style.height = "auto";
    const maxHeight = 160;
    body.style.height = `${Math.min(body.scrollHeight, maxHeight)}px`;
    body.style.overflowY = body.scrollHeight > maxHeight ? "auto" : "hidden";
  };
  let session = (await supabase.auth.getSession()).data?.session ?? null;
  let currentId = new URLSearchParams(location.search).get("c");
  let conversations = [];
  let typingChannel = null;
  let typingConversationId = null;
  let typingChannelReady = false;
  let typingMode = null;
  let typingStartedAt = 0;
  let rewriteCount = 0;
  let typingIdleTimer = null;
  let overthinkingTimer = null;
  const updateTypingIndicator = () => {
    if (!typingIndicator || !typingChannel || !typingChannelReady) {
      if (typingIndicator) typingIndicator.hidden = true;
      return;
    }
    const presence = typingChannel.presenceState();
    const remoteStates = Object.entries(presence)
      .filter(([userId]) => userId !== session.user.id)
      .flatMap(([, states]) => states)
      .filter((state) => state.active && state.mode);
    const mode = remoteStates.some((state) => state.mode === "overthinking")
      ? "overthinking"
      : remoteStates.length
        ? "typing"
        : null;
    if (!mode) {
      typingIndicator.hidden = true;
      return;
    }
    const conversation = conversations.find((item) => item.conversation_id === typingConversationId);
    const senderName = conversation?.display_name || (conversation?.username ? `@${conversation.username}` : "Someone");
    typingIndicatorText.textContent = `${senderName} is ${mode === "overthinking" ? "overthinking" : "typing"}…`;
    typingIndicator.classList.toggle("is-overthinking", mode === "overthinking");
    typingIndicator.hidden = false;
  };
  const publishTypingMode = (mode, force = false) => {
    if (!force && typingMode === mode) return;
    typingMode = mode;
    if (!typingChannel || !typingChannelReady || !session) return;
    void typingChannel.track({ active: Boolean(mode), mode })
      .then((result) => {
        if (result !== "ok") console.error(`Typing presence update failed (${result}).`);
      })
      .catch((error) => console.error("Typing presence update failed.", error));
  };
  const clearTypingDraft = () => {
    if (typingIdleTimer !== null) window.clearTimeout(typingIdleTimer);
    if (overthinkingTimer !== null) window.clearTimeout(overthinkingTimer);
    typingIdleTimer = null;
    overthinkingTimer = null;
    typingStartedAt = 0;
    rewriteCount = 0;
    publishTypingMode(null, true);
  };
  const getCurrentTypingMode = () => (
    rewriteCount >= 3 || Date.now() - typingStartedAt >= 7000 ? "overthinking" : "typing"
  );
  const recordTypingActivity = () => {
    if (!currentId || !session || !body.value.trim()) {
      clearTypingDraft();
      return;
    }
    if (!typingStartedAt) {
      typingStartedAt = Date.now();
      rewriteCount = 0;
      overthinkingTimer = window.setTimeout(() => {
        if (body.value.trim() && document.visibilityState === "visible") {
          publishTypingMode(getCurrentTypingMode());
        }
      }, 7000);
    }
    publishTypingMode(getCurrentTypingMode());
    if (typingIdleTimer !== null) window.clearTimeout(typingIdleTimer);
    typingIdleTimer = window.setTimeout(() => {
      publishTypingMode(null);
      typingStartedAt = 0;
      rewriteCount = 0;
      overthinkingTimer = null;
    }, 10000);
  };
  const setTypingConversation = (conversationId) => {
    const nextConversationId = conversationId || null;
    if (typingConversationId === nextConversationId) return;
    clearTypingDraft();
    if (typingChannel) {
      const previousChannel = typingChannel;
      typingChannel = null;
      typingChannelReady = false;
      void supabase.removeChannel(previousChannel);
    }
    typingConversationId = nextConversationId;
    typingIndicator.hidden = true;
    if (!nextConversationId || !session) return;
    const channel = supabase.channel(`direct-typing:${nextConversationId}`, {
      config: { private: true, presence: { key: session.user.id } },
    });
    typingChannel = channel;
    channel
      .on("presence", { event: "sync" }, updateTypingIndicator)
      .on("presence", { event: "join" }, updateTypingIndicator)
      .on("presence", { event: "leave" }, updateTypingIndicator)
      .subscribe((channelStatus) => {
        if (typingChannel !== channel) return;
        if (channelStatus === "SUBSCRIBED") {
          typingChannelReady = true;
          updateTypingIndicator();
        } else if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Typing presence is unavailable (${channelStatus}).`);
        }
      });
  };
  const syncMobileView = () => {
    if (!layout) return;
    layout.classList.toggle("is-mobile-thread", Boolean(currentId));
  };
  back?.addEventListener("click", () => {
    currentId = "";
    setTypingConversation("");
    history.replaceState(null, "", "people.html");
    syncMobileView();
    void renderThread();
  });
  body.addEventListener("beforeinput", (event) => {
    if (event.inputType?.startsWith("delete") && body.value.trim()) rewriteCount += 1;
  });
  body.addEventListener("input", () => {
    resizeComposer();
    recordTypingActivity();
  });
  resizeComposer();
  const markConversationRead = async (conversationId) => {
    const conversation = conversations.find((item) => item.conversation_id === conversationId);
    if (conversation) {
      conversation.unread_count = 0;
      const row = [...list.children].find((item) => item.dataset.conversationId === conversationId);
      row?.querySelector(".unread-count")?.remove();
    }
    const { error } = await supabase.rpc("mark_direct_conversation_read", {
      p_conversation_id: conversationId,
    });
    if (error) {
      console.error("Could not mark the direct conversation as read.", error);
    } else {
      window.dispatchEvent(new Event("dayboard:unread-messages-changed"));
    }
    void loadConversations(false);
  };
  const loadConversations = async (refreshThread = true) => {
    const { data, error } = await supabase.rpc("list_direct_conversations");
    if (error) { status.textContent = `Messages are unavailable: ${error.message}`; return; }
    conversations = data ?? [];
    list.replaceChildren();
    conversations.forEach((conversation) => {
      const row = document.createElement("div"); row.className = "conversation-item";
      row.dataset.conversationId = conversation.conversation_id;
      row.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      const displayName = conversation.display_name || `@${conversation.username}`;
      const avatar = document.createElement("span");
      avatar.className = "conversation-avatar";
      avatar.setAttribute("aria-hidden", "true");
      const initials = getInitials(conversation.display_name, conversation.username);
      if (isSafeAvatarUrl(conversation.avatar_url)) {
        const image = document.createElement("img");
        image.src = conversation.avatar_url;
        image.alt = "";
        image.addEventListener("error", () => { avatar.textContent = initials; });
        avatar.append(image);
      } else {
        avatar.textContent = initials;
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "conversation-delete";
      remove.setAttribute("aria-label", `Delete conversation with ${conversation.display_name || conversation.username}`);
      remove.title = "Delete conversation";
      remove.textContent = "×";
      remove.addEventListener("click", async () => {
        const name = conversation.display_name || `@${conversation.username}`;
        if (!window.confirm(`Do you want to delete messages with ${name}?`)) return;
        if (!window.confirm(`This permanently deletes the entire conversation and all its messages for both people. Delete the conversation with ${name}?`)) return;
        remove.disabled = true;
        const { error } = await supabase.rpc("delete_direct_conversation", {
          p_conversation_id: conversation.conversation_id,
        });
        if (error) {
          remove.disabled = false;
          window.alert(`The conversation could not be deleted: ${error.message}`);
          return;
        }
        window.dispatchEvent(new Event("dayboard:unread-messages-changed"));
        if (currentId === conversation.conversation_id) {
          currentId = "";
          setTypingConversation("");
          history.replaceState(null, "", "people.html");
          syncMobileView();
        }
        await loadConversations();
      });
      const name = document.createElement("strong"); name.textContent = displayName;
      const nameLine = document.createElement("span"); nameLine.className = "conversation-name-line";
      nameLine.append(name);
      const unreadCount = Number(conversation.unread_count) || 0;
      if (unreadCount > 0) {
        const badge = document.createElement("span");
        badge.className = "unread-count";
        badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
        badge.setAttribute("aria-label", `${unreadCount} unread message${unreadCount === 1 ? "" : "s"}`);
        nameLine.append(badge);
      }
      const preview = document.createElement("small"); preview.textContent = conversation.last_message || "Start a conversation";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "conversation-open";
      open.setAttribute("aria-current", String(conversation.conversation_id === currentId));
      open.append(nameLine, preview);
      open.addEventListener("click", () => {
        const unreadCountAtOpen = Number(conversation.unread_count) || 0;
        currentId = conversation.conversation_id;
        setTypingConversation(currentId);
        history.replaceState(null, "", `?c=${encodeURIComponent(currentId)}`);
        syncMobileView();
        void markConversationRead(currentId);
        void renderThread(unreadCountAtOpen);
        [...list.children].forEach((item) => {
          const isCurrent = item.dataset.conversationId === currentId;
          item.setAttribute("aria-current", String(isCurrent));
          item.querySelector(".conversation-open")?.setAttribute("aria-current", String(isCurrent));
        });
      });
      row.append(avatar, open, remove);
      list.append(row);
    });
    if (!conversations.length) { const p = document.createElement("p"); p.className = "empty-conversations"; p.textContent = "No conversations yet. Find someone by username to start one."; list.append(p); }
    if (currentId && !conversations.some((c) => c.conversation_id === currentId)) currentId = "";
    if (!currentId && conversations.length && !window.matchMedia("(max-width:700px)").matches) currentId = conversations[0].conversation_id;
    setTypingConversation(currentId);
    syncMobileView();
    if (refreshThread) void renderThread();
  };
  const setMessageReceipt = (bubble, isRead) => {
    if (!bubble.classList.contains("is-mine") || bubble.dataset.pending === "true") return;
    let receipt = bubble.querySelector(".message-receipt");
    if (!receipt) {
      receipt = document.createElement("span");
      receipt.className = "message-receipt";
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = '<circle cx="9.5" cy="9.5" r="6.2"/><path d="m14 14 5.3 5.3"/><circle class="receipt-pupil" cx="9.5" cy="9.5" r="1.25"/><path class="receipt-spark" d="m17.5 3 .35 1 .95.35-.95.35-.35 1-.35-1-.95-.35.95-.35.35-1Z"/>';
      receipt.append(icon);
      bubble.querySelector(".message-meta")?.append(receipt);
    }
    receipt.classList.toggle("is-read", isRead);
    receipt.classList.toggle("is-sent", !isRead);
    const description = isRead
      ? "Read — search complete. The vibe committee approves."
      : "Delivered — searching for a reaction.";
    receipt.title = description;
    receipt.setAttribute("aria-label", description);
  };
  const createMessageBubble = (message, pending = false, peerLastReadAt = Number.NaN) => {
    const article = document.createElement("article");
    article.className = `message-bubble${message.sender_id === session.user.id ? " is-mine" : ""}`;
    if (message.id !== undefined) article.dataset.messageId = String(message.id);
    if (pending) article.dataset.pending = "true";
    const text = document.createElement("p");
    text.textContent = message.body;
    const time = document.createElement("time");
    time.dateTime = message.created_at;
    time.textContent = pending
      ? "Sending…"
      : new Date(message.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
    const meta = document.createElement("div");
    meta.className = "message-meta";
    meta.append(time);
    article.append(text, meta);
    if (message.sender_id === session.user.id && !pending) {
      setMessageReceipt(article, Date.parse(message.created_at) <= peerLastReadAt);
    }
    return article;
  };
  const getMessageDateKey = (timestamp) => {
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  };
  const createMessageSeparator = (className, label) => {
    const separator = document.createElement("div");
    separator.className = `message-separator ${className}`;
    separator.setAttribute("role", "separator");
    separator.setAttribute("aria-label", label);
    const text = document.createElement("span");
    text.textContent = label;
    separator.append(text);
    return separator;
  };
  const createDateSeparator = (timestamp) => {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    let label = date.toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
    });
    if (getMessageDateKey(timestamp) === getMessageDateKey(today)) label = "Today";
    else if (getMessageDateKey(timestamp) === getMessageDateKey(yesterday)) label = "Yesterday";
    return createMessageSeparator("message-date-separator", label);
  };
  const appendMessageWithDate = (container, message, bubble) => {
    const lastMessage = [...container.querySelectorAll(".message-bubble")].pop();
    const lastTimestamp = lastMessage?.querySelector("time")?.dateTime;
    if (!lastTimestamp || getMessageDateKey(lastTimestamp) !== getMessageDateKey(message.created_at)) {
      container.append(createDateSeparator(message.created_at));
    }
    container.append(bubble);
  };
  const renderThread = async (unreadCountAtOpen = null) => {
    const conversation = conversations.find((item) => item.conversation_id === currentId);
    const unreadCount = unreadCountAtOpen ?? (Number(conversation?.unread_count) || 0);
    heading.textContent = conversation ? `${conversation.display_name} · @${conversation.username}` : "Choose a conversation";
    body.disabled = !conversation; form.querySelector("button").disabled = !conversation || sendInProgress;
    if (!conversation) {
      thread.replaceChildren();
      renderedConversationId = null;
      return;
    }
    const conversationId = currentId;
    const isSameConversation = renderedConversationId === conversationId;
    const wasAtBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 48;
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const [messagesResult, conversationResult] = await Promise.all([
      supabase.from("direct_messages").select("id,sender_id,body,created_at").eq("conversation_id", conversationId).gte("created_at", cutoff).order("created_at", { ascending: false }).limit(300),
      supabase.from("direct_conversations").select("user_one,user_two,last_read_one_at,last_read_two_at").eq("id", conversationId).maybeSingle(),
    ]);
    if (messagesResult.error) { status.textContent = `Could not load messages: ${messagesResult.error.message}`; return; }
    if (conversationResult.error) {
      console.error("Could not load the conversation read receipt.", conversationResult.error);
    }
    if (currentId !== conversationId) return;
    const messages = (messagesResult.data ?? []).reverse();
    const conversationState = conversationResult.data;
    const peerLastReadAt = conversationState
      ? Date.parse(conversationState.user_one === session.user.id
        ? conversationState.last_read_two_at
        : conversationState.last_read_one_at)
      : Number.NaN;
    if (!isSameConversation) {
      const unreadMessages = unreadCount > 0
        ? messages.filter((message) => message.sender_id !== session.user.id).slice(-unreadCount)
        : [];
      const unreadBoundaryId = unreadMessages.length ? String(unreadMessages[0].id) : null;
      const nodes = [];
      let previousDateKey = null;
      messages.forEach((message) => {
        const dateKey = getMessageDateKey(message.created_at);
        if (dateKey !== previousDateKey) {
          nodes.push(createDateSeparator(message.created_at));
          previousDateKey = dateKey;
        }
        if (String(message.id) === unreadBoundaryId) {
          nodes.push(createMessageSeparator("message-unread-separator", "Unread messages"));
        }
        nodes.push(createMessageBubble(message, false, peerLastReadAt));
      });
      thread.replaceChildren(...nodes);
      renderedConversationId = conversationId;
      thread.scrollTop = thread.scrollHeight;
      return;
    }

    const messageIds = new Set(messages.map((message) => String(message.id)));
    const existingMessages = new Map([...thread.querySelectorAll(".message-bubble[data-message-id]")]
      .map((bubble) => [bubble.dataset.messageId, bubble]));
    existingMessages.forEach((bubble, id) => {
      if (!messageIds.has(id)) {
        bubble.remove();
        existingMessages.delete(id);
      }
    });
    let addedMessage = false;
    messages.forEach((message) => {
      const id = String(message.id);
      if (existingMessages.has(id)) return;
      const pendingBubble = thread.querySelector(".message-bubble[data-pending='true']");
      if (pendingBubble?.classList.contains("is-mine") && pendingBubble.querySelector("p").textContent === message.body) {
        pendingBubble.removeAttribute("data-pending");
        pendingBubble.dataset.messageId = id;
        const time = pendingBubble.querySelector("time");
        time.dateTime = message.created_at;
        time.textContent = new Date(message.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
        existingMessages.set(id, pendingBubble);
        addedMessage = true;
        return;
      }
      const bubble = createMessageBubble(message);
      appendMessageWithDate(thread, message, bubble);
      existingMessages.set(id, bubble);
      addedMessage = true;
    });
    messages.forEach((message) => {
      if (message.sender_id !== session.user.id) return;
      const bubble = existingMessages.get(String(message.id));
      if (bubble) setMessageReceipt(bubble, Date.parse(message.created_at) <= peerLastReadAt);
    });
    if (addedMessage && wasAtBottom) thread.scrollTop = thread.scrollHeight;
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
      sendInProgress = true;
      const conversationId = currentId;
      const pendingBubble = createMessageBubble({
        sender_id: session.user.id,
        body: value,
        created_at: new Date().toISOString(),
      }, true);
      appendMessageWithDate(thread, {
        created_at: pendingBubble.querySelector("time").dateTime,
      }, pendingBubble);
      thread.scrollTop = thread.scrollHeight;
      body.value = "";
      resizeComposer();
      clearTypingDraft();
      const { data: sentMessage, error } = await supabase
        .from("direct_messages")
        .insert({ conversation_id: conversationId, sender_id: session.user.id, body: value })
        .select("id,created_at")
        .single();
      sendInProgress = false;
      button.disabled = !currentId;
      if (error) {
        pendingBubble.remove();
        if (!body.value) {
          body.value = value;
          resizeComposer();
          recordTypingActivity();
        }
        status.textContent = `Message could not be sent: ${error.message}`;
        console.error("Direct message could not be sent.", error);
        return;
      }
      pendingBubble.removeAttribute("data-pending");
      pendingBubble.dataset.messageId = String(sentMessage.id);
      const time = pendingBubble.querySelector("time");
      time.dateTime = sentMessage.created_at;
      time.textContent = new Date(time.dateTime).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
      setMessageReceipt(pendingBubble, false);
      status.textContent = "Message sent.";
      void loadConversations(false);
    });
    body.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      if (!form.querySelector("button").disabled) form.requestSubmit();
    });
    await loadConversations();
    if (currentId && document.visibilityState === "visible") void markConversationRead(currentId);
    const messageChannel = supabase
      .channel("direct-messages-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages" }, ({ new: message }) => {
        if (message.conversation_id === currentId && document.visibilityState === "visible") {
          void renderThread();
          if (message.sender_id !== session.user.id) void markConversationRead(currentId);
        } else {
          void loadConversations(false);
        }
      })
      .subscribe((channelStatus) => {
        if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Direct message live updates are unavailable (${channelStatus}); periodic refresh remains enabled.`);
        }
      });
    const readReceiptChannel = supabase
      .channel("direct-message-read-receipts")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "direct_conversations" }, ({ new: conversation }) => {
        if (conversation.id === currentId) void renderThread();
      })
      .subscribe((channelStatus) => {
        if (channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT") {
          console.error(`Read receipt live updates are unavailable (${channelStatus}); periodic refresh remains enabled.`);
        }
      });
    window.addEventListener("pagehide", () => {
      clearTypingDraft();
      if (typingChannel) void supabase.removeChannel(typingChannel);
      void supabase.removeChannel(messageChannel);
      void supabase.removeChannel(readReceiptChannel);
    }, { once: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") {
        publishTypingMode(null);
        return;
      }
      if (body.value.trim() && typingStartedAt) publishTypingMode(getCurrentTypingMode(), true);
      if (currentId) {
        const unreadCount = Number(conversations.find((item) => item.conversation_id === currentId)?.unread_count) || 0;
        void renderThread(unreadCount);
        void markConversationRead(currentId);
      } else {
        void loadConversations(false);
      }
    });
    if (new URLSearchParams(location.search).has("c")) {
      requestAnimationFrame(() => document.querySelector(".people-inbox")?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
    window.setInterval(() => { if (document.visibilityState === "visible") void loadConversations(); }, 30000);
  }
}
