"use client";

// Campus Clubs (legacy clubs.html + scripts/clubs.js): pulse band,
// grouped directory with a category filter. No public counts
// (rule wins over legacy pulse counts), no interest/share buttons.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RichTextView } from "@/components/ui/rich-text-view";
import {
  CLUB_CATEGORIES,
  type ClubFilter,
  type ClubNotes,
  clubCategoryLabel,
  groupClubs,
  parseClubNotes,
} from "@/lib/data/clubs";
import { fetchSiteSetting, SITE_SETTING_KEYS } from "@/lib/data/settings";

const FILTERS: { id: ClubFilter; label: string }[] = [
  { id: "all", label: "All clubs" },
  ...CLUB_CATEGORIES.map((category) => ({ id: category.id as ClubFilter, label: category.label })),
];

export function ClubsPage() {
  const [filter, setFilter] = useState<ClubFilter>("all");
  const [search, setSearch] = useState("");
  const [notes, setNotes] = useState<ClubNotes>({});
  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    return groupClubs(filter)
      .map((group) => ({
        ...group,
        clubs: query
          ? group.clubs.filter((club) =>
              `${club.name} ${club.focus} ${club.description} ${clubCategoryLabel(club.category)}`
                .toLowerCase()
                .includes(query),
            )
          : group.clubs,
      }))
      .filter((group) => group.clubs.length > 0);
  }, [filter, search]);

  // Admin club notes (site_settings club_notes); a failed load simply
  // leaves the directory as it is, with no notes shown.
  useEffect(() => {
    let cancelled = false;
    fetchSiteSetting(SITE_SETTING_KEYS.clubNotes)
      .then((raw) => {
        if (!cancelled) setNotes(parseClubNotes(raw));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <h1 className="text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Find your people.
        </h1>
        <p className="mt-1 max-w-[var(--measure-copy)] text-[length:var(--type-body)] font-medium text-cobalt-muted">
          From late-night builds to centre-stage performances, there is a campus club waiting for your
          curiosity.
        </p>
      </header>

      <p className="flex min-h-[var(--dimension-tile-xl)] items-center rounded-[var(--radius)] border border-cobalt-cta bg-cobalt-cta p-[var(--card-pad)] text-[length:var(--type-heading-sm-fluid)] leading-[var(--leading-snug)] font-extrabold tracking-[length:var(--tracking-tight)] text-cobalt-cta-ink max700:p-[var(--card-pad-mobile)]">
        Pick an arena, meet your crew, and make campus feel like yours.
      </p>

      <div className="grid gap-3">
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search clubs, interests or activities"
          aria-label="Search clubs"
          className="w-full"
        />
      </div>

      <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">Club category</legend>
        {FILTERS.map((option) => (
          <Button
            key={option.id}
            type="button"
            variant={filter === option.id ? "primary" : "secondary"}
            size="compact"
            className={
              filter === option.id
                ? "pill-active px-[var(--pill-pad-x)] text-xs"
                : "px-[var(--pill-pad-x)] text-xs text-cobalt-text"
            }
            aria-pressed={filter === option.id}
            onClick={() => setFilter(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </fieldset>

      {groups.length === 0 ? (
        <Card className="glass">
          <CardContent className="flex flex-col items-start gap-3">
            <p className="font-medium text-cobalt-muted">No clubs match that search.</p>
            <Button
              type="button"
              onClick={() => {
                setSearch("");
                setFilter("all");
              }}
            >
              Clear search
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <section className="flex flex-col gap-9" aria-label="Campus club directory">
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={`${group.id}Clubs`} className="flex flex-col gap-5">
            <div className="flex items-baseline justify-between gap-5 border-b border-border pb-3">
              <h2
                id={`${group.id}Clubs`}
                className="text-[length:var(--type-clubs-heading)] font-extrabold tracking-tight"
              >
                {group.label}
              </h2>
            </div>
            <div className="grid w-full grid-cols-1 gap-3.5 min701:grid-cols-2 min901:grid-cols-3">
              {group.clubs.map((club) => (
                <Card key={club.name} className="glass hover:border-cobalt-cta">
                  <CardContent className="flex h-full min-h-50 flex-col gap-2">
                    <span className="font-mono text-[length:var(--type-micro)] font-extrabold tracking-widest text-cobalt-cta uppercase">
                      {clubCategoryLabel(club.category)}
                    </span>
                    <h3 className="mt-2 text-[length:var(--type-title-sm)] leading-[var(--leading-tight)] font-extrabold tracking-tight">
                      {club.name}
                    </h3>
                    <p className="text-base leading-[var(--leading-copy-lg)] font-medium text-cobalt-muted">
                      {club.description}
                    </p>
                    {notes[club.name] ? (
                      <RichTextView doc={notes[club.name]} className="border-t border-border pt-3" />
                    ) : null}
                    <p className="mt-auto pt-4 font-mono text-[length:var(--type-caption)] font-bold tracking-wide uppercase">
                      {club.focus}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        ))}
      </section>

      <p className="max-w-[var(--measure-copy)] border-t border-border pt-5 text-sm leading-[var(--leading-copy-lg)] font-medium text-cobalt-muted">
        Organisation details change over time. Confirm current recruitment, events, and contacts through each
        club&apos;s official channels.
      </p>
    </section>
  );
}
