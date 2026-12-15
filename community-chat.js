import { supabase } from "./supabase.js";

const list = document.getElementById("communityChatMessages");
const form = document.getElementById("communityChatForm");
if (list && form) {
  const status = document.getElementById("communityChatStatus");
  const input = document.getElementById("communityChatInput");
  const send = document.getElementById("communityChatSend");
  const signin = document.getElementById("communityChatSignin");
  const root = document.querySelector(".community-chat");
  let currentUser = null;
  let expiryTimer;

  function timeLabel(value) {
    const elapsed = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
    return elapsed < 1 ? "just now" : elapsed < 60 ? `${elapsed}m ago` : `${Math.floor(elapsed / 60)}h ${elapsed % 60}m ago`;
  }

  async function loadMessages() {
    const { data, error } = await supabase
      .from("community_chat_messages")
      .select("id,author_id,author_name,message,created_at,expires_at")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      status.textContent = "Chat is not ready yet. Please try again later.";
      console.error("Community chat could not be loaded.", error);
      return;
    }
    clearTimeout(expiryTimer);
    const messages = (data ?? []).reverse();
    list.replaceChildren(...messages.map((item) => {
      const row = document.createElement("li");
      row.className = `community-chat-message${item.author_id === currentUser?.id ? " is-mine" : ""}`;
      const time = document.createElement("time");
      time.dateTime = item.created_at;
      time.textContent = timeLabel(item.created_at);
      time.title = new Date(item.created_at).toLocaleString();
      const heading = document.createElement("div");
      heading.className = "community-chat-message-meta";
      const author = document.createElement("strong");
      author.textContent = item.author_name;
      heading.append(author, time);
      const body = document.createElement("p");
      body.textContent = item.message;
      row.append(heading, body);
      return row;
    }));
    if (!data?.length) {
      const empty = document.createElement("li");
      empty.className = "community-chat-empty";
      empty.textContent = "It’s quiet here. Start the conversation.";
      list.append(empty);
    } else {
      list.scrollTop = list.scrollHeight;
      const nextExpiry = Math.max(1000, new Date(messages[0].expires_at).getTime() - Date.now() + 100);
      expiryTimer = setTimeout(loadMessages, nextExpiry);
    }
  }

  async function initialize() {
    const [{ data: { session } }, setting] = await Promise.all([
      supabase.auth.getSession(),
      supabase.from("site_settings").select("value").eq("key", "community_chat_enabled").maybeSingle(),
    ]);
    currentUser = session?.user ?? null;
    form.hidden = !currentUser;
    if (setting.error) {
      status.textContent = "Chat is not configured yet.";
      form.hidden = true;
      console.error("Community chat setting could not be loaded.", setting.error);
      return;
    }
    if (setting.data?.value === "false") {
      root.hidden = true;
      return;
    }
    if (!currentUser) {
      form.hidden = true;
      signin.hidden = false;
      status.textContent = "Messages are visible to everyone on campus.";
    }
    await loadMessages();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!currentUser) {
      signin.hidden = false;
      status.textContent = "Sign in with your active student profile to post.";
      return;
    }
    const message = input.value.trim();
    if (!message) return;
    send.disabled = true;
    status.textContent = "Sending…";
    const { error } = await supabase.from("community_chat_messages").insert({ author_id: currentUser.id, message });
    send.disabled = false;
    if (error) {
      status.textContent = error.message.includes("community_chat_enabled")
        ? "The chat is paused right now."
        : "Your message could not be sent. Please try again.";
      console.error("Community chat message could not be sent.", error);
      return;
    }
    input.value = "";
    status.textContent = "";
    await loadMessages();
  });

  supabase.auth.onAuthStateChange((_event, session) => {
    currentUser = session?.user ?? null;
    form.hidden = !currentUser;
    signin.hidden = Boolean(currentUser);
    void loadMessages();
  });

  supabase.channel("community-chat-live")
    .on("postgres_changes", { event: "*", schema: "public", table: "community_chat_messages" }, () => void loadMessages())
    .subscribe();
  window.setInterval(async () => {
    const { data, error } = await supabase.from("site_settings").select("value").eq("key", "community_chat_enabled").maybeSingle();
    if (!error && data) {
      root.hidden = data.value === "false";
      if (!root.hidden) void loadMessages();
    }
  }, 30000);
  window.setInterval(() => {
    list.querySelectorAll("time").forEach((time) => { time.textContent = timeLabel(time.dateTime); });
  }, 60000);
  void initialize();
}
