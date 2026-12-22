import { supabase } from "./supabase.js";
import { APP_DOWNLOAD, SITE_SETTING_KEYS, TABLES } from "./config.js";

const button = document.getElementById("androidApkButton");
document.getElementById("androidApkNote").textContent = APP_DOWNLOAD.androidNote;
document.getElementById("iphoneNote").textContent = APP_DOWNLOAD.iphoneNote;
document.getElementById("iphoneSteps").innerHTML = APP_DOWNLOAD.iphoneSteps.map((step) => `<li>${step}</li>`).join("");
button.textContent = APP_DOWNLOAD.androidComingSoon;

try {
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
