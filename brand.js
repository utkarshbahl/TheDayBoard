const FALLBACK_NAME = "TheDayBoard";
const ANNOUNCEMENT_DISMISS_KEY = "dayboard-announcement-dismissed";
const SITE_SETTINGS_CACHE_KEY = "dayboard-site-settings-v1";

const applyText = (selector, value, fallback) => {
  if (!value || value === fallback) return;
  document.querySelectorAll(selector).forEach((element) => {
    element.textContent = value;
  });
};

export const applySiteIdentity = ({ site_name } = {}) => {
  applyText("[data-site-name]", site_name, FALLBACK_NAME);
  document.querySelectorAll(".brand-mark").forEach((image) => {
    image.alt = site_name || FALLBACK_NAME;
  });
};

const announcementStyle = document.createElement("style");
announcementStyle.textContent = `.site-announcement{display:flex;align-items:flex-start;gap:14px;max-width:1116px;margin:14px auto 0;padding:13px 16px;border:1px solid var(--accent);border-radius:8px;background:var(--surface);color:var(--ink);font-size:13px;line-height:1.5}.site-announcement.is-important{background:var(--accent)}.site-announcement strong{display:block;margin-bottom:2px;font-size:10px;letter-spacing:1px;text-transform:uppercase}.site-announcement p{margin:0;flex:1}.site-announcement a{font-weight:800;color:inherit;text-decoration:underline;text-underline-offset:3px}.site-announcement button{flex:0 0 auto;align-self:flex-start;margin:0 -3px 0 0;border:0;background:transparent;color:inherit;font:800 18px/1 Manrope;cursor:pointer;padding:0 2px}@media(max-width:700px){.site-announcement{margin:10px 21px 0}}`;
document.head.append(announcementStyle);

const showAnnouncement = ({ announcement_text, announcement_visible, announcement_important, announcement_link, announcement_expires } = {}) => {
  document.querySelectorAll(".site-announcement").forEach((banner) => banner.remove());
  const text = String(announcement_text || "").trim();
  if (!text || announcement_visible !== "true") return;
  if (announcement_expires && new Date(announcement_expires).getTime() <= Date.now()) return;
  try {
    if (localStorage.getItem(ANNOUNCEMENT_DISMISS_KEY) === text) return;
  } catch (error) {
    console.error("Announcement preference could not be read.", error);
  }
  const banner = document.createElement("aside");
  banner.className = `site-announcement${announcement_important === "true" ? " is-important" : ""}`;
  banner.setAttribute("role", "status");
  const safeText = text.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
  const link = String(announcement_link || "").trim();
  const safeLink = /^(https:\/\/|\/(?!\/)|[a-z0-9-]+\.html(?:[?#].*)?$)/i.test(link) ? link : "";
  banner.innerHTML = `<p><strong>${announcement_important === "true" ? "Important update" : "Campus update"}</strong>${safeText}${safeLink ? ` <a href="${safeLink.replace(/"/g, "&quot;")}">Open details</a>` : ""}</p><button type="button" aria-label="Dismiss announcement">&times;</button>`;
  banner.querySelector("button").addEventListener("click", () => {
    try { localStorage.setItem(ANNOUNCEMENT_DISMISS_KEY, text); } catch (error) { console.error("Announcement preference could not be saved.", error); }
    banner.remove();
  });
  document.querySelector("main")?.prepend(banner);
};

const applySiteSettings = (settings) => {
  applySiteIdentity(settings);
  showAnnouncement(settings);
};

const applyCachedSiteSettings = () => {
  try {
    const settings = JSON.parse(localStorage.getItem(SITE_SETTINGS_CACHE_KEY) || "null");
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return;
    applySiteSettings(settings);
  } catch (error) {
    console.warn("Saved site settings could not be read.", error);
  }
};

export async function loadSiteIdentity() {
  let supabase;
  try {
    ({ supabase } = await import("./supabase.js"));
  } catch (error) {
    console.error("Supabase client could not be loaded for site settings.", error);
    return;
  }
  const { data, error } = await supabase.from("site_settings").select("key, value");
  if (error) {
    console.warn(
      "Site identity could not be loaded, showing the default name.",
      error.message,
    );
    return;
  }
  const identity = Object.fromEntries(
    (data ?? []).map((row) => [row.key, row.value]),
  );
  applySiteSettings(identity);
  try {
    localStorage.setItem(SITE_SETTINGS_CACHE_KEY, JSON.stringify(identity));
  } catch (storageError) {
    console.warn("Site settings could not be cached.", storageError);
  }
}

applyCachedSiteSettings();
void loadSiteIdentity().catch((error) => console.error("Site identity could not be loaded.", error));
