"use client";

// Campus Clubs (legacy clubs.html + scripts/clubs.js): pulse band
// layout restored per screenshot (2027-01-01) — stat cards + banner
// row, equal filter pills, shown/group counts derived from data,
// grouped directory. No interest/share buttons.
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { ReportButton } from "@/components/lost/content-report";

const ClubGraph = dynamic(() => import("@/components/clubs/club-graph").then((m) => m.ClubGraph), {
  ssr: false,
});
// Board buttons load after first paint (2027-01-02 first-load trim):
// the Dialog shell must not weigh every club card's first load. The
// placeholder is the same button row, so nothing shifts.
const ClubBoards = dynamic(() => import("@/components/clubs/club-boards").then((m) => m.ClubBoards), {
  ssr: false,
  loading: () => (
    <div className="flex flex-wrap gap-1.5" aria-hidden>
      {["Sketch", "Whiteboard", "Live notes", "Offline note"].map((label) => (
        <Button key={label} type="button" variant="secondary" size="compact" disabled>
          {label}
        </Button>
      ))}
    </div>
  ),
});

import { Annotate } from "@/components/ui/annotate";
import { AnimatedList } from "@/components/ui/auto-animate";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AnimatedNumber, ListItem } from "@/components/ui/motion";
import { RichTextView } from "@/components/ui/rich-text-view";
import {
  CLUB_CATEGORIES,
  CLUBS,
  type ClubFilter,
  type ClubNotes,
  clubCategoryLabel,
  groupClubs,
  parseClubNotes,
} from "@/lib/data/clubs";
import { useAuthUserId } from "@/lib/data/lost";
import { fetchSiteSetting, SITE_SETTING_KEYS } from "@/lib/data/settings";

const FILTERS: { id: ClubFilter; label: string }[] = [
  { id: "all", label: "All clubs" },
  ...CLUB_CATEGORIES.map((category) => ({ id: category.id as ClubFilter, label: category.label })),
];

export function ClubsPage() {
  const userId = useAuthUserId();
  const [filter, setFilter] = useState<ClubFilter>("all");
  const [graphOpen, setGraphOpen] = useState(false);
  const [notes, setNotes] = useState<ClubNotes>({});
  const groups = useMemo(() => groupClubs(filter), [filter]);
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
          Find your <Annotate>people</Annotate>.
        </h1>
        <p className="mt-1 max-w-[var(--measure-copy)] text-[length:var(--type-body)] font-medium text-cobalt-muted">
          From late-night builds to centre-stage performances, there is a campus club waiting for your
          curiosity.
        </p>
      </header>

      <div className="grid grid-cols-3 items-stretch gap-2 min901:grid-cols-5 min901:gap-3">
        {[
          { value: CLUBS.length, format: undefined, label: "Communities" },
          {
            value: CLUB_CATEGORIES.length,
            format: (n: number) => String(Math.round(n)).padStart(2, "0"),
            label: "Ways to play",
          },
          { value: null, format: undefined, label: "Reasons to join" },
        ].map((stat) => (
          <Card key={stat.label} className="glass h-full">
            <CardContent className="flex h-full flex-col justify-between gap-3 min901:gap-6">
              <span className="text-[length:var(--type-heading-sm-fluid)] leading-none font-extrabold tracking-tight min901:text-[length:var(--page-title-size)]">
                {stat.value === null ? "∞" : <AnimatedNumber value={stat.value} format={stat.format} />}
              </span>
              <span className="text-[length:var(--type-caption)] font-bold tracking-wide text-cobalt-muted uppercase min901:tracking-widest">
                {stat.label}
              </span>
            </CardContent>
          </Card>
        ))}
        <p className="col-span-3 flex items-center min901:col-span-2 rounded-[var(--radius)] border border-cobalt-cta bg-cobalt-cta p-[var(--card-pad)] text-[length:var(--type-heading-sm-fluid)] leading-[var(--leading-snug)] font-extrabold tracking-[length:var(--tracking-tight)] text-cobalt-cta-ink max700:p-[var(--card-pad-mobile)]">
          Pick an arena, meet your crew, and make campus feel like yours.
        </p>
      </div>

      <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0 min901:grid-cols-4">
        <legend className="sr-only">Club category</legend>
        {FILTERS.map((option) => (
          <Button
            key={option.id}
            type="button"
            variant={filter === option.id ? "primary" : "secondary"}
            size="compact"
            className={
              filter === option.id
                ? "pill-active w-full px-[var(--pill-pad-x)] text-sm"
                : "w-full px-[var(--pill-pad-x)] text-sm text-cobalt-text"
            }
            aria-pressed={filter === option.id}
            onClick={() => setFilter(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[length:var(--type-caption)] font-bold text-cobalt-muted">
          {groups.reduce((total, group) => total + group.clubs.length, 0)} clubs shown
        </p>
        <Button
          type="button"
          variant="secondary"
          size="compact"
          aria-expanded={graphOpen}
          onClick={() => setGraphOpen((value) => !value)}
        >
          {graphOpen ? "Hide club map" : "Club map"}
        </Button>
      </div>
      {graphOpen ? (
        <section aria-label="Club map" className="grid gap-2">
          <p className="text-sm font-medium text-cobalt-muted">
            Every category connected to its clubs — drag to pan, pinch or scroll to zoom.
          </p>
          <ClubGraph />
        </section>
      ) : null}

      {groups.length === 0 ? (
        <Card className="glass">
          <CardContent className="flex flex-col items-start gap-3">
            <p className="font-medium text-cobalt-muted">{"No clubs in this category."}</p>
            <Button type="button" onClick={() => setFilter("all")}>
              Show all clubs
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <section className="flex flex-col gap-6" aria-label="Campus club directory">
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={`${group.id}Clubs`} className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between gap-5 border-b border-border pb-3">
              <h2
                id={`${group.id}Clubs`}
                className="text-[length:var(--type-clubs-heading)] font-extrabold tracking-tight"
              >
                {group.label}
              </h2>
              <p className="text-[length:var(--type-caption)] font-bold whitespace-nowrap text-cobalt-muted">
                {group.clubs.length} clubs
              </p>
            </div>
            <AnimatedList className="grid w-full grid-cols-1 gap-3.5 min701:grid-cols-2 min901:grid-cols-3">
              {group.clubs.map((club, clubIndex) => (
                <ListItem key={club.name} index={clubIndex} className="h-full">
                  <Card className="glass h-full hover:border-cobalt-cta">
                    <CardContent className="flex h-full min-h-44 flex-col gap-2">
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
                        <div className="border-t border-border pt-3">
                          <div className="flex items-center justify-between gap-3">
                            <p className="kicker">Announcement</p>
                            <ReportButton
                              kind="club-announcement"
                              targetId={club.name}
                              targetLabel={`${club.name} club announcement`}
                              signedIn={Boolean(userId)}
                              className="min-h-8 py-1 text-xs"
                            />
                          </div>
                          <RichTextView doc={notes[club.name]} className="mt-1" />
                        </div>
                      ) : null}
                      <div className="mt-auto grid gap-2 pt-4">
                        <ClubBoards clubName={club.name} />
                        <p className="font-mono text-[length:var(--type-caption)] font-bold tracking-wide uppercase">
                          {club.focus}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                </ListItem>
              ))}
            </AnimatedList>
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
