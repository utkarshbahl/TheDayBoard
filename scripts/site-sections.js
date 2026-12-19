// Add each page or managed feature here. Navigation, visibility, traffic, and
// home page links are derived below so the same section cannot drift by area.
export const SITE_SECTIONS = [
  {
    id: "home", path: "/", title: "Home", trackTraffic: true,
    nav: { group: "home", icon: "home", order: 0, adminOnly: false, mobilePrimary: true, badgeKey: null, shortcut: "g h", keywords: "home dashboard today" },
    quickNavigation: { path: "index.html", label: "Home", iconPath: "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6" },
    adminShortcut: { path: "index.html", label: "Public Home" },
  },
  { id: "about", path: "/about", title: "About", trackTraffic: true, nav: { group: "more", icon: "info", order: 90, adminOnly: false, mobilePrimary: false, badgeKey: null, shortcut: "g a", keywords: "about creator" } },
  { id: "signin", path: "/signin", title: "Sign in", trackTraffic: true, headerAction: { path: "signin.html", label: "Sign in", className: "sign-in-link" }, nav: { group: "more", icon: "login", order: 91, adminOnly: false, mobilePrimary: false, badgeKey: null, shortcut: null, keywords: "sign in login account" } },
  { id: "admin", path: "/admin", title: "Admin console", trackTraffic: true, nav: { group: "more", icon: "shield", order: 92, adminOnly: true, mobilePrimary: false, badgeKey: null, shortcut: null, keywords: "admin console settings" } },
  { id: "staff", path: "/staff", title: "Laundry staff", trackTraffic: true, adminShortcut: { path: "staff.html", label: "Staff Desk" }, adminAction: { path: "staff.html", label: "Staff Desk" }, nav: { group: "more", icon: "desk", order: 93, adminOnly: true, mobilePrimary: false, badgeKey: null, shortcut: null, keywords: "staff desk laundry" } },
  {
    id: "laundry", path: "/laundry", title: "Laundry status", trackTraffic: true,
    nav: { group: "campus", icon: "shirt", order: 10, adminOnly: false, mobilePrimary: true, badgeKey: "laundry", shortcut: "g l", keywords: "laundry token machine wash" },
    visibilityKey: "laundry", visibilityControl: true,
    navigation: { path: "laundry.html", label: "Laundry", orderable: true },
  },
  {
    id: "mess", path: "/mess-menu", title: "Mess menu", trackTraffic: true,
    nav: { group: "campus", icon: "utensils", order: 11, adminOnly: false, mobilePrimary: true, badgeKey: "mess", shortcut: "g m", keywords: "mess menu food meal" },
    visibilityKey: "mess", visibilityControl: true,
    navigation: { path: "mess-menu.html", label: "Mess", orderable: true },
  },
  {
    id: "bus", path: "/bus-timings", title: "Bus timings", trackTraffic: true,
    nav: { group: "campus", icon: "bus", order: 12, adminOnly: false, mobilePrimary: true, badgeKey: "bus", shortcut: "g b", keywords: "bus timings departure" },
    visibilityKey: "bus", visibilityControl: true,
    navigation: { path: "bus-timings.html", label: "Bus", orderable: true },
  },
  {
    id: "campus-map", path: "/campus-map", title: "Campus map", trackTraffic: true,
    nav: { group: "campus", icon: "map", order: 15, adminOnly: false, mobilePrimary: false, badgeKey: null, shortcut: null, keywords: "map campus directions" },
    visibilityKey: "campus-map", visibilityControl: true,
    navigation: { path: "campus-map.html", label: "Map", orderable: true },
    homeCard: { title: "Campus Map", description: "Find your way around campus." },
  },
  {
    id: "curriculum", path: "/curriculum", title: "Academics", trackTraffic: true,
    nav: { group: "academics", icon: "book", order: 20, adminOnly: false, mobilePrimary: true, badgeKey: null, shortcut: "g c", keywords: "academics curriculum courses credits" },
    visibilityKey: "curriculum", visibilityControl: true,
    navigation: { path: "curriculum.html", label: "Academics", orderable: true },
    homeCard: { title: "Academics", description: "Explore curriculum resources." },
  },
  {
    id: "dates", path: "/dates", title: "Academic Dates", trackTraffic: true,
    nav: { group: "academics", icon: "calendar", order: 21, adminOnly: false, mobilePrimary: true, badgeKey: null, shortcut: "g d", keywords: "dates holidays calendar exams" },
    visibilityKey: "dates", visibilityControl: true,
    navigation: { path: "dates.html", label: "Dates", orderable: true },
    homeCard: { title: "Academic Dates", description: "See holidays, academic dates, and long weekends." },
  },
  {
    id: "placements", path: "/placements", title: "Placements", trackTraffic: true,
    nav: { group: "career", icon: "briefcase", order: 30, adminOnly: false, mobilePrimary: true, badgeKey: null, shortcut: "g p", keywords: "placements jobs companies" },
    visibilityKey: "placements", visibilityControl: true,
    navigation: { path: "placements.html", label: "Placements", orderable: true },
    homeCard: { title: "Placements", description: "Follow live Batch 2027 placement updates." },
  },
  {
    id: "clubs", path: "/clubs", title: "Campus clubs", trackTraffic: true,
    nav: { group: "career", icon: "users", order: 32, adminOnly: false, mobilePrimary: false, badgeKey: null, shortcut: null, keywords: "clubs societies community" },
    visibilityKey: "clubs", visibilityControl: true,
    navigation: { path: "clubs.html", label: "Clubs", orderable: true },
    homeCard: { title: "Campus Clubs", description: "Find a community to join." },
  },
  {
    id: "surveys", path: "/surveys", title: "Campus opinions", trackTraffic: true,
    nav: { group: "social", icon: "poll", order: 43, adminOnly: false, mobilePrimary: false, badgeKey: null, shortcut: null, keywords: "opinions surveys polls feedback" },
    visibilityKey: "surveys", visibilityControl: true,
    navigation: { path: "surveys.html", label: "Opinions", orderable: true },
    homeCard: { title: "Campus Opinions", description: "Share your feedback." },
  },
  {
    id: "eateries", path: "/eateries", title: "Eateries", trackTraffic: true,
    nav: { group: "campus", icon: "coffee", order: 14, adminOnly: false, mobilePrimary: false, badgeKey: null, shortcut: null, keywords: "eateries food cafes menus" },
    visibilityKey: "eateries", visibilityControl: true,
    navigation: { path: "eateries.html", label: "Eateries", orderable: true },
    homeCard: { title: "Eateries", description: "Find menus for campus food spots." },
  },
  {
    id: "split", path: "/split", title: "Split & Spend", trackTraffic: true,
    nav: { group: "social", icon: "split", order: 42, adminOnly: false, mobilePrimary: true, badgeKey: "split", shortcut: "g s", keywords: "split spend expenses bills upi" },
    visibilityKey: "split", visibilityControl: true,
    verticalNavigation: { path: "split.html", label: "Split", iconPath: "M12 3v18M7 7.5c0-1.7 2.2-3 5-3s5 1.3 5 3-2 2.6-5 3.2-5 1.5-5 3.3 2.2 3 5 3 5-1.3 5-3", featureKey: "split", activePaths: ["split.html"] },
    homeCard: { title: "Split & Spend", description: "Track spending, split bills, settle with UPI." },
  },
  {
    id: "lost-found", path: "/lost-found", title: "Lost & Found", trackTraffic: true,
    nav: { group: "campus", icon: "search", order: 13, adminOnly: false, mobilePrimary: true, badgeKey: null, shortcut: null, keywords: "lost found items" },
    visibilityKey: "lost-found", visibilityControl: true,
    navigation: { path: "lost-found.html", label: "Lost & Found", orderable: true },
    homeCard: { title: "Lost & Found", description: "Report and find lost items on campus." },
  },
  {
    id: "people", path: "/people", title: "People & Messages", trackTraffic: true,
    nav: { group: "social", icon: "messages", order: 40, adminOnly: false, mobilePrimary: true, badgeKey: "messages", shortcut: "g t", keywords: "messages people texting chat" },
    visibilityKey: "people-messages", visibilityControl: true,
    quickNavigation: { path: "people.html", label: "Messages", iconPath: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 0 1 0 8m4 5v-2a4 4 0 0 0-3-3.87M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", featureKey: "people-messages", activePaths: ["people.html", "messages.html"] },
  },
  {
    id: "coding-leaderboard", path: "/coding-leaderboard", title: "Coding leaderboard", trackTraffic: true,
    nav: { group: "career", icon: "code", order: 31, adminOnly: false, mobilePrimary: true, badgeKey: null, shortcut: null, keywords: "coding leaderboard profiles" },
    visibilityKey: "coding-leaderboard", visibilityControl: true,
    verticalNavigation: { path: "coding-leaderboard.html", label: "Coding", iconPath: "M8 8 4 12l4 4m8-8 4 4-4 4m-3-10-2 12", featureKey: "coding-leaderboard", activePaths: ["coding-leaderboard.html"] },
    homeCard: { title: "Coding Leaderboard", description: "Connect coding profiles and compare campus progress." },
  },
  {
    id: "profile", path: "/profile", title: "User profiles", trackTraffic: true,
    nav: { group: "more", icon: "profile", order: 94, adminOnly: false, mobilePrimary: true, badgeKey: null, shortcut: null, keywords: "profile account username" },
    quickNavigation: { path: "profile.html", label: "Profile", iconPath: "M20 21a8 8 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" },
    adminShortcut: { path: "profile.html", label: "My Profile" },
  },
  { id: "messages", path: "/messages", title: "Private messages", trackTraffic: true, visibilityKey: "people-messages", nav: { group: "social", icon: "messages", order: 41, adminOnly: false, mobilePrimary: false, badgeKey: "messages", shortcut: null, keywords: "messages texting chat" } },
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

export const NAV_GROUPS = [
  { id: "home", label: null, order: 0 },
  { id: "campus", label: "Campus", order: 1 },
  { id: "academics", label: "Academics", order: 2 },
  { id: "career", label: "Career", order: 3 },
  { id: "social", label: "Social", order: 4 },
  { id: "more", label: "More", order: 5 },
].map((group) => ({
  ...group,
  items: SITE_SECTIONS
    .filter((section) => section.nav?.group === group.id && section.path)
    .sort((a, b) => a.nav.order - b.nav.order)
    .map((section) => ({
      id: section.id, label: section.navigation?.label ?? section.quickNavigation?.label
        ?? section.verticalNavigation?.label ?? section.title,
      route: section.path, icon: section.nav.icon, group: group.id,
      order: section.nav.order, adminOnly: section.nav.adminOnly,
      mobilePrimary: section.nav.mobilePrimary, badgeKey: section.nav.badgeKey,
      shortcut: section.nav.shortcut, keywords: section.nav.keywords,
    })),
}));
