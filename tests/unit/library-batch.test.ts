import { describe, expect, it } from "vitest";
import { buildClubGraph } from "@/components/clubs/club-graph";
import { CLUBS } from "@/lib/data/clubs";
import { validateCsvDateRows } from "@/lib/data/csv-dates";
import { isReactionMessage, reactionCounts } from "@/lib/data/jam";

describe("PapaParse CSV date validation", () => {
  it("accepts valid rows and reports bad rows without dropping good ones", () => {
    const preview = validateCsvDateRows([
      {
        title: "Republic Day",
        date_type: "holiday",
        starts_on: "2027-01-26",
        ends_on: "",
        details: "",
        source_url: "",
      },
      { title: "Bad type", date_type: "party", starts_on: "2027-02-01" },
      { title: "Bad day", date_type: "exam", starts_on: "2027-02-30" },
      { title: "Backwards", date_type: "break", starts_on: "2027-03-10", ends_on: "2027-03-01" },
      { title: "", starts_on: "" },
    ]);
    expect(preview.valid).toHaveLength(1);
    expect(preview.valid[0].title).toBe("Republic Day");
    expect(preview.errors.map((e) => e.row)).toEqual([3, 4, 5]);
  });
});

describe("Emoji Mart reactions", () => {
  it("accepts quick reactions and any single picker emoji, rejects text", () => {
    expect(isReactionMessage("🔥")).toBe(true);
    expect(isReactionMessage("🫠")).toBe(true);
    expect(isReactionMessage("🔥🔥")).toBe(false);
    expect(isReactionMessage("nice 🔥")).toBe(false);
    expect(isReactionMessage("hello")).toBe(false);
  });
  it("counts picker emoji alongside quick reactions", () => {
    expect(reactionCounts([{ body: "🫠" }, { body: "🔥" }, { body: "🫠" }, { body: "hi" }])).toEqual([
      { emoji: "🔥", count: 1 },
      { emoji: "🫠", count: 2 },
    ]);
  });
});

describe("React Flow club graph", () => {
  it("connects every real club to its real category, nothing invented", () => {
    const { nodes, edges } = buildClubGraph();
    const clubNodes = nodes.filter((node) => node.id.startsWith("club-"));
    expect(clubNodes).toHaveLength(CLUBS.length);
    expect(edges).toHaveLength(CLUBS.length);
    for (const club of CLUBS) {
      expect(
        edges.some((edge) => edge.source === `cat-${club.category}` && edge.target === `club-${club.name}`),
      ).toBe(true);
    }
  });
});

describe("Automerge offline merge", () => {
  it("merges two offline edits without losing either", async () => {
    const Automerge = await import("@automerge/automerge");
    type Doc = { text: string; updatedAt: number };
    const base = Automerge.from<Doc>({ text: "base", updatedAt: 1 });
    const mine = Automerge.change(Automerge.clone(base), (draft: Doc) => {
      draft.text = "mine offline";
    });
    const theirs = Automerge.change(Automerge.clone(base), (draft: Doc) => {
      draft.updatedAt = 2;
    });
    const merged = Automerge.merge(mine, theirs);
    expect(merged.text).toBe("mine offline");
    expect(merged.updatedAt).toBe(2);
  });
});
