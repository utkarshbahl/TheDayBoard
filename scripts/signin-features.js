import { SITE_SECTIONS } from "./site-sections.js?v=20261226-fix919";

// Grouped sign-in features derive from the central section registry.
const byId = (id) => SITE_SECTIONS.find((s) => s.id === id);
const item = (id, title, described = true) => {
  const section = byId(id);
  return { title, description: described ? (section?.homeCard?.description ?? section?.about ?? "") : "" };
};
const GROUPS = [
  { heading: "Daily", items: [item("laundry", "Laundry"), item("mess", "Mess"), item("bus", "Bus")] },
  { heading: "Academics", items: [item("curriculum", "Courses & GPA"), item("dates", "Academic Dates"), item("placements", "Placements")] },
  { heading: "Community", items: [item("people", "People", false), item("clubs", "Campus Clubs", false), item("lost-found", "Lost & Found", false), item("coding-leaderboard", "Coding", false), item("games", "Games", false), item("listen", "Jam", false)] },
];
const featuresEl = document.querySelector("#signinFeatures");
if (featuresEl) {
  featuresEl.replaceChildren(...GROUPS.map((group) => {
    const section = document.createElement("section");
    section.className = "signin-group";
    const heading = document.createElement("h3");
    heading.textContent = group.heading;
    section.append(heading, ...group.items.map((entry) => {
      const row = document.createElement("div");
      row.className = "signin-row";
      const name = document.createElement("strong");
      name.textContent = entry.title;
      row.append(name);
      if (entry.description) {
        const desc = document.createElement("span");
        desc.textContent = entry.description;
        row.append(desc);
      }
      return row;
    }));
    return section;
  }));
}
