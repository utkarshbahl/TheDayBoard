export async function watchTables(tables, reload) {
  let timer = null;
  let channel = null;
  let supabaseClient = null;
  const scheduleReload = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const result = reload();
        if (result?.catch) result.catch((error) => console.warn("Live reload failed.", error));
      } catch (error) {
        console.warn("Live reload failed.", error);
      }
    }, 400);
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") scheduleReload();
  };
  document.addEventListener("visibilitychange", onVisibility);

  const cleanup = () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    if (channel && supabaseClient) {
      try { supabaseClient.removeChannel(channel); } catch {}
      channel = null;
    }
  };
  window.addEventListener("pagehide", cleanup, { once: true });

  try {
    const { supabase } = await import("./supabase.js");
    supabaseClient = supabase;
    channel = supabase.channel(`live-${tables.join("-")}-${Math.random().toString(36).slice(2, 8)}`);
    tables.forEach((table) => {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, scheduleReload);
    });
    channel.subscribe();
  } catch (error) {
    console.warn("Live updates unavailable; reload on focus still applies.", error);
  }
  return cleanup;
}

export async function rebuildServiceViews() {
  document.querySelectorAll("[data-service-view], [data-mobile-view]").forEach((el) => {
    el.replaceChildren();
  });
  ["menuToggle", "busScheduleToggle"].forEach((id) => {
    const toggle = document.getElementById(id);
    if (toggle) toggle.replaceWith(toggle.cloneNode(true));
  });
  const mod = await import("./service-tables.js");
  if (typeof mod.initServiceTables === "function") {
    mod.initServiceTables();
  }
}
