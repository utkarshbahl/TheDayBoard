import { APP_DOWNLOAD, SITE_SETTING_KEYS, TABLES } from "./config.js";
import { SITE_SECTIONS } from "./site-sections.js";


// Every section explained inside the one About bubble, straight from the
// central registry so a new section only needs its `about` line there.
const sectionsHost = document.getElementById("aboutSections");
for (const section of SITE_SECTIONS) {
  if (!section.about || !section.path) continue;
  const row = document.createElement("a");
  row.className = "about-section-row";
  row.href = section.path;
  if (section.visibilityKey) row.dataset.feature = section.visibilityKey;
  const name = document.createElement("strong");
  name.textContent = section.navigation?.label ?? section.verticalNavigation?.label ?? section.quickNavigation?.label ?? section.title;
  const text = document.createElement("span");
  text.textContent = section.about;
  row.append(name, text);
  sectionsHost.append(row);
}

const button = document.getElementById("androidApkButton");
document.getElementById("androidApkNote").textContent = APP_DOWNLOAD.androidNote;
document.getElementById("iphoneNote").textContent = APP_DOWNLOAD.iphoneNote;
document.getElementById("iphoneSteps").innerHTML = APP_DOWNLOAD.iphoneSteps.map((step) => `<li>${step}</li>`).join("");
button.textContent = APP_DOWNLOAD.androidComingSoon;

try {
  const { supabase } = await import("./supabase.js");
  const { data } = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.androidApkUrl).maybeSingle();
  const url = String(data?.value || "").trim() || APP_DOWNLOAD.androidUrl;
  if (/^https:\/\/\S+$/i.test(url) || /^\/\S+$/.test(url)) {
    button.href = url;
    button.removeAttribute("aria-disabled");
    button.classList.remove("is-disabled");
    button.textContent = APP_DOWNLOAD.androidReady;
  }
} catch {
  button.href = APP_DOWNLOAD.androidUrl;
  button.removeAttribute("aria-disabled");
  button.classList.remove("is-disabled");
  button.textContent = APP_DOWNLOAD.androidReady;
}
