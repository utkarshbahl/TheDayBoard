import { supabase } from "./supabase.js";

const strip = document.getElementById("homeStudyStrip");
if (strip) {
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

  async function loadCountdown() {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      countdownEl.textContent = "Track key dates";
      countdownSubEl.textContent = "Sign in to save private countdowns";
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const { data, error } = await supabase.from("user_countdowns")
      .select("title,target_date")
      .eq("user_id", session.user.id)
      .gte("target_date", today)
      .order("target_date", { ascending: true })
      .limit(1);
    if (error) return;
    if (data?.length) {
      countdownEl.textContent = data[0].title;
      countdownSubEl.textContent = `${daysLabel(data[0].target_date)} - synced to your account`;
    } else {
      countdownEl.textContent = "Add a date";
      countdownSubEl.textContent = "Private countdowns for your account";
    }
  }

  void loadCountdown().catch(() => {});
}
