import { HOME_PAGE_CARDS } from "./site-sections.js?v=20261226-fix865";

// All-features list derives from the central section registry — never a page-local copy.
const featuresEl = document.querySelector("#signinFeatures");
if (featuresEl) {
  featuresEl.replaceChildren(...HOME_PAGE_CARDS.filter((entry) => entry.id !== "about" && entry.id !== "profile").map((entry) => {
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
