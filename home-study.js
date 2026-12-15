import { supabase } from "./supabase.js";

const strip = document.getElementById("homeStudyStrip");
if (strip) {
  const countEl = document.getElementById("homeStudyCount");
  const pulseDetailEl = document.getElementById("homeStudyPulseDetail");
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
    const [{ data: pulse }, { data: { session } }] = await Promise.all([
      supabase.rpc("get_study_pulse"),
      supabase.auth.getSession(),
    ]);

    if (pulse && typeof pulse.studying_now === "number") {
      countEl.textContent = pulse.studying_now
        ? `${pulse.studying_now} focusing now`
        : "Open Study Room";
      if (pulseDetailEl) {
        pulseDetailEl.textContent = `${pulse.total_minutes_today ?? 0}m focused on campus today · sync timer →`;
      }
    }

    if (session) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const { data: mine } = await supabase
        .from("user_countdowns")
        .select("title, target_date")
        .eq("user_id", session.user.id)
        .gte("target_date", todayIso)
        .order("target_date", { ascending: true })
        .limit(1);

      if (mine && mine.length) {
        countdownEl.textContent = mine[0].title;
        countdownSubEl.textContent = `${daysLabel(mine[0].target_date)} · synced to your account`;
        return;
      }
    }

    countdownEl.textContent = "Add a date";
    countdownSubEl.textContent = "Private synced countdowns for your account →";
  }

  void loadHomeStudyStrip().catch(() => {});
}
