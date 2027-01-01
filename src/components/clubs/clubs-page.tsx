"use client";

import { Bell, BellRing, Search } from "lucide-react";
// Campus Clubs (legacy clubs.html + scripts/clubs.js): pulse band
// layout restored per screenshot (2027-01-01) — stat cards + banner
// row, equal filter pills, shown/group counts derived from data,
// grouped directory. No interest/share buttons.
import { useEffect, useMemo, useState } from "react";
import { ReportButton } from "@/components/lost/content-report";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RichTextView } from "@/components/ui/rich-text-view";
import {
  CLUB_CATEGORIES,
  CLUBS,
  type ClubFilter,
  type ClubNotes,
  clubCategoryLabel,
  groupClubs,
  loadClubReminders,
  parseClubNotes,
  saveClubReminders,
  toggleClubReminder,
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
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<ClubNotes>({});
  // Event-reminder opt-ins live on this device only (no events
  // backend); the button copy says so instead of promising a push.
  const [reminders, setReminders] = useState<string[]>([]);
  const groups = useMemo(() => groupClubs(filter, query), [filter, query]);

  useEffect(() => {
    setReminders(loadClubReminders());
  }, []);

  const onToggleReminder = (clubName: string) => {
    setReminders((previous) => {
      const next = toggleClubReminder(previous, clubName);
      saveClubReminders(next);
      return next;
    });
  };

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

      <div className="grid grid-cols-2 items-stretch gap-3 min901:grid-cols-5">
        {[
          { value: String(CLUBS.length), label: "Communities" },
          { value: String(CLUB_CATEGORIES.length).padStart(2, "0"), label: "Ways to play" },
          { value: "∞", label: "Reasons to join" },
        ].map((stat) => (
          <Card key={stat.label} className="glass h-full">
            <CardContent className="flex h-full flex-col justify-between gap-6">
              <span className="text-[length:var(--page-title-size)] leading-none font-extrabold tracking-tight">
                {stat.value}
              </span>
              <span className="text-[length:var(--type-caption)] font-bold tracking-widest text-cobalt-muted uppercase">
                {stat.label}
              </span>
            </CardContent>
          </Card>
        ))}
        <p className="col-span-2 flex items-center rounded-[var(--radius)] border border-cobalt-cta bg-cobalt-cta p-[var(--card-pad)] text-[length:var(--type-heading-sm-fluid)] leading-[var(--leading-snug)] font-extrabold tracking-[length:var(--tracking-tight)] text-cobalt-cta-ink max700:p-[var(--card-pad-mobile)]">
          Pick an arena, meet your crew, and make campus feel like yours.
        </p>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="clubSearch">Search clubs</Label>
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-cobalt-muted"
          />
          <Input
            id="clubSearch"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name, focus, or activity — e.g. robotics, dance, chess"
            className="pl-11"
          />
        </div>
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
      </div>

      {groups.length === 0 ? (
        <Card className="glass">
          <CardContent className="flex flex-col items-start gap-3">
            <p className="font-medium text-cobalt-muted">
              {query.trim() ? `No clubs match “${query.trim()}”.` : "No clubs in this category."}
            </p>
            <Button
              type="button"
              onClick={() => {
                setFilter("all");
                setQuery("");
              }}
            >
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
            <div className="grid w-full grid-cols-1 gap-3.5 min701:grid-cols-2 min901:grid-cols-3">
              {group.clubs.map((club) => (
                <Card key={club.name} className="glass hover:border-cobalt-cta">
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
                    <p className="mt-auto pt-4 font-mono text-[length:var(--type-caption)] font-bold tracking-wide uppercase">
                      {club.focus}
                    </p>
                    <Button
                      type="button"
                      variant={reminders.includes(club.name) ? "primary" : "secondary"}
                      size="compact"
                      className="w-full"
                      aria-pressed={reminders.includes(club.name)}
                      onClick={() => onToggleReminder(club.name)}
                    >
                      {reminders.includes(club.name) ? <BellRing aria-hidden /> : <Bell aria-hidden />}
                      {reminders.includes(club.name)
                        ? "Event reminders on (this device)"
                        : "Remind me about events"}
                    </Button>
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
