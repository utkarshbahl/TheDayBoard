// Central live updates: subscribe to Supabase realtime changes for the
// given tables and re-run the page's own loader, so open pages (desktop
// or the installed mobile app) refresh themselves without a restart.
// Also reloads when the tab/app becomes visible again, which covers
// missed events while backgrounded. Tables must be in the
// supabase_realtime publication (see
// database/migrations/supabase-migration-live-updates.sql); until then
// the visibility reload still applies.
import { TIMEOUTS } from "./config.js";
export async function watchTables(tables, reload) {
  let timer = null;
  const scheduleReload = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const result = reload();
        if (result?.catch) result.catch((error) => console.warn("Live reload failed.", error));
      } catch (error) {
        console.warn("Live reload failed.", error);
      }
    }, TIMEOUTS.liveReloadDebounceMs);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleReload();
  });
  try {
    const { supabase } = await import("./supabase.js");
    const channel = supabase.channel(`live-${tables.join("-")}-${Math.random().toString(36).slice(2, 8)}`);
    tables.forEach((table) => {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, scheduleReload);
    });
    channel.subscribe();
  } catch (error) {
    console.warn("Live updates unavailable; reload on focus still applies.", error);
  }
}

// service-tables.js builds the mess/bus card views once from the
// source tables. After a live data change, clear those views and
// re-run it so the cards match the new tables.
export async function rebuildServiceViews() {
  // Refresh in place: old views stay visible while the new module loads;
  // only the stale children are removed once the new ones are built.
  const stale = [];
  document.querySelectorAll("[data-service-view], [data-mobile-view]").forEach((el) => {
    stale.push(...el.children);
  });
  // Drop toggle listeners from the previous run before re-adding them.
  ["menuToggle", "busScheduleToggle"].forEach((id) => {
    const toggle = document.getElementById(id);
    if (toggle) toggle.replaceWith(toggle.cloneNode(true));
  });
  await import(`./service-tables.js?live=${Date.now()}`);
  stale.forEach((node) => node.remove());
}
