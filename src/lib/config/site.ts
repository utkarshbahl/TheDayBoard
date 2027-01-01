import {
  BookOpen,
  Briefcase,
  Bus,
  CalendarDays,
  Code,
  Gamepad2,
  Home,
  type LucideIcon,
  Music,
  Search,
  Shield,
  Shirt,
  User,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { ROUTES } from "@/lib/config/routes";

/**
 * Central site identity + section registry.
 * Ported from legacy scripts/site-config.js and scripts/site-sections.js.
 * Navigation, dock, home cards, search and visibility are all derived
 * from SECTIONS so a section can never drift between areas.
 * Removed sections (Messages, People, Split & Spend, About, Study, …)
 * are intentionally absent and must not be re-added here.
 */

export const SITE = {
  name: "TheDayBoard",
  credit: "by Utkarsh & Yuvraj",
  url: "https://www.thedayboard.me",
  description:
    "TheDayBoard for students: laundry token, mess menu, bus timings, academics, clubs, Jam and more.",
  /** Dark logo is primary (favicon/OG/PWA); light swaps in for light theme. */
  logoDark: "/assets/thedayboard-logo-square.svg",
  logoLight: "/assets/thedayboard-logo-light.svg",
  logo: "/assets/thedayboard-logo-square.svg",
  manifest: "/manifest.webmanifest",
  gradeTrackerUrl: "https://grade-tracker-xi.vercel.app/view",
  footerLinks: [{ label: "Admin", href: ROUTES.admin }],
  socials: [
    {
      label: "Connect with Utkarsh Bahl on LinkedIn",
      title: "Connect on LinkedIn",
      href: "https://www.linkedin.com/in/utkarsh-bahl-a5a3a1321",
      iconPath:
        "M6.5 8.2H3.3V20h3.2V8.2ZM4.9 3A1.9 1.9 0 1 0 5 6.8 1.9 1.9 0 0 0 4.9 3ZM20.7 20v-6.4c0-3.4-1.8-5-4.3-5-2 0-2.9 1.1-3.4 1.9V8.2H9.8V20H13v-5.8c0-1.5.3-3 2.1-3 1.8 0 1.8 1.7 1.8 3.1V20h3.8Z",
    },
  ],
} as const;

/** Central UI numeric constants (chart ticks, Games stagger, timers). */
export const UI_CONSTANTS = {
  chartTickFontSize: 12,
  chartTickFontWeight: 700,
  gamesStaggerMs: 55,
  footerClockMs: 30_000,
  shareFeedbackMs: 2_500,
  datesRequestTimeoutMs: 8_000,
  keyboardMinInsetPx: 80,
  keyboardFocusSyncMs: [100, 350, 650],
  keyboardBlurSyncMs: 50,
  keyboardOrientationSyncMs: 350,
  downloadRevokeMs: 1_000,
  elapsedTickMs: 500,
  gamesCentreMs: 150,
  searchDebounceMs: 250,
  secondTickMs: 1_000,
  pwaUpdateCheckMs: 5 * 60 * 1_000,
  pwaReloadRetryMs: 30 * 1_000,
  // One auto-reload per deploy, not one per session: guard expires.
  pwaReloadGuardMs: 60 * 1_000,
} as const;

/** Placements tracker cohort — single source for kicker, home card, metadata. */
export const PLACEMENTS_BATCH = "Batch 2027";

export interface Section {
  id: string;
  path: string;
  title: string;
  /** Short label used in nav / dock / rail. */
  label: string;
  about: string;
  icon: LucideIcon;
  searchKind?: string;
  /** Shown on home cards + search. */
  publicSection?: boolean;
  /** Admin visibility toggle key, when the section can be hidden. */
  visibilityKey?: string;
  /** Position in the top-bar navigation (legacy orderable navigation). */
  navOrder?: number;
  /** Position in the rail/dock quick navigation. */
  dockOrder?: number;
  homeCard?: { title: string; description: string };
  trackTraffic?: boolean;
}

export const SECTIONS: readonly Section[] = [
  {
    id: "home",
    path: "/",
    title: "Home",
    label: "Home",
    about: "Your day at a glance — laundry token, next meal, next bus and weather.",
    icon: Home,
    searchKind: "Page",
    publicSection: true,
    dockOrder: 1,
    trackTraffic: true,
  },
  {
    id: "signin",
    path: ROUTES.signin,
    title: "Sign in",
    label: "Sign in",
    about: "",
    icon: User,
    trackTraffic: true,
  },
  {
    id: "admin",
    path: ROUTES.admin,
    title: "Admin console",
    label: "Admin",
    about: "",
    icon: Shield,
    trackTraffic: true,
  },
  {
    id: "staff",
    path: ROUTES.staff,
    title: "Laundry staff",
    label: "Staff Desk",
    about: "",
    icon: Shield,
    trackTraffic: true,
  },
  {
    id: "laundry",
    path: ROUTES.laundry,
    title: "Laundry status",
    label: "Laundry",
    about:
      "Live laundry token and machine status, with alerts when your turn comes and one-tap sharing of the ready token.",
    icon: Shirt,
    searchKind: "Service",
    publicSection: true,
    visibilityKey: "laundry",
    navOrder: 1,
    homeCard: { title: "Laundry", description: "Live token, machine status and turn alerts." },
    trackTraffic: true,
  },
  {
    id: "mess",
    path: ROUTES.mess,
    title: "Mess menu",
    label: "Mess",
    about:
      "Today's mess menu and meal timings, so you know what is being served, with one-tap sharing of today's menu.",
    icon: UtensilsCrossed,
    searchKind: "Service",
    publicSection: true,
    visibilityKey: "mess",
    navOrder: 2,
    homeCard: { title: "Mess Menu", description: "Today's menu and meal timings." },
    trackTraffic: true,
  },
  {
    id: "bus",
    path: ROUTES.bus,
    title: "Bus timings",
    label: "Bus",
    about: "Bus timetable for every route, with the next departures first.",
    icon: Bus,
    searchKind: "Service",
    publicSection: true,
    visibilityKey: "bus",
    navOrder: 3,
    homeCard: { title: "Bus Timings", description: "Every route and next departures." },
    trackTraffic: true,
  },
  {
    id: "curriculum",
    path: ROUTES.curriculum,
    title: "Academics",
    label: "Academics",
    about: "Course curriculum, credits and CGPA tools for your branch and semester.",
    icon: BookOpen,
    searchKind: "Academics",
    publicSection: true,
    visibilityKey: "curriculum",
    navOrder: 4,
    homeCard: { title: "Academics", description: "Curriculum, SGPA and CGPA." },
    trackTraffic: true,
  },
  {
    id: "dates",
    path: ROUTES.dates,
    title: "Academic Dates",
    label: "Dates",
    about:
      "Holidays, exams, registration and every important academic date in one calendar — download the year straight to your own calendar.",
    icon: CalendarDays,
    searchKind: "Academics",
    publicSection: true,
    visibilityKey: "dates",
    navOrder: 5,
    homeCard: { title: "Academic Dates", description: "See holidays, academic dates, and long weekends." },
    trackTraffic: true,
  },
  {
    id: "placements",
    path: ROUTES.placements,
    title: "Placements",
    label: "Placements",
    about: "Live placement updates — companies, packages and who got placed.",
    icon: Briefcase,
    searchKind: "Service",
    publicSection: true,
    visibilityKey: "placements",
    navOrder: 6,
    homeCard: { title: "Placements", description: `Follow live ${PLACEMENTS_BATCH} placement updates.` },
    trackTraffic: true,
  },
  {
    id: "clubs",
    path: ROUTES.clubs,
    title: "Campus clubs",
    label: "Clubs",
    about: "Every campus club and society, what they do and how to join.",
    icon: Users,
    searchKind: "Community",
    publicSection: true,
    visibilityKey: "clubs",
    navOrder: 7,
    homeCard: { title: "Campus Clubs", description: "Science, cultural and sports clubs." },
    trackTraffic: true,
  },
  {
    id: "lost-found",
    path: ROUTES.lostFound,
    title: "Lost & Found",
    label: "Lost & Found",
    about:
      "Report something lost or found, share a listing link, watch a listing for updates, and help it get back to its owner.",
    icon: Search,
    searchKind: "Community",
    publicSection: true,
    visibilityKey: "lost-found",
    navOrder: 8,
    homeCard: { title: "Lost & Found", description: "Report and find lost items on campus." },
    trackTraffic: true,
  },
  {
    id: "coding-leaderboard",
    path: ROUTES.coding,
    title: "Coding leaderboard",
    label: "Coding",
    about:
      "Connect your coding profiles and compare progress on the campus leaderboard, with ratings and solved counts fetched live when you open it or tap Refresh, and compare two @usernames side by side.",
    icon: Code,
    searchKind: "Community",
    publicSection: true,
    visibilityKey: "coding-leaderboard",
    dockOrder: 4,
    homeCard: {
      title: "Coding Leaderboard",
      description: "Connect coding profiles and compare campus progress.",
    },
    trackTraffic: true,
  },
  {
    id: "games",
    path: ROUTES.games,
    title: "Games Corner",
    label: "Games",
    about:
      "Nine quick games, a daily streak for playing on consecutive days, and your personal best score and plays on every game card.",
    icon: Gamepad2,
    searchKind: "Games",
    publicSection: true,
    visibilityKey: "games",
    navOrder: 9,
    homeCard: { title: "Games", description: "Nine quick games to play." },
    trackTraffic: true,
  },
  {
    id: "listen",
    path: ROUTES.listen,
    title: "Jam",
    label: "Jam",
    about:
      "Jam rooms — join with a code and listen together synced, with a drag-to-reorder queue, song voting, Play next (one song jumps ahead of the votes, then voting picks up again), queue-again from recently played, one-tap play-again for everyone, a sleep timer that pauses the room, chat and karaoke lyrics.",
    icon: Music,
    searchKind: "Music",
    publicSection: true,
    visibilityKey: "listen",
    dockOrder: 5,
    homeCard: { title: "Jam", description: "Listen together in synced rooms with lyrics." },
    trackTraffic: true,
  },
  {
    id: "profile",
    path: ROUTES.profile,
    title: "User profiles",
    label: "Profile",
    about: "Your name, @username, photo, batch and branch — one profile for the whole site.",
    icon: User,
    searchKind: "Account",
    publicSection: true,
    dockOrder: 6,
    homeCard: { title: "Profile", description: "Your name, @username, photo and wallpaper." },
    trackTraffic: true,
  },
];

/** Top-bar navigation, in legacy order. Never includes Sign in. */
export const NAV_ITEMS: readonly Section[] = SECTIONS.filter((s) => s.navOrder !== undefined).sort(
  (a, b) => (a.navOrder ?? 0) - (b.navOrder ?? 0),
);

/** Rail (desktop) / dock (mobile) quick navigation: Home, Coding, Jam, Profile. */
export const DOCK_ITEMS: readonly Section[] = SECTIONS.filter((s) => s.dockOrder !== undefined).sort(
  (a, b) => (a.dockOrder ?? 0) - (b.dockOrder ?? 0),
);

export const PUBLIC_SECTIONS: readonly Section[] = SECTIONS.filter((s) => s.publicSection);

export interface HomeCard {
  id: string;
  path: string;
  title: string;
  description: string;
  icon: LucideIcon;
  visibilityKey?: string;
}

/** Every public section except Home itself, registry order, uncapped. */
export const HOME_CARDS: readonly HomeCard[] = PUBLIC_SECTIONS.filter((s) => s.id !== "home").map((s) => ({
  id: s.id,
  path: s.path,
  title: s.homeCard?.title ?? s.title,
  description: s.homeCard?.description ?? s.about,
  icon: s.icon,
  visibilityKey: s.visibilityKey,
}));

export const SEARCH_PAGES = PUBLIC_SECTIONS.map((s) => ({
  title: s.homeCard?.title ?? s.title,
  subtitle: s.homeCard?.description ?? s.about,
  href: s.path,
  kind: s.searchKind ?? "Page",
  key: s.visibilityKey,
  icon: s.icon,
}));

export const PAGE_TITLE_BY_PATH: Readonly<Record<string, string>> = Object.fromEntries(
  SECTIONS.map((s) => [s.path, s.title]),
);

export const VISIBILITY_SECTIONS: readonly { key: string; title: string }[] = [
  ...SECTIONS.filter((s) => s.visibilityKey).map((s) => ({ key: s.visibilityKey as string, title: s.title })),
  { key: "auth", title: "Sign-in requirement" },
];

export function sectionByPath(pathname: string): Section | undefined {
  return SECTIONS.find((s) => s.path === pathname);
}

export function isActivePath(pathname: string, path: string): boolean {
  if (path === "/") return pathname === "/";
  return pathname === path || pathname.startsWith(`${path}/`);
}
