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
  ["laundry.html", "Laundry", "laundry"],
  ["mess-menu.html", "Mess", "mess"],
  ["bus-timings.html", "Bus", "bus"],
  ["curriculum.html", "Academics", "curriculum"],
  ["campus-map.html", "Map", "campus-map"],
  ["placements.html", "Placements", "placements"],
  ["clubs.html", "Clubs", "clubs"],
  ["surveys.html", "Opinions", "surveys"],
  ["eateries.html", "Eateries", "eateries"],
  ["other.html", "Other", "other"],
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
