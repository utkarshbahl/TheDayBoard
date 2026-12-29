import { HOME_PAGE_CARDS, QUICK_NAVIGATION, SITE_SECTIONS } from "./site-sections.js?v=20261226-fix869";

// All-features list derives from the central section registry — never a page-local copy.
const featuresEl = document.querySelector("#signinFeatures");
if (featuresEl) {
  featuresEl.replaceChildren(...[{ id: "home", title: SITE_SECTIONS.find((s) => s.id === "home")?.title ?? "Utilities", description: SITE_SECTIONS.find((s) => s.id === "home")?.about ?? "" }, ...HOME_PAGE_CARDS.filter((entry) => entry.id !== "about" && entry.id !== "profile")].map((entry) => {
    const row = document.createElement("div");
    row.className = "signin-row";
    const name = document.createElement("strong");
    name.textContent = entry.title;
    const desc = document.createElement("span");
    desc.textContent = entry.description;
    row.append(name, desc);
    return row;
  }));
}

// Standing vertical nav rail, from the central registry.
const railEl = document.querySelector("#signinRail");
if (railEl) {
  railEl.replaceChildren(...QUICK_NAVIGATION.map((item) => {
    const a = document.createElement("a");
    a.href = item.path;
    a.className = "signin-rail-item";
    a.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${item.iconPath}"/></svg><span></span>`;
    a.querySelector("span").textContent = item.label;
    return a;
  }));
}
