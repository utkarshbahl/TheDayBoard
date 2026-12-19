import { supabase } from "./supabase.js";
import { TABLES } from "./config.js";

const form = document.querySelector("#peopleSearchForm");
if (form) {
  const input = document.querySelector("#peopleUsername");
  const status = document.querySelector("#peopleStatus");
  const result = document.querySelector("#peopleResult");
  let session = null;
  const auth = await supabase.auth.getSession();
  session = auth.data?.session ?? null;
  if (!session) {
    status.textContent = "Sign in to search.";
    form.querySelector("button").disabled = true;
    const link = document.createElement("a"); link.href = "signin.html?return=people.html"; link.textContent = "Sign in"; status.append(" ", link);
  } else {
    const ownProfileResult = await supabase.from("user_profiles").select("username").eq("id", session.user.id).maybeSingle();
    const hasUsername = Boolean(ownProfileResult.data?.username?.trim());
    status.textContent = hasUsername ? "Search by exact username." : "Create a profile with an @username before messaging.";
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const username = input.value.trim().replace(/^@+/, "").toLowerCase();
      result.hidden = true;
      status.textContent = "Searching…";
      if (!/^[a-z0-9][a-z0-9._-]{1,22}[a-z0-9]$/.test(username)) { status.textContent = "Enter a valid username with 3–24 characters."; return; }
      const { data, error } = await supabase.rpc("lookup_profile_by_username", { p_username: username });
      if (error) { status.textContent = `Search failed: ${error.message}`; return; }
      const person = data?.[0];
      if (!person) { status.textContent = `No discoverable profile found for @${username}.`; return; }
      const setting = await supabase.from(TABLES.siteSettings).select("value").eq("key", "private_messages_enabled").maybeSingle();
      result.replaceChildren();
      const avatar = document.createElement("div"); avatar.className = "person-avatar";
      if (person.avatar_url) { const img = document.createElement("img"); img.src = person.avatar_url; img.alt = ""; avatar.append(img); }
      else avatar.textContent = (person.display_name || person.username).slice(0, 2).toUpperCase();
      const copy = document.createElement("div"); copy.className = "person-copy";
      const name = document.createElement("h2"); name.textContent = person.display_name || `@${person.username}`;
      const handle = document.createElement("p"); handle.textContent = `@${person.username}`; copy.append(name, handle);
      const button = document.createElement("button"); button.type = "button"; button.textContent = hasUsername ? "Message" : "Create profile first";
      button.disabled = setting.data?.value === "false" || person.id === session.user.id;
      if (person.id === session.user.id) button.textContent = "Your profile";
      if (setting.data?.value === "false") button.title = "Messaging is currently disabled.";
      button.addEventListener("click", async () => {
        if (!hasUsername) { location.href = "profile.html?return=people.html"; return; }
        button.disabled = true;
        const ids = [session.user.id, person.id].sort();
        let { data: conversation, error: createError } = await supabase.from("direct_conversations").insert({ user_one: ids[0], user_two: ids[1] }).select("id").maybeSingle();
        if (createError?.code === "23505") {
          const existing = await supabase.from("direct_conversations").select("id").eq("user_one", ids[0]).eq("user_two", ids[1]).maybeSingle();
          conversation = existing.data; createError = existing.error;
        }
        if (createError || !conversation) { status.textContent = `Could not open conversation: ${createError?.message || "Please try again."}`; button.disabled = false; return; }
        location.href = `people.html?c=${encodeURIComponent(conversation.id)}`;
      });
      result.append(avatar, copy, button); result.hidden = false;
      status.textContent = "Profile found.";
    });
  }
}
