// Single source of truth for sections that can be managed or ordered.
export const VISIBILITY_SECTIONS = [
  ["auth", "Sign-in requirement"],
  ["laundry", "Laundry status"],
  ["mess", "Mess menu"],
  ["bus", "Bus timings"],
  ["curriculum", "Academics"],
  ["placements", "Placements"],
  ["campus-map", "Campus map"],
  ["clubs", "Campus clubs"],
  ["surveys", "Campus opinions"],
  ["eateries", "Eateries"],
  ["lost-found", "Lost & Found"],
  ["other", "Other"],
  ["community-chat", "Community chat"],
];

export const NAVIGATION_ORDER = [
  ["laundry.html", "Laundry"],
  ["mess-menu.html", "Mess"],
  ["bus-timings.html", "Bus"],
  ["curriculum.html", "Academics"],
  ["campus-map.html", "Map"],
  ["placements.html", "Placements"],
  ["clubs.html", "Clubs"],
  ["surveys.html", "Opinions"],
  ["eateries.html", "Eateries"],
  ["other.html", "Other"],
];

export const PAGE_SECTION_ROUTES = {
  laundry: { path: "/laundry", label: "Laundry status" },
  mess: { path: "/mess-menu", label: "Mess menu" },
  bus: { path: "/bus-timings", label: "Bus timings" },
  curriculum: { path: "/curriculum", label: "Academics" },
  placements: { path: "/placements", label: "Placements" },
  "campus-map": { path: "/campus-map", label: "Campus map" },
  clubs: { path: "/clubs", label: "Campus clubs" },
  surveys: { path: "/surveys", label: "Campus opinions" },
  eateries: { path: "/eateries", label: "Eateries" },
  "lost-found": { path: "/lost-found", label: "Lost & Found" },
  other: { paths: ["/other", "/speed-test"], label: "Other" },
};
