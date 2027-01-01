// Campus clubs directory, ported verbatim from CLUBS in legacy
// scripts/config.js (labels + items) and scripts/clubs.js (grouped
// by category, category filter). Static central data — no Admin
// setting or table backs it in legacy. Interest/share buttons were
// removed from Clubs and are deliberately not reintroduced.
export const CLUB_CATEGORIES = [
  { id: "tech", label: "Science & technology" },
  { id: "cultural", label: "Cultural" },
  { id: "sports", label: "Sports" },
] as const;

export type ClubCategoryId = (typeof CLUB_CATEGORIES)[number]["id"];
export type ClubFilter = ClubCategoryId | "all";

export interface Club {
  category: ClubCategoryId;
  name: string;
  focus: string;
  description: string;
}

export const CLUBS: readonly Club[] = [
  {
    category: "tech",
    name: "Astronomy",
    focus: "Astronomy and space science",
    description: "Observations, outreach, and curiosity about the universe.",
  },
  {
    category: "tech",
    name: "Cipher",
    focus: "Cryptology and cyber security",
    description: "Security learning, awareness, and technical problem-solving.",
  },
  {
    category: "tech",
    name: "Cybros",
    focus: "Competitive programming",
    description: "Coding practice, contests, and collaborative problem-solving.",
  },
  {
    category: "tech",
    name: "E-Cell",
    focus: "Entrepreneurship",
    description: "Startup thinking, founder conversations, and enterprise initiatives.",
  },
  {
    category: "tech",
    name: "Finlogue",
    focus: "Finance and fintech",
    description: "Financial literacy, markets, and technology-driven finance.",
  },
  {
    category: "tech",
    name: "Phoenix",
    focus: "Robotics",
    description: "Robotics projects, design, and hands-on engineering.",
  },
  {
    category: "tech",
    name: "Qbit",
    focus: "Quantum computing",
    description: "Quantum concepts, algorithms, and emerging computation.",
  },
  {
    category: "tech",
    name: "TEDx",
    focus: "Ideas and public dialogue",
    description: "Independent talks and conversations around ideas worth spreading.",
  },
  {
    category: "cultural",
    name: "Aaveg",
    focus: "Street theatre",
    description: "Performance-led social awareness and campus expression.",
  },
  {
    category: "cultural",
    name: "Capriccio",
    focus: "Music",
    description: "Vocal and instrumental music, performances, and practice.",
  },
  {
    category: "cultural",
    name: "Eminence",
    focus: "Fashion",
    description: "Fashion, styling, and stage presentation.",
  },
  {
    category: "cultural",
    name: "Fundoo",
    focus: "Festival community",
    description: "Celebrating festivals and building a sense of community.",
  },
  {
    category: "cultural",
    name: "Imagination",
    focus: "Photography and cinematography",
    description: "Visual storytelling, photography, and film-making.",
  },
  {
    category: "cultural",
    name: "Insignia",
    focus: "Dance",
    description: "Dance practice, choreography, and stage performances.",
  },
  {
    category: "cultural",
    name: "Rendition",
    focus: "Theatre",
    description: "Theatre, mime, monologues, and live performance.",
  },
  {
    category: "cultural",
    name: "Sankalp",
    focus: "Social welfare",
    description: "Community service and social-impact initiatives.",
  },
  {
    category: "cultural",
    name: "Vignette",
    focus: "Art and design",
    description: "Art, illustration, design, and creative workshops.",
  },
  {
    category: "sports",
    name: "Badminton",
    focus: "Racquet sport",
    description: "Practice sessions and inter-college competition.",
  },
  {
    category: "sports",
    name: "Basketball",
    focus: "Team sport",
    description: "Training, tournaments, and campus competition.",
  },
  {
    category: "sports",
    name: "Carrom",
    focus: "Indoor sport",
    description: "Precision, strategy, and friendly competition.",
  },
  {
    category: "sports",
    name: "Chess",
    focus: "Mind sport",
    description: "Chess practice, strategy, and competitive play.",
  },
  {
    category: "sports",
    name: "Cricket",
    focus: "Team sport",
    description: "Campus cricket, training, and tournaments.",
  },
  {
    category: "sports",
    name: "Football",
    focus: "Team sport",
    description: "Training, fixtures, and inter-college play.",
  },
  {
    category: "sports",
    name: "Kabaddi",
    focus: "Team sport",
    description: "Practice and competitive kabaddi.",
  },
  {
    category: "sports",
    name: "Lawn Tennis",
    focus: "Racquet sport",
    description: "Coaching, practice, and match play.",
  },
  {
    category: "sports",
    name: "Squash",
    focus: "Racquet sport",
    description: "A campus community for regular squash practice.",
  },
  {
    category: "sports",
    name: "Table Tennis",
    focus: "Indoor sport",
    description: "Practice, tournaments, and competitive play.",
  },
  {
    category: "sports",
    name: "Volleyball",
    focus: "Team sport",
    description: "Team training and inter-college tournaments.",
  },
  {
    category: "sports",
    name: "Zenith",
    focus: "Fitness",
    description: "Fitness routines, wellness activities, and active living.",
  },
];

/**
 * Admin club notes: one structured rich-text document (Tiptap JSON)
 * per club name, stored as JSON in site_settings `club_notes`.
 * Structured nodes only — never HTML — so the public page renders
 * them through the safe node walker in ui/rich-text-view.
 */
export interface RichTextMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface RichTextNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: RichTextMark[];
  content?: RichTextNode[];
}

/** Club name -> note document. Only clubs in CLUBS are kept. */
export type ClubNotes = Record<string, RichTextNode>;

function isRichTextNode(value: unknown): value is RichTextNode {
  if (!value || typeof value !== "object") return false;
  const node = value as RichTextNode;
  if (typeof node.type !== "string") return false;
  if (node.text !== undefined && typeof node.text !== "string") return false;
  if (node.content !== undefined && (!Array.isArray(node.content) || !node.content.every(isRichTextNode))) {
    return false;
  }
  return true;
}

/** Parse the stored `club_notes` JSON; anything malformed is dropped. */
export function parseClubNotes(raw: string | null | undefined): ClubNotes {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const known = new Set(CLUBS.map((club) => club.name));
    const notes: ClubNotes = {};
    for (const [name, doc] of Object.entries(parsed)) {
      if (known.has(name) && isRichTextNode(doc) && doc.type === "doc") {
        const clean = sanitizeRichText(doc);
        if (clean && richTextHasText(clean)) notes[name] = clean;
      }
    }
    return notes;
  } catch {
    return {};
  }
}

export function richTextHasText(node: RichTextNode | null | undefined): boolean {
  if (!node) return false;
  if (node.text?.trim()) return true;
  return (node.content ?? []).some(richTextHasText);
}

export function clubCategoryLabel(id: ClubCategoryId): string {
  return CLUB_CATEGORIES.find((category) => category.id === id)?.label ?? id;
}

const RICH_TEXT_NODES = new Set([
  "doc",
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "hardBreak",
  "text",
]);
const RICH_TEXT_MARKS = new Set(["bold", "italic", "link"]);

function safeRichTextHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Defence in depth for stored announcements: strip every node/mark
 * outside the renderer's allowlist (and unsafe link targets) at
 * parse time, so nothing downstream can ever see raw markup,
 * event handlers, or javascript: links. Returns null for a
 * non-document root.
 */
export function sanitizeRichText(node: RichTextNode): RichTextNode | null {
  if (node.type !== "doc") return null;
  // Unknown wrappers are unwrapped (children kept, wrapper and its
  // attributes dropped) so formatted text survives without markup.
  const clean = (current: RichTextNode): RichTextNode[] => {
    const content = (current.content ?? []).flatMap(clean);
    if (!RICH_TEXT_NODES.has(current.type)) return content;
    const marks = (current.marks ?? []).flatMap((mark) => {
      if (!RICH_TEXT_MARKS.has(mark.type)) return [];
      if (mark.type === "link") {
        const href = safeRichTextHref(mark.attrs?.href);
        return href ? [{ type: "link", attrs: { href } }] : [];
      }
      return [{ type: mark.type }];
    });
    return [
      {
        type: current.type,
        ...(current.type === "text" ? { text: current.text ?? "" } : {}),
        ...(marks.length ? { marks } : {}),
        ...(current.content ? { content } : {}),
      },
    ];
  };
  return clean(node)[0] ?? null;
}

/** Case-insensitive search across name, focus, description, category. */
export function clubMatchesQuery(club: Club, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack =
    `${club.name} ${club.focus} ${club.description} ${clubCategoryLabel(club.category)}`.toLowerCase();
  return needle.split(/\s+/).every((word) => haystack.includes(word));
}

/**
 * Groups in legacy label order; a single-category filter keeps one
 * group. Empty groups (after search) are dropped so the directory
 * never shows a heading with nothing under it.
 */
export function groupClubs(
  filter: ClubFilter,
  query = "",
): { id: ClubCategoryId; label: string; clubs: Club[] }[] {
  return CLUB_CATEGORIES.filter((category) => filter === "all" || category.id === filter)
    .map((category) => ({
      id: category.id,
      label: category.label,
      clubs: CLUBS.filter((club) => club.category === category.id && clubMatchesQuery(club, query)),
    }))
    .filter((group) => group.clubs.length > 0);
}

// --- Event reminders (opt-in, this device only) --------------------
// There is no club-events table, so a reminder opt-in is stored
// locally and labelled as such; it never claims a push will arrive.
export const CLUB_REMINDERS_STORAGE_KEY = "dayboard-club-event-reminders-v1";

export function parseClubReminders(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const known = new Set(CLUBS.map((club) => club.name));
    return [...new Set(parsed.filter((name): name is string => typeof name === "string" && known.has(name)))];
  } catch {
    return [];
  }
}

export function toggleClubReminder(reminders: readonly string[], clubName: string): string[] {
  return reminders.includes(clubName)
    ? reminders.filter((name) => name !== clubName)
    : [...reminders, clubName];
}

export function loadClubReminders(): string[] {
  try {
    return parseClubReminders(localStorage.getItem(CLUB_REMINDERS_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function saveClubReminders(reminders: readonly string[]): void {
  try {
    localStorage.setItem(CLUB_REMINDERS_STORAGE_KEY, JSON.stringify(reminders));
  } catch {
    // Device-local opt-in is best-effort.
  }
}
