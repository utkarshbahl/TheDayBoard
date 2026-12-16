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
  let isAdmin = false;
  let supportsAdminBadges = true;
  let expiryTimer;

  function updateComposerAccess() {
    const restricted = Boolean(currentUser) && !isAdmin && form.dataset.restricted === "true";
    form.hidden = !currentUser || restricted;
    signin.hidden = Boolean(currentUser);
    if (restricted) {
      input.disabled = true;
      send.disabled = true;
    } else {
      input.disabled = false;
      send.disabled = false;
    }
  }

  function timeLabel(value) {
    const elapsed = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
    return elapsed < 1 ? "just now" : elapsed < 60 ? `${elapsed}m ago` : `${Math.floor(elapsed / 60)}h ${elapsed % 60}m ago`;
  }

  async function loadMessages() {
    const fields = "id,author_id,author_name,message,created_at,expires_at";
    const createQuery = () => supabase
      .from("community_chat_messages")
      .select(supportsAdminBadges ? `${fields},author_is_admin` : fields)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(100);
    let { data, error } = await createQuery();
    if (supportsAdminBadges && error?.code === "42703" && error.message?.includes("author_is_admin")) {
      supportsAdminBadges = false;
      console.warn("Community chat moderation migration is missing; loading messages without admin badges.", error);
      ({ data, error } = await createQuery());
    }
    if (error) {
      status.textContent = "Chat is not ready yet. Please try again later.";
      console.error("Community chat could not be loaded.", error);
      return;
    }
    if (status.textContent === "Chat is not ready yet. Please try again later.") {
      status.textContent = "";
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
      if (item.author_is_admin) {
        const badge = document.createElement("span");
        badge.className = "community-chat-admin-badge";
        badge.setAttribute("role", "img");
        badge.setAttribute("aria-label", "Administrator");
        badge.textContent = "✦ ADMIN";
        heading.append(badge);
      }
      const body = document.createElement("p");
      body.textContent = item.message;
      row.append(heading, body);
      if (isAdmin) {
        const actions = document.createElement("div");
        actions.className = "community-chat-message-actions";
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Delete";
        remove.setAttribute("aria-label", `Delete message from ${item.author_name}`);
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          const { error } = await supabase.from("community_chat_messages").delete().eq("id", item.id);
          if (error) {
            remove.disabled = false;
            status.textContent = `Message could not be deleted: ${error.message}`;
            console.error("Community chat message could not be deleted.", error);
            return;
          }
          status.textContent = "Message deleted.";
          await loadMessages();
        });
        actions.append(remove);
        if (!item.author_is_admin) {
          const duration = document.createElement("select");
          duration.setAttribute("aria-label", `Restriction length for ${item.author_name}`);
          [
            ["15", "15 minutes"],
            ["60", "1 hour"],
            ["1440", "24 hours"],
            ["10080", "7 days"],
          ].forEach(([value, label]) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            duration.append(option);
          });
          const restrict = document.createElement("button");
          restrict.type = "button";
          restrict.textContent = "Restrict";
          restrict.setAttribute("aria-label", `Restrict ${item.author_name} from posting`);
          restrict.addEventListener("click", async () => {
            restrict.disabled = true;
            const { error } = await supabase.rpc("admin_restrict_community_chat_user", {
              p_user_id: item.author_id,
              p_duration_minutes: Number(duration.value),
            });
            restrict.disabled = false;
            if (error) {
              status.textContent = error.code === "PGRST202" && error.message.includes("admin_restrict_community_chat_user")
                ? "Posting restrictions are not set up yet. Run supabase-migration-community-chat-moderation.sql in the Supabase SQL Editor."
                : `Posting restriction could not be applied: ${error.message}`;
              console.error("Community chat posting restriction could not be applied.", error);
              return;
            }
            status.textContent = `${item.author_name} is restricted from posting for ${duration.selectedOptions[0].textContent}.`;
          });
          actions.append(duration, restrict);
        }
        row.append(actions);
      }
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
    isAdmin = currentUser?.app_metadata?.role === "admin";
    form.dataset.restricted = "false";
    updateComposerAccess();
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
      updateComposerAccess();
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
      const restriction = error.message.match(/Your chat posting restriction is active until (\d+)/);
      if (restriction) {
        form.dataset.restricted = "true";
        updateComposerAccess();
        status.textContent = `Posting is restricted until ${new Date(Number(restriction[1]) * 1000).toLocaleString()}.`;
        return;
      }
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
    isAdmin = currentUser?.app_metadata?.role === "admin";
    form.dataset.restricted = "false";
    updateComposerAccess();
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
