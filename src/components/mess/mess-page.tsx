"use client";

import { ChevronDown, Star } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
// Alerts panel sits at the page foot: chunk loads after first paint.
const AlertsPanel = dynamic(
  () => import("@/components/dates/alerts-panel").then((m) => m.AlertsPanel),
  { ssr: false },
);
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Annotate } from "@/components/ui/annotate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
// Mess <Annotate>menu</Annotate> (legacy mess-menu.html + mess-menu-runtime.js +
// service-tables.js): next-meal card, today's meals as a 2x2 grid
// on desktop / one column on mobile (Utkarsh's preview preference,
// overriding legacy stacked), with timings and Now/Up-next badges,
// share today's menu excluding staples, full weekly menu behind a
// toggle — per-day 2x2 meal grid like today, never a table
// (Utkarsh 2027-01-01).
import { ROUTES } from "@/lib/config/routes";
import {
  buildMessShareText,
  formatDuration,
  formatTime12,
  istDateLabel,
  MESS_DAYS,
  messDayName,
  nextMeal,
  RPCS,
  recordShare,
  todayMeals,
  useIstNow,
  useMessMenu,
  useMessShareEnabled,
  useShareFeedback,
} from "@/lib/data";
import { todayInIndia } from "@/lib/data/date-format";
import {
  type MessRatings,
  ownMealAverage,
  readMessRatings,
  setMessRating,
  writeMessRatings,
} from "@/lib/data/mess";
import { useMessFavourites } from "@/lib/store/mess-favourites";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

// Swiper day carousel: lazy chunk, loads only when the weekly
// menu is opened — Swiper never weighs down first paint.
const SwipeCarousel = dynamic(() => import("@/components/ui/swiper").then((m) => m.SwipeCarousel), {
  ssr: false,
});

/** Weekly day: heading + its four meals as a 2x2 grid (one
 * column on mobile), same cards as today's menu. No table. */
function DayCard({
  day,
  meals,
}: {
  day: string;
  meals: { name: string; shared?: string; items?: string }[];
}) {
  return (
    <section aria-label={`${day} menu`} className="flex flex-col gap-3">
      <h3 className="text-[length:var(--type-card)] font-extrabold tracking-[length:var(--tracking-tight)]">
        {day}
      </h3>
      <div className="grid w-full grid-cols-1 gap-[var(--card-gap)] min701:auto-rows-fr min701:grid-cols-2">
        {meals.map((meal) => (
          <Card key={meal.name} className="glass h-full">
            <CardContent className="flex h-full flex-col gap-[var(--space-sm)]">
              <h4 className="text-[length:var(--type-card)] font-extrabold tracking-[length:var(--tracking-tight)]">
                {meal.name}
              </h4>
              {meal.shared ? (
                <p className="text-[length:var(--type-small)] leading-[var(--leading-copy)] font-medium text-cobalt-muted">
                  {meal.shared}
                </p>
              ) : null}
              {meal.items ? (
                <p className="text-[length:var(--type-body)] leading-[var(--leading-copy)] font-medium">
                  {meal.items}
                </p>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}

export function MessPage() {
  const ist = useIstNow();
  const mess = useMessMenu();
  const shareEnabled = useMessShareEnabled();
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const [weeklyDay, setWeeklyDay] = useState<number | null>(null);
  const [ratings, setRatings] = useState<MessRatings>({});
  const [ratingNote, setRatingNote] = useState("");
  useEffect(() => {
    setRatings(readMessRatings());
  }, []);
  const favourites = useMessFavourites((state) => state.favourites);
  const toggleFavourite = useMessFavourites((state) => state.toggle);
  useEffect(() => {
    void useMessFavourites.persist.rehydrate();
  }, []);
  const menu = mess.data;

  const share = useShareFeedback({
    button: "Share today's menu",
    shared: "Shared ✓",
    copied: "Menu copied ✓",
    failed: "Could not share",
  });

  if (!menu) {
    return (
      <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
        <header>
          <h1 className="text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
            Mess <Annotate>menu</Annotate>
          </h1>
          <p className="mt-2 text-[length:var(--type-small)] text-cobalt-muted">Weekly dining menu.</p>
        </header>
        <Card className="glass">
          <CardContent className="">
            <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
              {mess.isPending ? "Loading today's menu..." : "Menu unavailable right now."}
            </p>
            <StateLine
              text={refreshStateText(false, mess.isError)}
              onRetry={mess.isError ? () => void mess.refetch() : undefined}
            />
          </CardContent>
        </Card>
      </section>
    );
  }

  const next = nextMeal(menu.timings, ist);
  const nextMenuMeal = menu.meals.find((meal) => meal.name === next.name);
  const today = todayMeals(menu, ist);
  const todayName = messDayName(todayDayIndex(ist.day));

  async function rate(meal: string, stars: number) {
    const next = setMessRating(ratings, todayInIndia(), meal, stars);
    setRatings(next);
    writeMessRatings(next);
    try {
      const supabase = await getSupabaseBrowserClient();
      const { data } = await supabase.auth.getUser();
      if (!data.user) throw new Error("signed out");
      const { error } = await supabase
        .from("mess_meal_ratings")
        .upsert(
          { user_id: data.user.id, meal_date: todayInIndia(), meal, stars },
          { onConflict: "user_id,meal_date,meal" },
        );
      if (error) throw error;
      setRatingNote("Rating saved to your account.");
    } catch {
      setRatingNote("Rating saved on this device.");
    }
  }
  function todayDayIndex(istDay: number): number {
    return (istDay + 6) % 7;
  }

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <h1 className="text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
          Mess <Annotate>menu</Annotate>
        </h1>
        <p className="mt-2 text-[length:var(--type-small)] text-cobalt-muted">Weekly dining menu.</p>
        <p className="glass mt-3 rounded-[var(--radius)] px-[var(--space-3xl)] py-[var(--space-xl)] text-[length:var(--type-small)] text-cobalt-muted">
          Items marked <strong>(L)</strong> are limited. The menu is subject to change by the mess
          administration.
        </p>
        <StateLine
          text={mess.isError ? "Showing the last saved menu; live updates could not be loaded." : null}
          onRetry={mess.isError ? () => void mess.refetch() : undefined}
        />
      </header>

      <Card className="glass" aria-live="polite">
        <CardContent className="grid gap-0 p-0 min701:grid-cols-[var(--grid-next-meal)]">
          <div className="min-w-0 p-6 max700:p-[var(--space-4xl)]">
            <p className="text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label-md)] text-cobalt-cta uppercase">
              {next.isCurrent ? "Now serving" : "Up next"}
              {favourites.includes(next.name) ? " · Favourite" : ""}
            </p>
            <h2
              suppressHydrationWarning
              className="mt-1 text-[length:var(--type-heading-sm-fluid)] leading-[var(--leading-display-sm)] font-extrabold tracking-[length:var(--tracking-tight)]"
            >
              {next.isCurrent
                ? `${next.name} is being served`
                : `${next.name} ${formatDuration(next.waitMinutes ?? 0)}`}
            </h2>
            <p
              suppressHydrationWarning
              className="mt-[var(--space-xl)] text-[length:var(--type-meta)] text-cobalt-muted"
            >
              {formatTime12(next.start)}–{formatTime12(next.end)}
              {next.dayOffset ? " tomorrow" : ""}
            </p>
          </div>
          <div className="min-w-0 border-t border-[var(--hairline)] p-6 max700:p-[var(--space-4xl)] min701:border-t-0 min701:border-l">
            <p className="text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label-md)] text-cobalt-cta uppercase">
              Menu
            </p>
            {nextMenuMeal?.shared || nextMenuMeal?.dailyItems[next.menuDay] ? (
              <div className="mt-1 grid gap-2">
                {nextMenuMeal.shared ? (
                  <p className="text-[length:var(--type-small)] leading-[var(--leading-copy)] text-cobalt-muted">
                    {nextMenuMeal.shared}
                  </p>
                ) : null}
                {nextMenuMeal.dailyItems[next.menuDay] ? (
                  <p className="text-[length:var(--type-small)] leading-[var(--leading-loose)]">
                    {nextMenuMeal.dailyItems[next.menuDay]}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="mt-1 text-[length:var(--type-small)] leading-[var(--leading-loose)]">
                Menu details are unavailable.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="todayMenuTitle" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted uppercase">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
              Today&apos;s menu
            </p>
            <h2
              id="todayMenuTitle"
              suppressHydrationWarning
              className="mt-2.5 text-[length:var(--type-meal-title)] leading-none font-extrabold tracking-[length:var(--tracking-tight)]"
            >
              {todayName}&apos;s menu
            </h2>
          </div>
          {shareEnabled.data !== false ? (
            <span className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                className="share-text-btn shadow-none hover:border-transparent hover:bg-transparent"
                onClick={() =>
                  void share.share(
                    `Mess menu — ${todayName}`,
                    buildMessShareText(
                      menu,
                      todayDayIndex(ist.day),
                      todayName,
                      istDateLabel(ist),
                      `${window.location.origin}${ROUTES.mess}`,
                    ),
                    () => recordShare(RPCS.recordMessMenuShare),
                  )
                }
              >
                {share.label}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={() =>
                  void import("@/lib/data/share-actions").then(({ shareImageAction }) =>
                    shareImageAction(
                      `${todayName}'s mess menu`,
                      istDateLabel(ist),
                      today.map((meal) => ({
                        label: `${meal.name} · ${formatTime12(meal.timing.start)}–${formatTime12(meal.timing.end)}`,
                        text: [meal.items, meal.shared].filter(Boolean).join(" · "),
                      })),
                      "mess-menu.png",
                      () => recordShare(RPCS.recordMessMenuShare),
                    ),
                  )
                }
              >
                Share image
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={() =>
                  void import("@/lib/data/share-actions").then(({ downloadPdfAction }) =>
                    downloadPdfAction(
                      `${todayName}'s mess menu`,
                      istDateLabel(ist),
                      today.map((meal) => ({
                        label: `${meal.name} · ${formatTime12(meal.timing.start)}–${formatTime12(meal.timing.end)}`,
                        text: [meal.items, meal.shared].filter(Boolean).join(" · "),
                      })),
                      "mess-menu.pdf",
                    ),
                  )
                }
              >
                Download PDF
              </Button>
            </span>
          ) : null}
        </div>

        {/* Preview 2x2 grid (Utkarsh's preference): equal cards,
            one column on mobile. */}
        <div className="grid w-full grid-cols-1 gap-[var(--card-gap)] min701:auto-rows-fr min701:grid-cols-2">
          {today.map((meal) => (
            <Card
              key={meal.name}
              className={cn(
                "glass h-full",
                (meal.state === "current" || meal.state === "next") && "border-cobalt-cta/60",
                meal.state === "done" && "opacity-70",
              )}
            >
              <CardContent className="flex h-full flex-col gap-[var(--space-sm)]">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[length:var(--type-card)] font-extrabold tracking-[length:var(--tracking-tight)]">
                    {meal.name}
                  </h3>
                  {meal.state === "current" ? <Badge>Now serving</Badge> : null}
                  {meal.state === "next" ? <Badge variant="secondary">Up next</Badge> : null}
                  <button
                    type="button"
                    aria-pressed={favourites.includes(meal.name)}
                    aria-label={`${favourites.includes(meal.name) ? "Remove" : "Mark"} ${meal.name} as favourite`}
                    title="Favourite meal"
                    className="ml-auto grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-cobalt-muted outline-none hover:bg-cobalt-inner-hover hover:text-cobalt-text focus-visible:outline-2 focus-visible:outline-cobalt-cta"
                    onClick={() => toggleFavourite(meal.name)}
                  >
                    <Star
                      aria-hidden
                      className={cn(
                        "size-5",
                        favourites.includes(meal.name) && "fill-cobalt-cta text-cobalt-cta",
                      )}
                    />
                  </button>
                  <span className="text-[length:var(--type-small)] font-bold text-cobalt-muted tabular-nums">
                    {formatTime12(meal.timing.start)}–{formatTime12(meal.timing.end)}
                  </span>
                </div>
                {meal.shared ? (
                  <p className="text-[length:var(--type-small)] leading-[var(--leading-copy)] font-medium text-cobalt-muted">
                    {meal.shared}
                  </p>
                ) : null}
                {meal.items ? (
                  <p className="text-[length:var(--type-body)] leading-[var(--leading-copy)] font-medium">
                    {meal.items}
                  </p>
                ) : null}
                <fieldset
                  className="mt-auto flex flex-wrap items-center gap-1 border-0 p-0"
                  aria-label={`Rate ${meal.name}`}
                >
                  {[1, 2, 3, 4, 5].map((stars) => {
                    const mine = ratings[`${todayInIndia()}|${meal.name}`] ?? 0;
                    return (
                      <button
                        key={stars}
                        type="button"
                        aria-pressed={mine === stars}
                        aria-label={`Rate ${meal.name} ${stars} star${stars === 1 ? "" : "s"}`}
                        className="grid size-11 cursor-pointer place-items-center rounded-full text-cobalt-muted outline-none hover:bg-cobalt-inner-hover focus-visible:outline-2 focus-visible:outline-cobalt-cta"
                        onClick={() => void rate(meal.name, mine === stars ? 0 : stars)}
                      >
                        <Star
                          aria-hidden
                          className={cn("size-5", stars <= mine && "fill-cobalt-cta text-cobalt-cta")}
                        />
                      </button>
                    );
                  })}
                  {ownMealAverage(ratings, meal.name) ? (
                    <span className="text-[length:var(--type-small)] font-bold text-cobalt-muted">
                      Your average {ownMealAverage(ratings, meal.name)?.average.toFixed(1)}
                    </span>
                  ) : null}
                </fieldset>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {ratingNote ? (
        <p aria-live="polite" className="text-[length:var(--type-small)] text-cobalt-muted">
          {ratingNote}
        </p>
      ) : null}

      <AlertsPanel kind="mess" />

      <div>
        <Button
          type="button"
          className="menu-toggle max700:justify-between"
          aria-expanded={weeklyOpen}
          aria-controls="weeklyMenu"
          onClick={() => setWeeklyOpen((open) => !open)}
        >
          {weeklyOpen ? "Hide full weekly menu" : "See full weekly menu"}
          <ChevronDown
            aria-hidden
            className={cn("transition-transform duration-[var(--motion-fast)]", weeklyOpen && "rotate-180")}
          />
        </Button>
      </div>

      {weeklyOpen ? (
        <section id="weeklyMenu" aria-label="Full weekly menu" className="flex flex-col gap-4">
          {/* Day selector: all seven days visible, no scroll. */}
          <fieldset className="m-0 grid min-w-0 grid-cols-7 gap-1.5 border-0 p-0">
            <legend className="sr-only">Week day</legend>
            {MESS_DAYS.map((day, dayIndex) => {
              const selected = (weeklyDay ?? todayDayIndex(ist.day)) === dayIndex;
              return (
                <Button
                  key={day}
                  type="button"
                  variant={selected ? "primary" : "secondary"}
                  size="compact"
                  aria-pressed={selected}
                  aria-label={day}
                  className={selected ? "pill-active w-full px-1 text-xs" : "w-full px-1 text-xs"}
                  onClick={() => setWeeklyDay(dayIndex)}
                >
                  {day.slice(0, 3)}
                </Button>
              );
            })}
          </fieldset>
          {/* Swipe between days (Swiper), selector above stays in sync. */}
          <SwipeCarousel
            ariaLabel="Weekly menu days"
            index={weeklyDay ?? todayDayIndex(ist.day)}
            onIndexChange={setWeeklyDay}
          >
            {MESS_DAYS.map((day, dayIndex) => (
              <DayCard
                key={day}
                day={day}
                meals={menu.meals.map((meal) => ({
                  name: meal.name,
                  shared: meal.shared,
                  items: meal.dailyItems[dayIndex],
                }))}
              />
            ))}
          </SwipeCarousel>
        </section>
      ) : null}
    </section>
  );
}
