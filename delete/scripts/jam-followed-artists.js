// Jam followed artists (v628 BIG): your own
// followed artist names only, never public.
// Follow by typing a name or from the song now
// playing in your room (its subtitle, the same
// artist text the artist page uses), search your
// own list, unfollow, and tap an artist to fill
// the room song search with that name through
// the existing search input. No follower counts.
// Copy and limits central in
// LISTENING.followedArtists. Signed-out hides
// the panel (no sign-in prompt); text renders
// with textContent only.
import { RPCS, TABLES, CHANNELS, LISTENING }
  from "./config.js";
import { supabase } from "./supabase.js";

const FA = LISTENING.followedArtists ?? {};
const panel = document.querySelector(
  "#jamFollowedArtists");
if (panel) {
  const fill = (text, values) => Object.entries(values)
    .reduce((out, [key, value]) => out.replaceAll(
      `{${key}}`, String(value ?? "")), text ?? "");
  // Pure helpers (unit-tested by extraction):
  // name cleaning and own-list search match.
  function cleanArtistName(value, cfg) {
    const name = String(value ?? "")
      .replace(/\s+/g, " ").trim();
    if (!name || name.length
        > (Number(cfg?.nameMaxLength) || 80)) {
      return "";
    }
    return name;
  }
  function followedSortItems(items, sort) {
    return [...(items ?? [])].sort((a, b) =>
      sort === "az"
        ? String(a.artist ?? "")
            .localeCompare(String(b.artist ?? ""))
        : String(b.createdAt ?? "")
            .localeCompare(String(a.createdAt ?? ""))
          || String(a.artist ?? "")
            .localeCompare(String(b.artist ?? "")));
  }
  function followedMatches(item, query) {
    const key = String(query ?? "").trim().toLowerCase();
    if (!key) return true;
    return String(item?.artist ?? "").toLowerCase()
      .includes(key);
  }

  panel.innerHTML = `
    <h2 class="listen-section-title" data-fa-title></h2>
    <p class="listen-status" data-fa-intro></p>
    <form class="listen-form" data-fa-form>
      <input name="artist" data-fa-name autocomplete="off">
      <button class="listen-btn listen-btn-primary" type="submit" data-fa-follow></button>
      <button class="listen-btn" type="button" data-fa-now></button>
    </form>
    <p class="listen-status" role="status" data-fa-message></p>
    <form class="listen-form" data-fa-search-row>
      <input type="search" data-fa-search>
    </form>
    <div data-fa-sort-row role="group"></div>
    <div data-fa-list></div>`;
  const q = (sel) => panel.querySelector(sel);
  q("[data-fa-title]").textContent = FA.title ?? "";
  q("[data-fa-intro]").textContent = FA.intro ?? "";
  const form = q("[data-fa-form]");
  const nameInput = q("[data-fa-name]");
  nameInput.placeholder = FA.namePlaceholder ?? "";
  nameInput.maxLength = FA.nameMaxLength ?? 80;
  nameInput.setAttribute("aria-label", FA.nameLabel ?? "");
  const followButton = q("[data-fa-follow]");
  followButton.textContent = FA.followLabel ?? "";
  const nowButton = q("[data-fa-now]");
  nowButton.textContent = FA.followNowLabel ?? "";
  const message = q("[data-fa-message]");
  const searchRow = q("[data-fa-search-row]");
  const searchInput = q("[data-fa-search]");
  searchInput.placeholder = FA.searchPlaceholder ?? "";
  searchInput.maxLength = FA.searchMaxLength ?? 80;
  searchInput.setAttribute("aria-label", FA.searchLabel ?? "");
  const sortRow = q("[data-fa-sort-row]");
  const list = q("[data-fa-list]");

  let items = [];
  let enabled = true;
  let loaded = false;
  let failed = false;
  let searchQuery = "";
  let sort = (FA.sort?.options ?? [])[0]?.[0] ?? "recent";
  let sortEnabled = true;
  let signature = "";
  const busy = new Set();

  const text = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value ?? "";
    return node;
  };
  function actionButton(label, onClick, disabled = false) {
    const button = text("button", "listen-btn", label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", onClick);
    return button;
  }

  function render() {
    form.hidden = !enabled;
    searchRow.hidden = !enabled || !items.length;
    if (!enabled) {
      searchQuery = "";
      if (searchInput.value) searchInput.value = "";
    }
    if (!enabled || !sortEnabled) {
      sort = (FA.sort?.options ?? [])[0]?.[0] ?? "recent";
    }
    sortRow.replaceChildren();
    sortRow.hidden = !enabled || !sortEnabled
      || !items.length;
    if (!sortRow.hidden) {
      const sortLabel = text("span", "listen-status",
        FA.sort?.label ?? "");
      sortRow.append(sortLabel,
        document.createTextNode(" "));
      for (const [value, label] of FA.sort?.options ?? []) {
        const chip = actionButton(
          value === sort ? `${label} \u2713` : label,
          () => {
            if (value === sort) return;
            sort = value;
            render();
            void supabase.rpc(
              RPCS.recordJamFollowedArtistsSort)
              .then(() => {}, () => {});
          });
        chip.setAttribute("aria-pressed",
          String(value === sort));
        sortRow.append(chip,
          document.createTextNode(" "));
      }
    }
    list.replaceChildren();
    if (!loaded) {
      list.append(text("p", "listen-status",
        FA.loading ?? ""));
      return;
    }
    if (failed && !items.length) {
      list.append(text("p", "listen-status",
        FA.unavailable ?? ""));
      list.append(actionButton(FA.retryLabel ?? "Try again",
        () => void load(false, true)));
      return;
    }
    if (!enabled) {
      list.append(text("p", "listen-status",
        FA.featureOff ?? ""));
    }
    const visible = followedSortItems(items
      .filter((item) => followedMatches(item,
        enabled ? searchQuery : "")), sort);
    if (!visible.length) {
      list.append(text("p", "listen-status",
        items.length ? (FA.emptySearch ?? "")
          : (FA.empty ?? "")));
      return;
    }
    for (const item of visible) {
      const row = text("p", "listen-status", "");
      if (enabled) {
        const tap = actionButton(item.artist, () => {
          const input = document.querySelector(
            "[data-search] input");
          if (!input) {
            message.textContent = FA.joinRoomFirst ?? "";
            return;
          }
          input.value = item.artist;
          input.dispatchEvent(new Event("input",
            { bubbles: true }));
          input.scrollIntoView?.({ block: "nearest" });
          input.focus();
          void supabase.rpc(
            RPCS.recordJamFollowedArtistSearch)
            .then(() => {}, () => {});
        });
        tap.setAttribute("aria-label",
          fill(FA.searchSongsLabel, { artist: item.artist }));
        row.append(tap, document.createTextNode(" "));
      } else {
        row.append(document.createTextNode(
          `${item.artist} `));
      }
      row.append(actionButton(FA.unfollowLabel, async () => {
        if (busy.has(item.id)) return;
        busy.add(item.id);
        render();
        const { data, error } = await supabase.rpc(
          RPCS.unfollowJamArtist, { p_id: item.id });
        busy.delete(item.id);
        if (error || data?.ok === false) {
          message.textContent = FA.unfollowFailed ?? "";
          render();
          return;
        }
        message.textContent = FA.unfollowed ?? "";
        await load(false, true);
      }, busy.has(item.id)));
      list.append(row);
    }
  }

  async function load(countView = false, force = false) {
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        panel.hidden = true;
        return;
      }
      const { data: result, error } = await supabase.rpc(
        RPCS.myJamFollowedArtists,
        { p_count_view: countView });
      if (error) throw error;
      const next = Array.isArray(result?.artists)
        ? result.artists : [];
      const nextEnabled = result?.enabled !== false;
      const nextSortEnabled =
        result?.sortEnabled !== false;
      const nextSignature = JSON.stringify(
        [nextEnabled, nextSortEnabled, next]);
      enabled = nextEnabled;
      sortEnabled = nextSortEnabled;
      items = next;
      loaded = true;
      failed = false;
      panel.hidden = false;
      if (force || nextSignature !== signature) {
        signature = nextSignature;
        render();
      }
    } catch (error) {
      console.warn(
        "Followed artists could not load.", error);
      loaded = true;
      failed = true;
      panel.hidden = false;
      render();
    }
  }

  async function follow(rawName) {
    const name = cleanArtistName(rawName, FA);
    if (!name) {
      message.textContent = FA.followFailed ?? "";
      return;
    }
    followButton.disabled = true;
    nowButton.disabled = true;
    followButton.textContent = FA.followingLabel ?? "";
    const { data, error } = await supabase.rpc(
      RPCS.followJamArtist, { p_artist: name });
    followButton.disabled = false;
    nowButton.disabled = false;
    followButton.textContent = FA.followLabel ?? "";
    if (error || data?.ok === false) {
      message.textContent = FA.followFailed ?? "";
      render();
      return;
    }
    nameInput.value = "";
    message.textContent = data?.already
      ? (FA.alreadyFollowed ?? "") : (FA.followed ?? "");
    await load(false, true);
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void follow(nameInput.value);
  });
  nowButton.addEventListener("click", () => {
    // Now playing subtitle is the artist text (the
    // same track_subtitle the artist page uses);
    // the provider label alone means no artist.
    const subtitle = document.querySelector(
      ".listen-now .listen-queue-text small")
      ?.textContent?.trim() ?? "";
    if (!subtitle
        || subtitle === (LISTENING.search?.label ?? "")) {
      message.textContent = FA.noNowPlaying ?? "";
      return;
    }
    void follow(subtitle);
  });
  searchRow.addEventListener("submit", (event) => {
    event.preventDefault();
  });
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    render();
  });

  render();
  void (async () => {
    await load(true);
    try {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const userId = sessionData?.session?.user?.id;
      if (!userId) return;
      const base = CHANNELS?.jamFollowedArtistsLive
        || "jam-followed-artists-live";
      supabase.channel(`${base}:${userId}`)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.jamFollowedArtists },
          () => void load())
        .subscribe();
    } catch { /* polling below covers realtime failure */ }
    window.setInterval(() => {
      if (!document.hidden) void load();
    }, Math.max(5000, Number(FA.refreshMs) || 30000));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void load();
    });
  })();
}
