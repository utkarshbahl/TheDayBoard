import { describe, expect, it } from "vitest";
import {
  type AdminUser,
  type ContentReport,
  filterContentReports,
  sortAdminUsers,
  sortContentReports,
} from "@/lib/data/admin";
import {
  groupClubs,
  parseClubNotes,
  parseClubReminders,
  sanitizeRichText,
  toggleClubReminder,
} from "@/lib/data/clubs";
import { mergeRatingHistories, parseRatingHistory } from "@/lib/data/coding";
import {
  deriveAchievements,
  isPersonalBest,
  parseWeeklyEntries,
  weekKeyOf,
  weeklyLeaderboard,
} from "@/lib/data/games";
import { isReactionMessage, parseSavedPlaylists, playlistFromTracks, reactionCounts } from "@/lib/data/jam";
import {
  centreCropRect,
  type LostFoundItem,
  matchKey,
  parseMatchDecisions,
  suggestedMatches,
} from "@/lib/data/lost";

describe("clubs search + filter chips", () => {
  it("searches name, focus and description within the category filter", () => {
    const robotics = groupClubs("all", "robotics");
    expect(robotics.flatMap((group) => group.clubs.map((club) => club.name))).toContain("Phoenix");
    expect(groupClubs("sports", "robotics")).toEqual([]);
    expect(groupClubs("cultural", "dance")[0].clubs.map((club) => club.name)).toContain("Insignia");
  });

  it("drops empty groups and requires every search word", () => {
    expect(groupClubs("all", "zzz-no-match")).toEqual([]);
    const names = groupClubs("all", "team sport").flatMap((g) => g.clubs.map((c) => c.name));
    expect(names).toContain("Basketball");
    expect(names).not.toContain("Chess");
  });
});

describe("club announcement sanitising", () => {
  it("strips unknown nodes/marks and unsafe links, keeps formatted text", () => {
    const clean = sanitizeRichText({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hi ", marks: [{ type: "bold" }, { type: "onclick" }] },
            {
              type: "text",
              text: "click",
              marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
            },
            {
              type: "text",
              text: "site",
              marks: [{ type: "link", attrs: { href: "https://example.com" } }],
            },
          ],
        },
        { type: "script", content: [{ type: "text", text: "kept as text" }] },
      ],
    });
    const json = JSON.stringify(clean);
    expect(json).not.toContain("javascript:");
    expect(json).not.toContain("onclick");
    expect(json).not.toContain("script");
    expect(json).toContain("https://example.com/");
    expect(json).toContain("kept as text");
  });

  it("parseClubNotes sanitises and drops unknown clubs / empty docs", () => {
    const notes = parseClubNotes(
      JSON.stringify({
        Phoenix: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Meet Friday" }] }],
        },
        Nope: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x" }] }] },
        Chess: { type: "doc", content: [{ type: "paragraph", content: [] }] },
      }),
    );
    expect(Object.keys(notes)).toEqual(["Phoenix"]);
  });

  it("reminder opt-ins round-trip and ignore unknown clubs", () => {
    expect(parseClubReminders('["Phoenix","Nope","Phoenix"]')).toEqual(["Phoenix"]);
    expect(toggleClubReminder(["Phoenix"], "Phoenix")).toEqual([]);
    expect(toggleClubReminder([], "Chess")).toEqual(["Chess"]);
    expect(parseClubReminders("not json")).toEqual([]);
  });
});

const item = (partial: Partial<LostFoundItem>): LostFoundItem => ({
  id: "1",
  item_type: "lost",
  title: "",
  description: "",
  contact: "a@b.c",
  photo_url: null,
  created_at: "2027-01-01T00:00:00Z",
  ...partial,
});

describe("lost & found suggested matches", () => {
  it("pairs lost with found on shared meaningful words, explainably", () => {
    const matches = suggestedMatches([
      item({ id: "l1", title: "Blue water bottle", description: "Steel bottle left in library" }),
      item({
        id: "f1",
        item_type: "found",
        title: "Water bottle",
        description: "Blue steel bottle near library desk",
      }),
      item({ id: "f2", item_type: "found", title: "Umbrella", description: "Red umbrella in mess" }),
    ]);
    expect(matches).toHaveLength(1);
    expect(matchKey(matches[0])).toBe("l1:f1");
    expect(matches[0].shared).toContain("bottle");
  });

  it("does not suggest on one generic shared word", () => {
    const matches = suggestedMatches([
      item({ id: "l1", title: "Notebook", description: "Spiral notebook" }),
      item({ id: "f1", item_type: "found", title: "Keys", description: "Notebook paper nearby" }),
    ]);
    expect(matches).toEqual([]);
  });

  it("match decisions parse strictly", () => {
    expect(parseMatchDecisions('{"a:b":"confirmed","c:d":"maybe"}')).toEqual({ "a:b": "confirmed" });
    expect(parseMatchDecisions(null)).toEqual({});
  });

  it("centre crop rect matches the 16:9 card frame", () => {
    expect(centreCropRect(1600, 900)).toEqual({ x: 0, y: 0, width: 1600, height: 900 });
    expect(centreCropRect(900, 1600)).toEqual({ x: 0, y: 547, width: 900, height: 506 });
    expect(centreCropRect(3200, 900).width).toBe(1600);
    expect(centreCropRect(0, 0)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe("games weekly board, achievements, personal best", () => {
  it("week key is the Monday of the local week", () => {
    // 2027-01-01 is a Friday; its Monday is 2026-12-28.
    expect(weekKeyOf(new Date(2027, 0, 1))).toBe("2026-12-28");
    expect(weekKeyOf(new Date(2027, 0, 4))).toBe("2027-01-04");
  });

  it("weekly leaderboard only counts this week and respects lower-is-better", () => {
    const now = new Date(2027, 0, 6);
    const board = weeklyLeaderboard(
      [
        { game: "typing", score: 50, label: "@a", at: new Date(2027, 0, 5).toISOString() },
        { game: "typing", score: 70, label: "@b", at: new Date(2027, 0, 6).toISOString() },
        { game: "typing", score: 99, label: "@old", at: new Date(2026, 11, 20).toISOString() },
        { game: "memory", score: 20, label: "@a", at: new Date(2027, 0, 5).toISOString() },
        { game: "memory", score: 12, label: "@b", at: new Date(2027, 0, 5).toISOString() },
      ],
      now,
    );
    expect(board.find((g) => g.game === "typing")?.entries.map((e) => e.score)).toEqual([70, 50]);
    expect(board.find((g) => g.game === "memory")?.entries.map((e) => e.score)).toEqual([12, 20]);
  });

  it("weekly entries parse strictly", () => {
    expect(parseWeeklyEntries('[{"game":"nope","score":1,"label":"x","at":"2027-01-01"}]')).toEqual([]);
    expect(parseWeeklyEntries("junk")).toEqual([]);
  });

  it("achievements derive only from real stats", () => {
    const badges = deriveAchievements({
      streakCurrent: 3,
      streakLongest: 3,
      totalPlays: 0,
      gamesPlayed: 0,
      localBests: { typing: 45, mines: 200 },
    });
    const earned = badges.filter((badge) => badge.earned).map((badge) => badge.id);
    expect(earned).toContain("streak-3");
    expect(earned).toContain("fast-fingers");
    expect(earned).not.toContain("mine-sweeper");
    expect(earned).not.toContain("regular");
  });

  it("personal best respects direction and first score", () => {
    expect(isPersonalBest("typing", 40, 45)).toBe(true);
    expect(isPersonalBest("typing", 40, 40)).toBe(false);
    expect(isPersonalBest("memory", 20, 16)).toBe(true);
    expect(isPersonalBest("memory", 20, 24)).toBe(false);
    expect(isPersonalBest("snake", null, 10)).toBe(true);
    expect(isPersonalBest("reaction", null, 200)).toBe(false);
  });
});

describe("coding rating history (real data only)", () => {
  it("parses Codeforces user.rating and rejects anything else", () => {
    const points = parseRatingHistory({
      status: "OK",
      result: [
        { contestName: "Round #2", ratingUpdateTimeSeconds: 2000, newRating: 1450 },
        { contestName: "Round #1", ratingUpdateTimeSeconds: 1000, newRating: 1400 },
      ],
    });
    expect(points.map((point) => point.rating)).toEqual([1400, 1450]);
    expect(parseRatingHistory({ status: "FAILED", result: [] })).toEqual([]);
    expect(parseRatingHistory(null)).toEqual([]);
    expect(parseRatingHistory({ status: "OK", result: [{ newRating: "x" }] })).toEqual([]);
  });

  it("merges histories carrying the last known rating forward", () => {
    const merged = mergeRatingHistories(
      [{ at: 1000, rating: 1400, contest: "" }],
      [
        { at: 500, rating: 1200, contest: "" },
        { at: 2000, rating: 1300, contest: "" },
      ],
    );
    expect(merged).toEqual([
      { at: 500, first: null, second: 1200 },
      { at: 1000, first: 1400, second: 1200 },
      { at: 2000, first: 1400, second: 1300 },
    ]);
  });
});

describe("jam playlists + reactions", () => {
  const track = {
    provider: "youtube",
    videoId: "abc",
    url: "https://youtube.com/watch?v=abc",
    title: "Song",
    subtitle: null,
    thumbnail: null,
    durationSeconds: 180,
  };

  it("playlist snapshots dedupe and require a name and tracks", () => {
    const playlist = playlistFromTracks("  Evening  ", [track, track], new Date(2027, 0, 1));
    expect(playlist?.name).toBe("Evening");
    expect(playlist?.tracks).toHaveLength(1);
    expect(playlistFromTracks("", [track], new Date())).toBeNull();
    expect(playlistFromTracks("x", [], new Date())).toBeNull();
  });

  it("saved playlists parse strictly", () => {
    expect(parseSavedPlaylists('[{"id":"1","name":"A","tracks":[]}]')).toEqual([]);
    expect(
      parseSavedPlaylists(JSON.stringify([{ id: "1", name: "A", tracks: [track], savedAt: "x" }])),
    ).toHaveLength(1);
  });

  it("reactions are exactly-one-emoji chat messages, counted", () => {
    expect(isReactionMessage("🔥")).toBe(true);
    expect(isReactionMessage("🔥🔥")).toBe(false);
    expect(isReactionMessage("nice 🔥")).toBe(false);
    expect(reactionCounts([{ body: "🔥" }, { body: "hello" }, { body: "🔥" }, { body: "❤️" }])).toEqual([
      { emoji: "❤️", count: 1 },
      { emoji: "🔥", count: 2 },
    ]);
  });
});

const user = (partial: Partial<AdminUser>): AdminUser => ({
  id: "1",
  email: "",
  display_name: "",
  username: "",
  avatar_url: "",
  branch: "",
  batch_year: null,
  app_role: "user",
  is_active: true,
  created_at: "2027-01-01T00:00:00Z",
  ...partial,
});

const report = (partial: Partial<ContentReport>): ContentReport => ({
  id: "1",
  reporter_id: "u1",
  target_kind: "jam-message",
  target_id: "m1",
  target_label: "Jam chat message",
  reason: "spam",
  detail: "",
  status: "open",
  created_at: "2027-01-01T00:00:00Z",
  ...partial,
});

describe("admin sortable tables + report queue helpers", () => {
  it("sorts users by name, username and signup date", () => {
    const users = [
      user({ id: "1", display_name: "Zoya", username: "zoya", created_at: "2027-01-02T00:00:00Z" }),
      user({ id: "2", display_name: "Aman", username: "", created_at: "2027-01-03T00:00:00Z" }),
    ];
    expect(sortAdminUsers(users, "name").map((u) => u.id)).toEqual(["2", "1"]);
    expect(sortAdminUsers(users, "newest").map((u) => u.id)).toEqual(["2", "1"]);
    expect(sortAdminUsers(users, "oldest").map((u) => u.id)).toEqual(["1", "2"]);
    // Missing @username sorts last, never first.
    expect(sortAdminUsers(users, "username").map((u) => u.id)).toEqual(["1", "2"]);
  });

  it("filters and sorts content reports", () => {
    const reports = [
      report({ id: "1", reason: "spam", created_at: "2027-01-01T00:00:00Z" }),
      report({ id: "2", reason: "abuse", status: "resolved", created_at: "2027-01-03T00:00:00Z" }),
      report({ id: "3", reason: "spam", detail: "crypto scam", created_at: "2027-01-02T00:00:00Z" }),
    ];
    expect(filterContentReports(reports, "", "open").map((r) => r.id)).toEqual(["1", "3"]);
    expect(filterContentReports(reports, "crypto", "all").map((r) => r.id)).toEqual(["3"]);
    expect(sortContentReports(reports, "newest").map((r) => r.id)).toEqual(["2", "3", "1"]);
    expect(sortContentReports(reports, "oldest").map((r) => r.id)).toEqual(["1", "3", "2"]);
  });
});
