// Client error monitoring (v829): reports uncaught errors and
// unhandled rejections to Admin > System Health so breakage is seen
// without waiting for a screenshot. Message/page/source only — never
// user content, form values, or message text. Deduped per page and
// capped (MONITORING in config.js); reporting failures are silent and
// never throw into the page.
import { MONITORING, RPCS, siteConfig } from "./config.js";
let cfg = null; void siteConfig().then((v) => { cfg = v; }).catch(() => {});

const seen = new Set();
let sent = 0;

function report(kind, message, source) {
  try {
    const cleanMessage = String(message || "Unknown error")
      .slice(0, MONITORING.messageMaxLength);
    // Browser noise that is not site breakage.
    if (/ResizeObserver loop|Script error\.?$/.test(cleanMessage)) return;
    const page = location.pathname.slice(0, MONITORING.pageMaxLength);
    const key = `${kind}|${page}|${cleanMessage}`;
    if (seen.has(key) || sent >= MONITORING.maxReportsPerPage) return;
    seen.add(key);
    sent += 1;
    if (!cfg) return;
    void fetch(`${cfg.supabaseUrl}/rest/v1/rpc/${RPCS.recordClientError}`, {
      method: "POST",
      keepalive: true,
      headers: {
        apikey: cfg.supabaseAnonKey,
        Authorization: `Bearer ${cfg.supabaseAnonKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_kind: kind,
        p_message: cleanMessage,
        p_page: page,
        p_source: String(source || "").slice(0, MONITORING.sourceMaxLength),
      }),
    }).catch(() => {});
  } catch {}
}

window.addEventListener("error", (event) => {
  if (event.message) {
    report("error", event.message,
      event.filename ? `${event.filename}:${event.lineno || 0}` : "");
  }
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  report("rejection", reason?.message || String(reason || "Unhandled rejection"), "");
});
