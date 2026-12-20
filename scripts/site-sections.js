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
    navigation: { path: "laundry.html", label: "Laundry", orderable: true },
  },
  {
    id: "mess", path: "/mess-menu", title: "Mess menu", trackTraffic: true,
    visibilityKey: "mess", visibilityControl: true,
    navigation: { path: "mess-menu.html", label: "Mess", orderable: true },
  },
  {
    id: "bus", path: "/bus-timings", title: "Bus timings", trackTraffic: true,
    visibilityKey: "bus", visibilityControl: true,
    navigation: { path: "bus-timings.html", label: "Bus", orderable: true },
  },
  {
    id: "bus-live", title: "Bus Live Share", trackTraffic: false,
    visibilityKey: "bus-live", visibilityControl: true,
  },
  {
    id: "campus-map", path: "/campus-map", title: "Campus map", trackTraffic: true,
    visibilityKey: "campus-map", visibilityControl: true,
    navigation: { path: "campus-map.html", label: "Map", orderable: true },
    homeCard: { title: "Campus Map", description: "Find your way around campus." },
  },
  {
    id: "curriculum", path: "/curriculum", title: "Academics", trackTraffic: true,
    visibilityKey: "curriculum", visibilityControl: true,
    navigation: { path: "curriculum.html", label: "Academics", orderable: true },
    homeCard: { title: "Academics", description: "Explore curriculum resources." },
  },
  {
    id: "dates", path: "/dates", title: "Academic Dates", trackTraffic: true,
    visibilityKey: "dates", visibilityControl: true,
    navigation: { path: "dates.html", label: "Dates", orderable: true },
    homeCard: { title: "Academic Dates", description: "See holidays, academic dates, and long weekends." },
  },
  {
    id: "placements", path: "/placements", title: "Placements", trackTraffic: true,
    visibilityKey: "placements", visibilityControl: true,
    navigation: { path: "placements.html", label: "Placements", orderable: true },
    homeCard: { title: "Placements", description: "Follow live Batch 2027 placement updates." },
  },
  {
    id: "clubs", path: "/clubs", title: "Campus clubs", trackTraffic: true,
    visibilityKey: "clubs", visibilityControl: true,
    navigation: { path: "clubs.html", label: "Clubs", orderable: true },
    homeCard: { title: "Campus Clubs", description: "Find a community to join." },
  },
  {
    id: "surveys", path: "/surveys", title: "Campus opinions", trackTraffic: true,
    visibilityKey: "surveys", visibilityControl: true,
    navigation: { path: "surveys.html", label: "Opinions", orderable: true },
    homeCard: { title: "Campus Opinions", description: "Share your feedback." },
  },
  {
    id: "eateries", path: "/eateries", title: "Eateries", trackTraffic: true,
    visibilityKey: "eateries", visibilityControl: true,
    navigation: { path: "eateries.html", label: "Eateries", orderable: true },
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
    navigation: { path: "lost-found.html", label: "Lost & Found", orderable: true },
    homeCard: { title: "Lost & Found", description: "Report and find lost items on campus." },
  },
  {
    id: "people", path: "/people", title: "People & Messages", trackTraffic: true,
    visibilityKey: "people-messages", visibilityControl: true,
    quickNavigation: { path: "people.html", label: "Messages", iconPath: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 0 1 0 8m4 5v-2a4 4 0 0 0-3-3.87M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", featureKey: "people-messages", activePaths: ["people.html", "messages.html"] },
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
    navigation: { path: "games.html", label: "Games", orderable: true },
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
