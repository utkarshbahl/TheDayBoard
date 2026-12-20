// Add each page or managed feature here. Navigation, visibility, traffic, and
// home page links are derived below so the same section cannot drift by area.
export const SITE_SECTIONS = [
  {
    id: "home", path: "/", title: "Home", trackTraffic: true,
    quickNavigation: { path: "index.html", label: "Home", iconPath: "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6" },
    adminShortcut: { path: "index.html", label: "Public Home" },
  },
  { id: "about", path: "/about", title: "About", trackTraffic: true },
  { id: "signin", path: "/signin", title: "Sign in", trackTraffic: true, headerAction: { path: "signin.html", label: "Sign in", className: "sign-in-link" } },
  { id: "admin", path: "/admin", title: "Admin console", trackTraffic: true },
  { id: "staff", path: "/staff", title: "Laundry staff", trackTraffic: true, adminShortcut: { path: "staff.html", label: "Staff Desk" }, adminAction: { path: "staff.html", label: "Staff Desk" } },
  {
    id: "laundry", path: "/laundry", title: "Laundry status", trackTraffic: true,
    visibilityKey: "laundry", visibilityControl: true,
    navigation: { path: "laundry.html", label: "Laundry", iconPath: "M5 3h14v18H5zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M8 6h.01", orderable: true },
  },
  {
    id: "mess", path: "/mess-menu", title: "Mess menu", trackTraffic: true,
    visibilityKey: "mess", visibilityControl: true,
    navigation: { path: "mess-menu.html", label: "Mess", iconPath: "M7 3v8M4 3v4a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 0-3 3-3 6 0 2 1 3 3 3v9", orderable: true },
  },
  {
    id: "bus", path: "/bus-timings", title: "Bus timings", trackTraffic: true,
    visibilityKey: "bus", visibilityControl: true,
    navigation: { path: "bus-timings.html", label: "Bus", iconPath: "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11H4zM4 10h16M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4", orderable: true },
  },
  {
    id: "bus-live", title: "Bus Live Share", trackTraffic: false,
    visibilityKey: "bus-live", visibilityControl: true,
  },
  {
    id: "campus-map", path: "/campus-map", title: "Campus map", trackTraffic: true,
    visibilityKey: "campus-map", visibilityControl: true,
    navigation: { path: "campus-map.html", label: "Map", iconPath: "M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6", orderable: true },
    homeCard: { title: "Campus Map", description: "Find your way around campus." },
  },
  {
    id: "curriculum", path: "/curriculum", title: "Academics", trackTraffic: true,
    visibilityKey: "curriculum", visibilityControl: true,
    navigation: { path: "curriculum.html", label: "Academics", iconPath: "M4 5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h14", orderable: true },
    homeCard: { title: "Academics", description: "Explore curriculum resources." },
  },
  {
    id: "dates", path: "/dates", title: "Academic Dates", trackTraffic: true,
    visibilityKey: "dates", visibilityControl: true,
    navigation: { path: "dates.html", label: "Dates", iconPath: "M5 5h14v16H5zM5 10h14M9 3v4M15 3v4", orderable: true },
    homeCard: { title: "Academic Dates", description: "See holidays, academic dates, and long weekends." },
  },
  {
    id: "placements", path: "/placements", title: "Placements", trackTraffic: true,
    visibilityKey: "placements", visibilityControl: true,
    navigation: { path: "placements.html", label: "Placements", iconPath: "M3 8h18v12H3zM9 8V5a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v3M3 13h18", orderable: true },
    homeCard: { title: "Placements", description: "Follow live Batch 2027 placement updates." },
  },
  {
    id: "clubs", path: "/clubs", title: "Campus clubs", trackTraffic: true,
    visibilityKey: "clubs", visibilityControl: true,
    navigation: { path: "clubs.html", label: "Clubs", iconPath: "M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-3 3-5 6-5s6 2 6 5M16 4a4 4 0 0 1 0 7M22 21c0-3-2-4-4-5", orderable: true },
    homeCard: { title: "Campus Clubs", description: "Find a community to join." },
  },
  {
    id: "surveys", path: "/surveys", title: "Campus opinions", trackTraffic: true,
    visibilityKey: "surveys", visibilityControl: true,
    navigation: { path: "surveys.html", label: "Opinions", iconPath: "M4 5h16v11H9l-5 4z", orderable: true },
    homeCard: { title: "Campus Opinions", description: "Share your feedback." },
  },
  {
    id: "eateries", path: "/eateries", title: "Eateries", trackTraffic: true,
    visibilityKey: "eateries", visibilityControl: true,
    navigation: { path: "eateries.html", label: "Eateries", iconPath: "M5 9h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h2a3 3 0 0 1 0 6h-2M8 3v3M12 3v3", orderable: true },
    homeCard: { title: "Eateries", description: "Find menus for campus food spots." },
  },
  {
    id: "split", path: "/split", title: "Split & Spend", trackTraffic: true,
    visibilityKey: "split", visibilityControl: true,
    verticalNavigation: { path: "split.html", label: "Split", iconPath: "M12 3v18M7 7.5c0-1.7 2.2-3 5-3s5 1.3 5 3-2 2.6-5 3.2-5 1.5-5 3.3 2.2 3 5 3 5-1.3 5-3", featureKey: "split", activePaths: ["split.html"] },
    homeCard: { title: "Split & Spend", description: "Track spending, split bills, settle up manually." },
  },
  {
    id: "lost-found", path: "/lost-found", title: "Lost & Found", trackTraffic: true,
    visibilityKey: "lost-found", visibilityControl: true,
    navigation: { path: "lost-found.html", label: "Lost & Found", iconPath: "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M20 20l-4-4", orderable: true },
    homeCard: { title: "Lost & Found", description: "Report and find lost items on campus." },
  },
  {
    id: "people", path: "/people", title: "People & Messages", trackTraffic: true,
    visibilityKey: "people-messages", visibilityControl: true,
    quickNavigation: { path: "people.html", label: "Messages", gridLabel: "People", iconPath: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 0 1 0 8m4 5v-2a4 4 0 0 0-3-3.87M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", featureKey: "people-messages", activePaths: ["people.html", "messages.html"] },
  },
  {
    id: "coding-leaderboard", path: "/coding-leaderboard", title: "Coding leaderboard", trackTraffic: true,
    visibilityKey: "coding-leaderboard", visibilityControl: true,
    verticalNavigation: { path: "coding-leaderboard.html", label: "Coding", iconPath: "M8 8 4 12l4 4m8-8 4 4-4 4m-3-10-2 12", featureKey: "coding-leaderboard", activePaths: ["coding-leaderboard.html"] },
    homeCard: { title: "Coding Leaderboard", description: "Connect coding profiles and compare campus progress." },
  },
  {
    id: "games", path: "/games", title: "Games Corner", trackTraffic: true,
    visibilityKey: "games", visibilityControl: true,
    navigation: { path: "games.html", label: "Games", iconPath: "M6 9h12a4 4 0 0 1 4 4v2a3 3 0 0 1-5.2 2L15 15H9l-1.8 2A3 3 0 0 1 2 15v-2a4 4 0 0 1 4-4ZM7 12h4M9 10v4M16 11h.01M18.5 13.5h.01", orderable: true },
  },
  {
    id: "listen", path: "/listen", title: "Jam", trackTraffic: true,
    visibilityKey: "listen", visibilityControl: true,
    verticalNavigation: { path: "listen.html", label: "Jam", iconPath: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z", featureKey: "listen", activePaths: ["listen.html"] },
  },
  {
    id: "profile", path: "/profile", title: "User profiles", trackTraffic: true,
    quickNavigation: { path: "profile.html", label: "Profile", iconPath: "M20 21a8 8 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" },
    adminShortcut: { path: "profile.html", label: "My Profile" },
  },
  { id: "messages", path: "/messages", title: "Private messages", trackTraffic: true, visibilityKey: "people-messages" },
  { id: "retired-study", path: "/study", title: "Retired page (historical visits)", trackTraffic: false },
  { id: "auth", title: "Sign-in requirement", visibilityKey: "auth", visibilityControl: true },
];

const visibilityKeyOf = (section) => section.visibilityKey ?? (section.visibilityControl ? section.id : null);

export const NAVIGATION_ORDER = SITE_SECTIONS
  .filter((section) => section.navigation?.orderable)
  .map((section) => [section.navigation.path, section.navigation.label, visibilityKeyOf(section), section.navigation.placement ?? "horizontal"]);

export const QUICK_NAVIGATION = SITE_SECTIONS
  .filter((section) => section.quickNavigation || section.verticalNavigation)
  .sort((left, right) => {
    if (left.id === "profile") return 1;
    if (right.id === "profile") return -1;
    return Number(Boolean(left.verticalNavigation)) - Number(Boolean(right.verticalNavigation));
  })
  .map((section) => section.verticalNavigation ?? section.quickNavigation);

export const ADMIN_SHORTCUTS = SITE_SECTIONS
  .filter((section) => section.adminShortcut)
  .map(({ adminShortcut }) => adminShortcut);

export const ADMIN_ACTIONS = SITE_SECTIONS
  .filter((section) => section.adminAction)
  .map(({ adminAction }) => adminAction);

export const HEADER_ACTIONS = SITE_SECTIONS
  .filter((section) => section.headerAction)
  .map(({ headerAction }) => headerAction);

export const VISIBILITY_SECTIONS = SITE_SECTIONS
  .filter((section) => section.visibilityControl)
  .map((section) => [visibilityKeyOf(section), section.title]);

export const PAGE_TITLE_BY_PATH = Object.fromEntries(
  SITE_SECTIONS.filter((section) => section.path).map(({ path, title }) => [path, title]),
);

export const TRAFFIC_PAGE_PATHS = new Set(
  SITE_SECTIONS.filter((section) => section.path && section.trackTraffic).map((section) => section.path),
);

export const PAGE_SECTION_ROUTES = Object.fromEntries(
  [...new Set(SITE_SECTIONS.map(visibilityKeyOf).filter(Boolean))]
    .map((key) => {
      const pages = SITE_SECTIONS.filter((section) => section.path && visibilityKeyOf(section) === key);
      const controller = SITE_SECTIONS.find((section) => section.visibilityControl && visibilityKeyOf(section) === key);
      return [key, pages.length === 1
        ? { path: pages[0].path, label: controller?.title ?? pages[0].title }
        : { paths: pages.map((page) => page.path), label: controller?.title ?? pages[0].title }];
    }),
);

export const HOME_PAGE_CARDS = SITE_SECTIONS
  .filter((section) => section.homeCard && (section.navigation?.orderable || section.verticalNavigation))
  .map((section) => ({
    id: section.id,
    path: section.path,
    visibilityKey: visibilityKeyOf(section),
    ...section.homeCard,
  }));

// Every showcase feature, derived from the same registry entries that drive
// the top nav and dock/rail, for the expandable dock icon grid.
export const FEATURE_NAVIGATION = SITE_SECTIONS
  .filter((section) => section.navigation || section.quickNavigation || section.verticalNavigation)
  .map((section) => {
    const entry = section.verticalNavigation ?? section.quickNavigation ?? section.navigation;
    return {
      path: entry.path,
      label: entry.gridLabel ?? entry.label,
      iconPath: entry.iconPath,
      featureKey: entry.featureKey ?? visibilityKeyOf(section),
      activePaths: entry.activePaths ?? [entry.path],
    };
  });
