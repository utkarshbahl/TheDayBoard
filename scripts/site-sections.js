// Add each page or managed feature here. Navigation, visibility, traffic, and
// home page links are derived below so the same section cannot drift by area.
export const SITE_SECTIONS = [
  {
    id: "home", path: "/", title: "Home", about: "Your day at a glance — laundry token, next meal, next bus and weather.", trackTraffic: true,
    quickNavigation: { path: "/", label: "Home", iconPath: "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6" },
    adminShortcut: { path: "/", label: "Public Home" },
  },
  { id: "signin", path: "/signin", title: "Sign in", trackTraffic: true, headerAction: { path: "/signin", label: "Sign in", className: "sign-in-link" } },
  { id: "admin", path: "/admin", title: "Admin console", trackTraffic: true },
  { id: "staff", path: "/staff", title: "Laundry staff", trackTraffic: true, adminShortcut: { path: "/staff", label: "Staff Desk" }, adminAction: { path: "/staff", label: "Staff Desk" } },
  {
    id: "laundry", path: "/laundry", title: "Laundry status", about: "Live laundry token and machine status, with alerts when your turn comes.", trackTraffic: true,
    visibilityKey: "laundry", visibilityControl: true,
    navigation: { path: "/laundry", label: "Laundry", iconPath: "M5 3h14v18H5zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M8 6h.01", orderable: true },
  },
  {
    id: "mess", path: "/mess-menu", title: "Mess menu", about: "Today's mess menu and meal timings, so you know what is being served.", trackTraffic: true,
    visibilityKey: "mess", visibilityControl: true,
    navigation: { path: "/mess-menu", label: "Mess", iconPath: "M7 3v8M4 3v4a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 0-3 3-3 6 0 2 1 3 3 3v9", orderable: true },
  },
  {
    id: "bus", path: "/bus-timings", title: "Bus timings", about: "Bus timetable for every route, plus Live Share to see a bus moving in real time.", trackTraffic: true,
    visibilityKey: "bus", visibilityControl: true,
    navigation: { path: "/bus-timings", label: "Bus", iconPath: "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11H4zM4 10h16M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4", orderable: true },
  },
  {
    id: "bus-live", title: "Bus Live Share", trackTraffic: false,
    visibilityKey: "bus-live", visibilityControl: true,
  },
  {
    id: "curriculum", path: "/curriculum", title: "Academics", about: "Course curriculum, credits and CGPA tools for your branch and semester.", trackTraffic: true,
    visibilityKey: "curriculum", visibilityControl: true,
    navigation: { path: "/curriculum", label: "Academics", iconPath: "M4 5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h14", orderable: true },
    homeCard: { title: "Academics", description: "Explore curriculum resources." },
  },
  {
    id: "dates", path: "/dates", title: "Academic Dates", about: "Holidays, exams, registration and every important academic date in one calendar.", trackTraffic: true,
    visibilityKey: "dates", visibilityControl: true,
    navigation: { path: "/dates", label: "Dates", iconPath: "M5 5h14v16H5zM5 10h14M9 3v4M15 3v4", orderable: true },
    homeCard: { title: "Academic Dates", description: "See holidays, academic dates, and long weekends." },
  },
  {
    id: "placements", path: "/placements", title: "Placements", about: "Live placement updates — companies, packages and who got placed.", trackTraffic: true,
    visibilityKey: "placements", visibilityControl: true,
    navigation: { path: "/placements", label: "Placements", iconPath: "M3 8h18v12H3zM9 8V5a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v3M3 13h18", orderable: true },
    homeCard: { title: "Placements", description: "Follow live Batch 2027 placement updates." },
  },
  {
    id: "clubs", path: "/clubs", title: "Campus clubs", about: "Every campus club and society, what they do and how to join.", trackTraffic: true,
    visibilityKey: "clubs", visibilityControl: true,
    navigation: { path: "/clubs", label: "Clubs", iconPath: "M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-3 3-5 6-5s6 2 6 5M16 4a4 4 0 0 1 0 7M22 21c0-3-2-4-4-5", orderable: true },
    homeCard: { title: "Campus Clubs", description: "Find a community to join." },
  },
  {
    id: "split", path: "/split", title: "Split & Spend", about: "Split bills with friends, track spending and settle up manually.", trackTraffic: true,
    visibilityKey: "split", visibilityControl: true,
    verticalNavigation: { path: "/split", label: "Split", iconPath: "M12 3v18M7 7.5c0-1.7 2.2-3 5-3s5 1.3 5 3-2 2.6-5 3.2-5 1.5-5 3.3 2.2 3 5 3 5-1.3 5-3", featureKey: "split", activePaths: ["/split"] },
    homeCard: { title: "Split & Spend", description: "Track spending, split bills, settle up manually." },
  },
  {
    id: "lost-found", path: "/lost-found", title: "Lost & Found", about: "Report something lost or found and help it get back to its owner.", trackTraffic: true,
    visibilityKey: "lost-found", visibilityControl: true,
    navigation: { path: "/lost-found", label: "Lost & Found", iconPath: "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M20 20l-4-4", orderable: true },
    homeCard: { title: "Lost & Found", description: "Report and find lost items on campus." },
  },
  {
    id: "people", path: "/people", title: "People & Messages", about: "Find people by name or @username, message privately, send voice notes, and voice/video call.", trackTraffic: true,
    visibilityKey: "people-messages", visibilityControl: true,
    quickNavigation: { path: "/people", label: "Messages", iconPath: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 0 1 0 8m4 5v-2a4 4 0 0 0-3-3.87M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", featureKey: "people-messages", activePaths: ["/people", "/messages"] },
  },
  {
    id: "coding-leaderboard", path: "/coding-leaderboard", title: "Coding leaderboard", about: "Connect your coding profiles and compare progress on the campus leaderboard.", trackTraffic: true,
    visibilityKey: "coding-leaderboard", visibilityControl: true,
    verticalNavigation: { path: "/coding-leaderboard", label: "Coding", iconPath: "M8 8 4 12l4 4m8-8 4 4-4 4m-3-10-2 12", featureKey: "coding-leaderboard", activePaths: ["/coding-leaderboard"] },
    homeCard: { title: "Coding Leaderboard", description: "Connect coding profiles and compare campus progress." },
  },
  {
    id: "games", path: "/games", title: "Games Corner", about: "Nine quick games, solo or live multiplayer challenges against a friend.", trackTraffic: true,
    visibilityKey: "games", visibilityControl: true,
    navigation: { path: "/games", label: "Games", iconPath: "M6 9h12a4 4 0 0 1 4 4v2a3 3 0 0 1-5.2 2L15 15H9l-1.8 2A3 3 0 0 1 2 15v-2a4 4 0 0 1 4-4ZM7 12h4M9 10v4M16 11h.01M18.5 13.5h.01", orderable: true },
  },
  {
    id: "about", path: "/about", title: "About", about: "What every section does, plus how to download the app.", trackTraffic: true,
    visibilityKey: "about", visibilityControl: true,
    navigation: { path: "/about", label: "About", iconPath: "M12 11v6M12 7h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", orderable: true },
  },
  {
    id: "listen", path: "/listen", title: "Jam", about: "Jam rooms — discover public live rooms or play music together synced, with queue, chat and karaoke lyrics.", trackTraffic: true,
    visibilityKey: "listen", visibilityControl: true,
    verticalNavigation: { path: "/listen", label: "Jam", iconPath: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z", featureKey: "listen", activePaths: ["/listen"] },
  },
  {
    id: "profile", path: "/profile", title: "User profiles", about: "Your name, @username, photo and wallpaper theme — one profile for the whole site.", trackTraffic: true,
    quickNavigation: { path: "/profile", label: "Profile", iconPath: "M20 21a8 8 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" },
    adminShortcut: { path: "/profile", label: "My Profile" },
  },
  { id: "messages", path: "/messages", title: "Private messages", trackTraffic: false, visibilityKey: "people-messages" },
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
