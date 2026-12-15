import { supabase } from "./supabase.js";
import { getInitials, isSafeAvatarUrl } from "./profile-utils.js";

const strip = document.getElementById("homeStudyStrip");
if (strip) {
  const peersEl = document.getElementById("homeStudyPeers");
  const countEl = document.getElementById("homeStudyCount");
  const countdownEl = document.getElementById("homeNextCountdown");
  const countdownSubEl = document.getElementById("homeNextCountdownMeta");

  const daysLabel = (dateStr) => {
    const target = new Date(`${dateStr}T00:00:00`);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Tomorrow";
    if (diff > 1) return `${diff} days left`;
    return `${Math.abs(diff)}d ago`;
  };

  async function loadHomeStudyStrip() {
    const [{ data: board }, { data: { session } }] = await Promise.all([
      supabase.rpc("get_study_board"),
      supabase.auth.getSession(),
    ]);

    if (Array.isArray(board)) {
      const active = board.filter((m) => m.is_studying);
      countEl.textContent = active.length
        ? `${active.length} studying live`
        : `${board.length} on study board`;

      const sample = (active.length ? active : board).slice(0, 4);
      peersEl.replaceChildren(
        ...sample.map((m) => {
          const dot = document.createElement("span");
          dot.className = "home-peer-avatar";
          dot.title = `${m.display_name || m.username} (@${m.username})`;
          if (m.avatar_url && isSafeAvatarUrl(m.avatar_url)) {
            const img = document.createElement("img");
            img.src = m.avatar_url;
            img.alt = "";
            dot.append(img);
          } else {
            dot.textContent = getInitials(m.display_name, m.username, "");
          }
          return dot;
        }),
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    if (session) {
      const { data: mine } = await supabase
        .from("user_countdowns")
        .select("title, target_date")
        .eq("user_id", session.user.id)
        .gte("target_date", todayIso)
        .order("target_date", { ascending: true })
        .limit(1);

      if (mine && mine.length) {
        countdownEl.textContent = mine[0].title;
        countdownSubEl.textContent = `${daysLabel(mine[0].target_date)} · synced`;
        return;
      }
    }

    const { data: shared } = await supabase.rpc("get_shared_countdowns");
    const nextShared = (shared ?? []).find((item) => item.target_date >= todayIso);
    if (nextShared) {
      countdownEl.textContent = nextShared.title;
      countdownSubEl.textContent = `${daysLabel(nextShared.target_date)} · @${nextShared.username}`;
    } else {
      countdownEl.textContent = "Add a date";
      countdownSubEl.textContent = "Sync exam or break countdowns";
    }
  }

  void loadHomeStudyStrip().catch(() => {});
}
