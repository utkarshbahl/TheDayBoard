import { HOME_PAGE_CARDS, QUICK_NAVIGATION, SITE_SECTIONS } from "./site-sections.js?v=20261226-fix895";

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

// Plain top nav bar items, from the central registry.
const topNavEl = document.querySelector("#signinTopNav");
if (topNavEl) {
  topNavEl.replaceChildren(...QUICK_NAVIGATION.map((item) => {
    const a = document.createElement("a");
    a.href = item.path;
    a.className = "clean-topnav-item";
    a.textContent = item.label;
    return a;
  }));
}

// Top-bar Google button runs the same sign-in as the panel button.
document.querySelector("[data-google-signin]")?.addEventListener("click", () => {
  document.querySelector("#googleSignIn")?.click();
});
