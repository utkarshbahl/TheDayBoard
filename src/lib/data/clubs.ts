// Campus clubs directory, ported verbatim from CLUBS in legacy
// scripts/config.js (labels + items) and scripts/clubs.js (grouped
// by category, category filter). Static central data — no Admin
// setting or table backs it in legacy. Interest/share buttons were
// removed from Clubs and are deliberately not reintroduced; public
// counts are not shown (sitewide rule), so legacy "N clubs shown"
// and group counts are omitted.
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

export function clubCategoryLabel(id: ClubCategoryId): string {
  return CLUB_CATEGORIES.find((category) => category.id === id)?.label ?? id;
}

/** Groups in legacy label order; a single-category filter keeps one group. */
export function groupClubs(filter: ClubFilter): { id: ClubCategoryId; label: string; clubs: Club[] }[] {
  return CLUB_CATEGORIES.filter((category) => filter === "all" || category.id === filter).map((category) => ({
    id: category.id,
    label: category.label,
    clubs: CLUBS.filter((club) => club.category === category.id),
  }));
}
