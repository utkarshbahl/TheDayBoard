// Add each page or managed feature here. Navigation, visibility, traffic, and
// home page links are derived below so the same section cannot drift by area.
export const SITE_SECTIONS = [
  {
    id: "home", publicSection: true, searchKind: "Page", path: "/", title: "Home", about: "Your day at a glance — laundry token, next meal, next bus and weather.", trackTraffic: true,
    dockOrder: 1, quickNavigation: { path: "/", label: "Home", iconPath: "M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6" },
    adminShortcut: { path: "/", label: "Public Home" },
  },
  { id: "signin", path: "/signin", title: "Sign in", trackTraffic: true, headerAction: { path: "/signin", label: "Sign in", className: "sign-in-link" } },
  { id: "admin", path: "/admin", title: "Admin console", trackTraffic: true },
  { id: "staff", path: "/staff", title: "Laundry staff", trackTraffic: true, navigationIconPath: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z", adminShortcut: { path: "/staff", label: "Staff Desk" }, adminAction: { path: "/staff", label: "Staff Desk" } },
  {
    id: "laundry", publicSection: true, searchKind: "Service", homeCard: { title: "Laundry", description: "Live token, machine status and turn alerts." }, path: "/laundry", title: "Laundry status", about: "Live laundry token and machine status, with alerts when your turn comes, your own past tokens, and one-tap sharing of the ready token.", trackTraffic: true,
    visibilityKey: "laundry", visibilityControl: true,
    navigation: { path: "/laundry", label: "Laundry", iconPath: "M5 3h14v18H5zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M8 6h.01", orderable: true },
  },
  {
    id: "mess", publicSection: true, searchKind: "Service", homeCard: { title: "Mess Menu", description: "Today's menu and meal timings." }, path: "/mess-menu", title: "Mess menu", about: "Today's mess menu and meal timings, so you know what is being served, with one-tap sharing of today's menu.", trackTraffic: true,
    visibilityKey: "mess", visibilityControl: true,
    navigation: { path: "/mess-menu", label: "Mess", iconPath: "M7 3v8M4 3v4a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 0-3 3-3 6 0 2 1 3 3 3v9", orderable: true },
  },
  {
    id: "bus", publicSection: true, searchKind: "Service", homeCard: { title: "Bus Timings", description: "Every route, departures and Live Share." }, path: "/bus-timings", title: "Bus timings", about: "Bus timetable for every route with favourite stops first, share the next buses in one tap, Live Share to see a bus moving in real time, and bus groups to ride with friends and see a rough ETA to your stop. Bus Live remembers your last route, direction and stop on your device, with a swap-direction button.", trackTraffic: true,
    visibilityKey: "bus", visibilityControl: true,
    navigation: { path: "/bus-timings", label: "Bus", iconPath: "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11H4zM4 10h16M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4", orderable: true },
  },
  {
    id: "bus-live", title: "Bus Live Share", trackTraffic: false,
    visibilityKey: "bus-live", visibilityControl: true,
  },
  {
    id: "curriculum", publicSection: true, searchKind: "Academics", path: "/curriculum", title: "Academics", about: "Course curriculum, credits and CGPA tools for your branch and semester. Add your own classes to My timetable and see your week here and today's classes on home — only you see them.", trackTraffic: true,
    visibilityKey: "curriculum", visibilityControl: true,
    navigation: { path: "/curriculum", label: "Academics", iconPath: "M4 5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h14", orderable: true },
    homeCard: { title: "Academics", description: "Explore curriculum resources." },
  },
  {
    id: "dates", publicSection: true, searchKind: "Academics", path: "/dates", title: "Academic Dates", about: "Holidays, exams, registration and every important academic date in one calendar — download the year straight to your own calendar, or pin one date and see your own private days-left countdown on Dates and home.", trackTraffic: true,
    visibilityKey: "dates", visibilityControl: true,
    navigation: { path: "/dates", label: "Dates", iconPath: "M5 5h14v16H5zM5 10h14M9 3v4M15 3v4", orderable: true },
    homeCard: { title: "Academic Dates", description: "See holidays, academic dates, and long weekends." },
  },
  {
    id: "placements", publicSection: true, searchKind: "Service", path: "/placements", title: "Placements", about: "Live placement updates — companies, packages and who got placed.", trackTraffic: true,
    visibilityKey: "placements", visibilityControl: true,
    navigation: { path: "/placements", label: "Placements", iconPath: "M3 8h18v12H3zM9 8V5a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v3M3 13h18", orderable: true },
    homeCard: { title: "Placements", description: "Follow live Batch 2027 placement updates." },
  },
  {
    id: "clubs", publicSection: true, searchKind: "Community", path: "/clubs", title: "Campus clubs", about: "Every campus club and society, what they do and how to join. Tap I\u2019m interested on a club to mark it for yourself and see that club\u2019s announcements on its card, or share any club with a link that opens straight to it.", trackTraffic: true,
    visibilityKey: "clubs", visibilityControl: true,
    navigation: { path: "/clubs", label: "Clubs", iconPath: "M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-3 3-5 6-5s6 2 6 5M16 4a4 4 0 0 1 0 7M22 21c0-3-2-4-4-5", orderable: true },
    homeCard: { title: "Campus Clubs", description: "Find a community to join." },
  },
  {
    id: "split", publicSection: true, searchKind: "Money", dockOrder: 3, path: "/split", title: "Split & Spend", about: "Split bills with friends, track spending and settle up manually. Make named split groups with friends by @username, add shared group expenses, and see group balances with a settle-all summary of who pays whom. Set weekly or monthly recurring shared expenses like rent — due ones are added when you or a participant next opens Split, and you can pause or delete them any time.", trackTraffic: true,
    visibilityKey: "split", visibilityControl: true,
    verticalNavigation: { path: "/split", label: "Split", iconPath: "M12 3v18M7 7.5c0-1.7 2.2-3 5-3s5 1.3 5 3-2 2.6-5 3.2-5 1.5-5 3.3 2.2 3 5 3 5-1.3 5-3", featureKey: "split", activePaths: ["/split"] },
    homeCard: { title: "Split & Spend", description: "Track spending, split bills, settle up manually." },
  },
  {
    id: "lost-found", publicSection: true, searchKind: "Community", path: "/lost-found", title: "Lost & Found", about: "Report something lost or found, share a listing link, watch a listing for updates, message the listing owner in a private claim chat, and help it get back to its owner.", trackTraffic: true,
    visibilityKey: "lost-found", visibilityControl: true,
    navigation: { path: "/lost-found", label: "Lost & Found", iconPath: "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M20 20l-4-4", orderable: true },
    homeCard: { title: "Lost & Found", description: "Report and find lost items on campus." },
  },
  {
    id: "people", publicSection: true, searchKind: "Messages", dockOrder: 2, homeCard: { title: "People & Messages", description: "Find people, message privately and call." }, path: "/people", title: "People & Messages", about: "Find people by name or @username, see their status, message privately or in a named group chat with several people, search inside a chat, star messages to find them again, forward a message to another chat, keep unsent drafts per chat on your device, start a Jam room from any chat and join it in one tap from the message, mute a chat for 1 hour, 8 hours or forever, and voice/video call with live captions.", trackTraffic: true,
    visibilityKey: "people-messages", visibilityControl: true,
    quickNavigation: { path: "/people", label: "People", iconPath: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 0 1 0 8m4 5v-2a4 4 0 0 0-3-3.87M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", featureKey: "people-messages", activePaths: ["/people", "/messages"] },
  },
  {
    id: "coding-leaderboard", publicSection: true, searchKind: "Community", dockOrder: 4, path: "/coding-leaderboard", title: "Coding leaderboard", about: "Connect your coding profiles and compare progress on the campus leaderboard, with ratings and solved counts fetched live when you open it or tap Refresh, and compare two @usernames side by side.", trackTraffic: true,
    visibilityKey: "coding-leaderboard", visibilityControl: true,
    verticalNavigation: { path: "/coding-leaderboard", label: "Coding", iconPath: "M8 8 4 12l4 4m8-8 4 4-4 4m-3-10-2 12", featureKey: "coding-leaderboard", activePaths: ["/coding-leaderboard"] },
    homeCard: { title: "Coding Leaderboard", description: "Connect coding profiles and compare campus progress." },
  },
  {
    id: "games", publicSection: true, searchKind: "Games", homeCard: { title: "Games", description: "Nine quick games, live and team challenges and weekly tournaments." }, path: "/games", title: "Games Corner", about: "Nine quick games, live multiplayer challenges against a friend with a one-tap rematch after every result, 2v2 team challenges where you and a teammate take on two opponents and the combined team scores decide it, a weekly tournament per game where your best score that week is your rank, a daily streak for playing on consecutive days, and your personal best score and plays on every game card.", trackTraffic: true,
    visibilityKey: "games", visibilityControl: true,
    navigation: { path: "/games", label: "Games", iconPath: "M6 9h12a4 4 0 0 1 4 4v2a3 3 0 0 1-5.2 2L15 15H9l-1.8 2A3 3 0 0 1 2 15v-2a4 4 0 0 1 4-4ZM7 12h4M9 10v4M16 11h.01M18.5 13.5h.01", orderable: true },
  },
  {
    id: "about", publicSection: true, searchKind: "Page", homeCard: { title: "About", description: "Every section explained, plus get the app." }, path: "/about", title: "About", about: "What every section does, plus how to download the app.", trackTraffic: true,
    visibilityKey: "about", visibilityControl: true,
    navigation: { path: "/about", label: "About", iconPath: "M12 11v6M12 7h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", orderable: true },
  },
  {
    id: "listen", publicSection: true, searchKind: "Music", dockOrder: 5, homeCard: { title: "Jam", description: "Listen together in synced rooms with lyrics." }, path: "/listen", title: "Jam", about: "Jam rooms — discover public live rooms or play music together synced, with a drag-to-reorder queue, song voting, Play next (one song jumps ahead of the votes, then voting picks up again), queue-again from recently played, one-tap play-again for everyone, a sleep timer that pauses the room, your own Recently played by you history across rooms, search your own Jam history inside a room and queue a song again from it, personal playlists you can save from a queue, queue into any room and share by code, rooms started straight from a Messages chat with a one-tap Join Jam link, chat and karaoke lyrics.", trackTraffic: true,
    visibilityKey: "listen", visibilityControl: true,
    verticalNavigation: { path: "/listen", label: "Jam", iconPath: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z", featureKey: "listen", activePaths: ["/listen"] },
  },
  {
    id: "profile", publicSection: true, searchKind: "Account", dockOrder: 6, homeCard: { title: "Profile", description: "Your name, @username, photo, status and wallpaper." }, path: "/profile", title: "User profiles", about: "Your name, @username, photo, a short status line and wallpaper theme — one profile for the whole site.", trackTraffic: true,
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
  .sort((left, right) => (left.dockOrder ?? Number.MAX_SAFE_INTEGER) - (right.dockOrder ?? Number.MAX_SAFE_INTEGER))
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

export const PUBLIC_SECTIONS = [...new Map(
  SITE_SECTIONS
    .filter((section) => section.publicSection && section.path)
    .map((section) => [section.path, section]),
).values()];

export const HOME_PAGE_CARDS = PUBLIC_SECTIONS
  .filter((section) => section.id !== "home")
  .map((section) => ({
    id: section.id,
    path: section.path,
    visibilityKey: visibilityKeyOf(section),
    title: section.homeCard?.title ?? section.title,
    description: section.homeCard?.description ?? section.about ?? "",
  }));

export const SEARCH_PAGES = PUBLIC_SECTIONS.map((section) => ({
  title: section.homeCard?.title ?? section.title,
  subtitle: section.homeCard?.description ?? section.about ?? "",
  href: section.path,
  kind: section.searchKind ?? "Page",
  key: visibilityKeyOf(section),
}));
