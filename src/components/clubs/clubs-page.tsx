"use client";

// Campus Clubs (legacy clubs.html + scripts/clubs.js): pulse band,
// grouped directory with a category filter. No public counts
// (rule wins over legacy pulse counts), no interest/share buttons.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CLUB_CATEGORIES, type ClubFilter, clubCategoryLabel, groupClubs } from "@/lib/data/clubs";

const FILTERS: { id: ClubFilter; label: string }[] = [
  { id: "all", label: "All clubs" },
  ...CLUB_CATEGORIES.map((category) => ({ id: category.id as ClubFilter, label: category.label })),
];

export function ClubsPage() {
  const [filter, setFilter] = useState<ClubFilter>("all");
  const groups = groupClubs(filter);

  return (
    <section className="wrap flex flex-col gap-5 page-shell">
      <header>
        <h1 className="text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Find your people.
        </h1>
        <p className="mt-1 max-w-2xl text-[length:var(--type-body)] font-medium text-cobalt-muted">
          From late-night builds to centre-stage performances, there is a campus club waiting for your
          curiosity.
        </p>
      </header>

      <p className="flex min-h-[var(--dimension-tile-xl)] items-center rounded-[var(--radius)] border border-cobalt-cta bg-cobalt-cta p-4.5 text-sm leading-[var(--leading-copy)] font-extrabold text-cobalt-cta-ink">
        Pick an arena, meet your crew, and make campus feel like yours.
      </p>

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
                ? "pill-active h-[var(--filter-pill-height)] px-[var(--pill-pad-x)] text-xs"
                : "h-[var(--filter-pill-height)] bg-[var(--glass-fill)] glass-blur px-[var(--pill-pad-x)] text-xs text-cobalt-muted"
            }
            aria-pressed={filter === option.id}
            onClick={() => setFilter(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </fieldset>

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
                  <CardContent className="flex h-full min-h-50 flex-col gap-2 p-5">
                    <span className="font-mono text-[length:var(--type-micro)] font-extrabold tracking-widest text-cobalt-cta uppercase">
                      {clubCategoryLabel(club.category)}
                    </span>
                    <h3 className="mt-2 text-[length:var(--type-title-sm)] leading-[var(--leading-tight)] font-extrabold tracking-tight">
                      {club.name}
                    </h3>
                    <p className="text-base leading-[var(--leading-copy-lg)] font-medium text-cobalt-muted">
                      {club.description}
                    </p>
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

      <p className="max-w-2xl border-t border-border pt-5 text-sm leading-[var(--leading-copy-lg)] font-medium text-cobalt-muted">
        Organisation details change over time. Confirm current recruitment, events, and contacts through each
        club&apos;s official channels.
      </p>
    </section>
  );
}
