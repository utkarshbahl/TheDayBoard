"use client";

// Campus Clubs (legacy clubs.html + scripts/clubs.js): grouped
// directory with a category filter. No interest/share buttons
// (removed, not reintroduced) and no public counts.
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CLUB_CATEGORIES, type ClubFilter, clubCategoryLabel, groupClubs } from "@/lib/data/clubs";
import { cn } from "@/lib/utils";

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
        <h1 className="text-[length:var(--page-title-size)] leading-[1.03] font-extrabold tracking-[-0.045em]">Find your people.</h1>
        <p className="mt-1 max-w-2xl text-[length:var(--type-body)] font-medium text-cobalt-muted">
          From late-night builds to centre-stage performances, there is a campus club waiting for your
          curiosity.
        </p>
        <p className="mt-2 text-sm font-medium text-cobalt-muted">
          Pick an arena, meet your crew, and make campus feel like yours.
        </p>
      </header>

      <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">Club category</legend>
        {FILTERS.map((option) => (
          <Button
            key={option.id}
            type="button"
            variant={filter === option.id ? "primary" : "secondary"}
            size="sm" className={filter === option.id ? "pill-active h-[var(--filter-pill-height)] px-[var(--pill-pad-x)] text-xs" : "h-[var(--filter-pill-height)] bg-[var(--glass-fill)] glass-blur px-[var(--pill-pad-x)] text-xs text-cobalt-muted"}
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
            <h2 id={`${group.id}Clubs`} className="border-b border-border pb-3 text-[clamp(1.375rem,3vw,1.875rem)] font-extrabold tracking-tight">
              {group.label}
            </h2>
            <div className="grid w-full grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {group.clubs.map((club) => (
                <Card key={club.name} className="glass">
                  <CardContent className="flex h-full min-h-50 flex-col gap-2 p-5">
                    <Badge variant="secondary" className="self-start">
                      {clubCategoryLabel(club.category)}
                    </Badge>
                    <h3 className="text-[length:var(--type-title-sm)] font-extrabold tracking-tight">{club.name}</h3>
                    <p className="text-base leading-relaxed font-medium text-cobalt-muted">
                      {club.description}
                    </p>
                    <p className={cn("mt-auto pt-1 text-sm font-bold text-cobalt-cta")}>{club.focus}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        ))}
      </section>

      <p className="text-sm font-medium text-cobalt-muted">
        Organisation details change over time. Confirm current recruitment, events, and contacts through each
        club&apos;s official channels.
      </p>
    </section>
  );
}
