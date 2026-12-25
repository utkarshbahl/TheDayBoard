import { supabase } from "./supabase.js";
import { TABLES, RPCS, SITE_SETTING_KEYS } from "./config.js";
import { fetchProfileStatuses, isSafeAvatarUrl, profileStatusLabel } from "./profile-utils.js?v=20261225-teamchallengesmutedurations407";
import { ensureUsername } from "./username-gate.js?v=20261225-teamchallengesmutedurations407";
import { fetchPresence, isPresenceOnline } from "./presence.js?v=20261225-teamchallengesmutedurations407";

const form = document.querySelector("#peopleSearchForm");
if (form) {
  const input = document.querySelector("#peopleUsername");
  const status = document.querySelector("#peopleStatus");
  const result = document.querySelector("#peopleResult");
  let session = null;
  const auth = await supabase.auth.getSession();
  session = auth.data?.session ?? null;
  if (!session) {
    // No sign-in prompt here: nav guard sends signed-out visitors
    // to /signin; this state is only a transient session check.
    status.textContent = "Loading…";
    form.querySelector("button").disabled = true;
  } else {
    const hasUsername = await ensureUsername({ supabase, user: session.user });

    // One conversation-ensure path for Message.
    const ensureConversation = async (peerId) => {
      const ids = [session.user.id, peerId].sort();
      let { data: conversation, error } = await supabase
        .from(TABLES.directConversations)
        .insert({ user_one: ids[0], user_two: ids[1] })
        .select("id").maybeSingle();
      if (error?.code === "23505") {
        const existing = await supabase.from(TABLES.directConversations)
          .select("id").eq("user_one", ids[0]).eq("user_two", ids[1])
          .maybeSingle();
        conversation = existing.data; error = existing.error;
      }
      if (error || !conversation) throw error || new Error("no conversation");
      return conversation.id;
    };

    let searchSeq = 0;
    status.textContent = "Search by exact username.";
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const seq = ++searchSeq;
      const username = input.value.trim().replace(/^@+/, "").toLowerCase();
      result.hidden = true;
      status.textContent = "Searching…";
      if (!/^[a-z0-9][a-z0-9._-]{1,22}[a-z0-9]$/.test(username)) { status.textContent = "Enter a valid username with 3–24 characters."; return; }
      const { data, error } = await supabase.rpc(RPCS.lookupProfileByUsername, { p_username: username });
      if (seq !== searchSeq) return;
      if (error) { status.textContent = `Search failed: ${error.message}`; return; }
      const person = data?.[0];
      if (!person) { status.textContent = `No discoverable profile found for @${username}.`; return; }
      const [setting, statuses] = await Promise.all([
        supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.privateMessagesEnabled).maybeSingle(),
        fetchProfileStatuses(supabase, [person.id]),
      ]);
      if (seq !== searchSeq) return;
      result.replaceChildren();
      const avatar = document.createElement("div"); avatar.className = "person-avatar";
      if (person.avatar_url && isSafeAvatarUrl(person.avatar_url)) { const img = document.createElement("img"); img.src = person.avatar_url; img.alt = ""; avatar.append(img); }
      else avatar.textContent = (person.display_name || person.username).slice(0, 2).toUpperCase();
      const copy = document.createElement("div"); copy.className = "person-copy";
      const name = document.createElement("h2"); name.textContent = person.display_name || `@${person.username}`;
      const handle = document.createElement("p"); handle.textContent = `@${person.username}`; copy.append(name, handle);
      const statusLine = profileStatusLabel(statuses.get(person.id));
      if (statusLine) {
        const statusText = document.createElement("p");
        statusText.className = "person-status";
        statusText.textContent = statusLine;
        copy.append(statusText);
      }
      const button = document.createElement("button"); button.type = "button"; button.textContent = "Message";
      button.disabled = Boolean(setting.error) || setting.data?.value === "false" || person.id === session.user.id;
      if (person.id === session.user.id) button.textContent = "Your profile";
      if (setting.data?.value === "false") button.title = "Messaging is currently disabled.";
      button.addEventListener("click", async () => {
        if (!hasUsername) return;
        button.disabled = true;
        try {
          const conversationId = await ensureConversation(person.id);
          location.href = `/people?c=${encodeURIComponent(conversationId)}`;
        } catch (createError) {
          status.textContent = `Could not open conversation: ${createError?.message || "Please try again."}`;
          button.disabled = false;
        }
      });
      result.append(avatar, copy, button);
      result.hidden = false;
      status.textContent = "Profile found.";
    });
  }
}
