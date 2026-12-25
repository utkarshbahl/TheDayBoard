import { supabase } from "./supabase.js";
import { PEOPLE, PRESENCE, SITE_ORIGIN, STORAGE_KEYS, TABLES, RPCS, SITE_SETTING_KEYS } from "./config.js";
import { fetchProfileStatuses, isSafeAvatarUrl, profileStatusLabel } from "./profile-utils.js?v=20261225-closefriends399";
import { ensureUsername } from "./username-gate.js?v=20261225-closefriends399";
import { fetchPresence, isPresenceOnline } from "./presence.js?v=20261225-closefriends399";

const CF = PEOPLE.closeFriends.labels;
const fill = (text, values) => Object.entries(values)
  .reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), text);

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

    // One conversation-ensure path for Message, Jam invite and Call.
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

    /* ---------- Close friends circle (private own list) ---------- */
    const circleEl = document.querySelector("#closeFriends");
    let circle = { enabled: false, closeFriendsOnly: false, friends: [] };
    let callsEnabled = true;
    let circleBusy = false;
    const circleStatus = document.createElement("p");
    circleStatus.className = "close-friends-status";
    circleStatus.setAttribute("role", "status");

    const renderCircle = async () => {
      if (!circleEl) return;
      circleEl.hidden = !circle.enabled;
      if (!circle.enabled) return;
      const ids = circle.friends.map((friend) => friend.friendId);
      const [presence, statuses] = await Promise.all([
        fetchPresence(supabase, ids),
        fetchProfileStatuses(supabase, ids),
      ]);
      const title = document.createElement("h3");
      title.id = "closeFriendsTitle";
      title.className = "conversation-list-title close-friends-title";
      title.textContent = CF.title;
      const intro = document.createElement("p");
      intro.className = "close-friends-intro";
      intro.textContent = CF.intro;
      const addForm = document.createElement("form");
      addForm.className = "close-friends-add";
      const addInput = document.createElement("input");
      addInput.type = "text";
      addInput.autocomplete = "off";
      addInput.autocapitalize = "off";
      addInput.spellcheck = false;
      addInput.maxLength = 25;
      addInput.placeholder = CF.addPlaceholder;
      addInput.setAttribute("aria-label", CF.addPlaceholder);
      const addButton = document.createElement("button");
      addButton.type = "submit";
      addButton.className = "close-friends-action";
      addButton.textContent = CF.add;
      addForm.append(addInput, addButton);
      addForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (circleBusy) return;
        const username = addInput.value.trim().replace(/^@+/, "").toLowerCase();
        if (!username) { addInput.focus(); return; }
        circleBusy = true;
        addButton.disabled = true;
        addButton.textContent = CF.adding;
        const { data, error } = await supabase.rpc(RPCS.addCloseFriend,
          { p_username: username });
        circleBusy = false;
        if (error) {
          circleStatus.textContent = CF.addFailed;
          addButton.disabled = false;
          addButton.textContent = CF.add;
          return;
        }
        await loadCircle();
        circleStatus.textContent = fill(
          data?.already ? CF.already : CF.added,
          { username: data?.username || username });
      });
      const visibility = document.createElement("button");
      visibility.type = "button";
      visibility.className = "close-friends-visibility";
      visibility.setAttribute("aria-pressed", String(circle.closeFriendsOnly));
      visibility.textContent =
        `${CF.visibilityTitle}: ${circle.closeFriendsOnly ? "On" : "Off"}`;
      visibility.title = CF.visibilityDetail;
      visibility.addEventListener("click", async () => {
        if (circleBusy) return;
        circleBusy = true;
        visibility.disabled = true;
        const next = !circle.closeFriendsOnly;
        const { error } = await supabase.rpc(RPCS.setCloseFriendsVisibility,
          { p_close_friends_only: next });
        circleBusy = false;
        if (error) {
          circleStatus.textContent = CF.visibilityFailed;
          visibility.disabled = false;
          return;
        }
        circle.closeFriendsOnly = next;
        await renderCircle();
        circleStatus.textContent = next ? CF.visibilityOn : CF.visibilityOff;
      });
      const visibilityNote = document.createElement("p");
      visibilityNote.className = "close-friends-intro";
      visibilityNote.textContent = CF.visibilityDetail;
      const list = document.createElement("div");
      list.className = "close-friends-list";
      if (!circle.friends.length) {
        const empty = document.createElement("p");
        empty.className = "close-friends-intro";
        empty.textContent = CF.empty;
        list.append(empty);
      }
      for (const friend of circle.friends) {
        const row = document.createElement("div");
        row.className = "close-friends-row";
        const copy = document.createElement("div");
        copy.className = "close-friends-copy";
        const handle = document.createElement("strong");
        handle.textContent = `@${friend.username}`;
        copy.append(handle);
        const online = presence && isPresenceOnline(presence.get(friend.friendId));
        const statusLine = profileStatusLabel(statuses.get(friend.friendId));
        const meta = [online ? PRESENCE.labels.online : "",
          statusLine].filter(Boolean).join(" · ");
        if (meta) {
          const metaEl = document.createElement("small");
          metaEl.textContent = meta;
          copy.append(metaEl);
        }
        const actions = document.createElement("div");
        actions.className = "close-friends-actions";
        const action = (label, onClick) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "close-friends-action";
          button.textContent = label;
          button.addEventListener("click", () => void onClick(button));
          actions.append(button);
          return button;
        };
        action(CF.message, async () => {
          try {
            const id = await ensureConversation(friend.friendId);
            location.href = `/people?c=${encodeURIComponent(id)}`;
          } catch { circleStatus.textContent = CF.jamFailed; }
        });
        action(CF.jamInvite, async (button) => {
          if (circleBusy) return;
          let code = null;
          try { code = sessionStorage.getItem(STORAGE_KEYS.jamRoom); }
          catch { /* storage unavailable */ }
          if (!code) { circleStatus.textContent = CF.jamNoRoom; return; }
          circleBusy = true;
          button.disabled = true;
          button.textContent = CF.jamInviting;
          try {
            const { data: room } = await supabase
              .from(TABLES.listeningRooms).select("code,expires_at")
              .eq("code", code).maybeSingle();
            if (!room || new Date(room.expires_at).getTime() <= Date.now()) {
              circleStatus.textContent = CF.jamNoRoom;
              return;
            }
            const conversationId = await ensureConversation(friend.friendId);
            const url = `${SITE_ORIGIN}/listen?room=${encodeURIComponent(code)}`;
            const { error } = await supabase.from(TABLES.directMessages)
              .insert({
                conversation_id: conversationId,
                sender_id: session.user.id,
                body: fill(CF.jamMessage, { url }),
              });
            if (error) throw error;
            void supabase.rpc(RPCS.recordCloseFriendInvite,
              { p_friend_id: friend.friendId, p_kind: "jam" })
              .then(() => {}, () => {});
            circleStatus.textContent = fill(CF.jamInvited,
              { username: friend.username });
          } catch {
            circleStatus.textContent = CF.jamFailed;
          } finally {
            circleBusy = false;
            button.disabled = false;
            button.textContent = CF.jamInvite;
          }
        });
        if (callsEnabled) {
          action(CF.callInvite, async (button) => {
            if (circleBusy) return;
            circleBusy = true;
            button.disabled = true;
            try {
              const conversationId = await ensureConversation(friend.friendId);
              const mod = await import("./message-calls.js?v=20261225-closefriends399");
              const calls = mod.initGlobalCalls({ supabase, session });
              const started = await calls.startCallTo({
                conversation_id: conversationId,
                peer_id: friend.friendId,
                username: friend.username,
                display_name: friend.displayName,
                avatar_url: friend.avatarUrl,
              }, "voice");
              if (!started) throw new Error("call not started");
              void supabase.rpc(RPCS.recordCloseFriendInvite,
                { p_friend_id: friend.friendId, p_kind: "call" })
                .then(() => {}, () => {});
            } catch {
              circleStatus.textContent = CF.callFailed;
            } finally {
              circleBusy = false;
              button.disabled = false;
            }
          });
        }
        action(CF.remove, async (button) => {
          if (circleBusy) return;
          circleBusy = true;
          button.disabled = true;
          const { error } = await supabase.rpc(RPCS.removeCloseFriend,
            { p_friend_id: friend.friendId });
          circleBusy = false;
          if (error) {
            circleStatus.textContent = CF.removeFailed;
            button.disabled = false;
            return;
          }
          await loadCircle();
          circleStatus.textContent = fill(CF.removed,
            { username: friend.username });
        });
        row.append(copy, actions);
        list.append(row);
      }
      circleEl.replaceChildren(title, intro, addForm, visibility,
        visibilityNote, list, circleStatus);
    };
    const loadCircle = async () => {
      if (!circleEl) return;
      const [{ data, error }, callSetting] = await Promise.all([
        supabase.rpc(RPCS.myCloseFriends),
        supabase.from(TABLES.siteSettings).select("value")
          .eq("key", SITE_SETTING_KEYS.privateMessageCallsEnabled)
          .maybeSingle(),
      ]);
      callsEnabled = callSetting.data?.value !== "false";
      if (error || !data) { circleEl.hidden = true; return; }
      circle = {
        enabled: Boolean(data.enabled),
        closeFriendsOnly: Boolean(data.closeFriendsOnly),
        friends: Array.isArray(data.friends) ? data.friends : [],
      };
      await renderCircle();
    };
    void loadCircle();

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
      if (circle.enabled && person.id !== session.user.id) {
        const addButton = document.createElement("button");
        addButton.type = "button";
        addButton.className = "close-friends-action";
        addButton.textContent = `${CF.title}: ${CF.add}`;
        addButton.addEventListener("click", async () => {
          addButton.disabled = true;
          const { data: added, error: addError } = await supabase
            .rpc(RPCS.addCloseFriend, { p_username: person.username });
          if (addError) {
            status.textContent = CF.addFailed;
            addButton.disabled = false;
            return;
          }
          await loadCircle();
          status.textContent = fill(added?.already ? CF.already : CF.added,
            { username: person.username });
        });
        result.append(addButton);
      }
      result.hidden = false;
      status.textContent = "Profile found.";
    });
  }
}
