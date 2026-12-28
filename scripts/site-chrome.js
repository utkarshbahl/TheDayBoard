// Renders the shared page chrome (currently the footer) from
// scripts/site-config.js so every page shows exactly the same thing.
//
// Pages only carry an empty placeholder:
//   <footer class="wrap site-footer-update" data-site-footer></footer>
// Most pages get this module through scripts/nav.js; pages without the
// nav (admin, staff) include it directly.
import { TIMEOUTS } from "./config.js";
import { SITE_CONFIG } from "./site-config.js";

const renderFooter = (footer) => {
  footer.replaceChildren();

  const siteCredit = document.createElement("span");
  siteCredit.className = "site-credit";
  const siteName = document.createElement("span");
  siteName.dataset.siteName = "";
  siteName.textContent = SITE_CONFIG.name;
  siteCredit.append(siteName, " ");

  const creatorCredit = document.createElement("span");
  creatorCredit.className = "creator-credit";
  creatorCredit.dataset.siteCredit = "";
  creatorCredit.textContent = SITE_CONFIG.credit;

  const lastUpdated = document.createElement("span");
  lastUpdated.dataset.lastUpdated = "";
  lastUpdated.textContent = "Loading time...";

  const footerLogo = document.createElement("img");
  footerLogo.className = "footer-logo";
  footerLogo.src = document.documentElement.dataset.theme === "dusk" ? SITE_CONFIG.footerLogo : SITE_CONFIG.footerLogoLight;
  footerLogo.dataset.logoDark = SITE_CONFIG.footerLogo;
  footerLogo.dataset.logoLight = SITE_CONFIG.footerLogoLight;
  footerLogo.alt = SITE_CONFIG.name;
  footerLogo.width = 36;
  footerLogo.height = 36;

  footer.append(footerLogo, siteCredit, creatorCredit, lastUpdated);

  SITE_CONFIG.footerLinks.forEach(({ label, href, className }) => {
    const link = document.createElement("a");
    if (className) link.className = className;
    link.href = href;
    link.textContent = label;
    footer.append(link);
  });

  SITE_CONFIG.socials.forEach(({ label, title, href, className, iconPath }) => {
    const link = document.createElement("a");
    if (className) link.className = className;
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", label);
    link.title = title;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", iconPath);
    svg.append(path);
    link.append(svg);
    footer.append(link);
  });
};

document
  .querySelectorAll("[data-site-footer], .site-footer-update")
  .forEach(renderFooter);

// The footer's live clock. This used to live in nav.js, which meant
// pages without the nav never updated it.
const updateLiveTime = () => {
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short",
  }).format(now);
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true,
  }).format(now);
  document.querySelectorAll("[data-last-updated]").forEach((element) => {
    element.textContent = `${date} · ${time} IST`;
    element.title = `Current time: ${date} at ${time} IST`;
  });
};

updateLiveTime();
window.setInterval(updateLiveTime, TIMEOUTS.clockTickMs);

// Liquid glass chrome loads at idle; first paint stays instant and
// any failure leaves the normal frosted glass in place.
let liquidChromeRequested = false;
const loadLiquidChrome = () => {
  if (liquidChromeRequested) return;
  liquidChromeRequested = true;
  void import("./liquid-chrome.js?v=20261226-fix854").catch(() => {});
};
if ("requestIdleCallback" in window) requestIdleCallback(loadLiquidChrome, { timeout: TIMEOUTS.idleTimeoutMs });
setTimeout(loadLiquidChrome, TIMEOUTS.idleTimeoutMs);
