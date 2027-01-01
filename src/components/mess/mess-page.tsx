"use client";

import { ChevronDown, Star } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
// Mess menu (legacy mess-menu.html + mess-menu-runtime.js +
// service-tables.js): next-meal card, today's meals as a 2x2 grid
// on desktop / one column on mobile (Utkarsh's preview preference,
// overriding legacy stacked), with timings and Now/Up-next badges,
// share today's menu excluding staples, full weekly menu behind a
// toggle — desktop table, mobile day cards, exactly like legacy.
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
import { useMessFavourites } from "@/lib/store/mess-favourites";
import { cn } from "@/lib/utils";

/** Legacy menu-day-card (weekly mobile): one card, day header, meals stacked. */
function DayCard({
  day,
  meals,
}: {
  day: string;
  meals: { name: string; shared?: string; items?: string }[];
}) {
  return (
    <Card className="glass overflow-hidden">
      <h3 className="bg-[var(--glass-fill)] px-[var(--corner-clearance)] py-2 text-[length:var(--type-body)] font-extrabold tracking-[length:var(--tracking-tight)]">
        {day}
      </h3>
      <div className="divide-y divide-border">
        {meals.map((meal) => (
          <section
            key={meal.name}
            className="px-[max(var(--corner-clearance),var(--space-4xl))] py-[var(--space-xl)]"
          >
            <h4 className="text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
              {meal.name}
            </h4>
            {meal.shared ? (
              <p className="mt-1.5 text-[length:var(--type-small)] leading-[var(--leading-copy)] text-cobalt-muted">
                {meal.shared}
              </p>
            ) : null}
            {meal.items ? (
              <p className="mt-1 text-[length:var(--type-small)] leading-[var(--leading-copy)]">
                {meal.items}
              </p>
            ) : null}
          </section>
        ))}
      </div>
    </Card>
  );
}

export function MessPage() {
  const ist = useIstNow();
  const mess = useMessMenu();
  const shareEnabled = useMessShareEnabled();
  const [weeklyOpen, setWeeklyOpen] = useState(false);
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
      <section className="wrap flex flex-col gap-5 page-shell">
        <header>
          <h1 className="text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
            Mess menu
          </h1>
          <p className="mt-2 text-[length:var(--type-small)] text-cobalt-muted">Weekly dining menu.</p>
        </header>
        <Card className="glass">
          <CardContent className="p-6">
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

  function todayDayIndex(istDay: number): number {
    return (istDay + 6) % 7;
  }

  return (
    <section className="wrap flex flex-col gap-5 page-shell">
      <header>
        <h1 className="text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
          Mess menu
        </h1>
        <p className="mt-2 text-[length:var(--type-small)] text-cobalt-muted">Weekly dining menu.</p>
        <p className="glass backdrop-filter-[var(--glass-blur)] mt-3 rounded-[var(--radius)] px-[var(--space-3xl)] py-[var(--space-xl)] text-[length:var(--type-small)] text-cobalt-muted">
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
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <div>
        <Button
          type="button"
          variant="secondary"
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
        <section id="weeklyMenu" aria-label="Full weekly menu">
          {/* Legacy: desktop table, mobile day cards. */}
          <Card className="glass hidden overflow-hidden min701:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[length:var(--type-small)]">
                <thead>
                  <tr className="border-b border-border text-left">
                    <th scope="col" className="font-extrabold">
                      Meal
                    </th>
                    {MESS_DAYS.map((day) => (
                      <th key={day} scope="col" className="font-extrabold">
                        {day}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {menu.meals.map((meal) => (
                    <Fragment key={meal.name}>
                      <tr className="border-b border-border/60">
                        <th scope="row" rowSpan={2} className="text-left align-top font-extrabold">
                          {meal.name}
                        </th>
                        <td colSpan={7} className="font-medium text-cobalt-muted">
                          {meal.shared}
                        </td>
                      </tr>
                      <tr className="border-b border-border last:border-0">
                        {meal.dailyItems.map((items, dayIndex) => (
                          <td
                            key={MESS_DAYS[dayIndex]}
                            className="min-w-[var(--dimension-card-min)] align-top font-medium"
                          >
                            {items}
                          </td>
                        ))}
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <div className="flex flex-col gap-3 min701:hidden">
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
          </div>
        </section>
      ) : null}
    </section>
  );
}
