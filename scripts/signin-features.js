import { HOME_PAGE_CARDS, SITE_SECTIONS } from "./site-sections.js?v=20261226-fix867";

// All-features list derives from the central section registry — never a page-local copy.
const featuresEl = document.querySelector("#signinFeatures");
if (featuresEl) {
  featuresEl.replaceChildren(...[{ id: "home", title: SITE_SECTIONS.find((s) => s.id === "home")?.title ?? "Utilities", description: SITE_SECTIONS.find((s) => s.id === "home")?.about ?? "" }, ...HOME_PAGE_CARDS].map((entry) => {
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
