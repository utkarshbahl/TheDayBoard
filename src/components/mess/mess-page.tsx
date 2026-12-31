"use client";

// Mess menu (legacy mess-menu.html + mess-menu-runtime.js +
// service-tables.js): next-meal card, today as one day card with
// meals stacked (no badges/timings), share today's menu excluding
// staples, full weekly menu behind a toggle — desktop table,
// mobile day cards, exactly like legacy.
import { ChevronDown, Share2 } from "lucide-react";
import { Fragment, useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { cn } from "@/lib/utils";

/** Legacy menu-day-card: one card, day header, meals stacked. */
function DayCard({
  day,
  meals,
}: {
  day: string;
  meals: { name: string; shared?: string; items?: string }[];
}) {
  return (
    <Card className="glass overflow-hidden">
      <h3 className="bg-cobalt-badge px-5 py-3 text-base font-extrabold tracking-tight text-cobalt-badge-ink">
        {day}
      </h3>
      <div className="divide-y divide-border">
        {meals.map((meal) => (
          <section key={meal.name} className="px-5 py-3.5">
            <h4 className="text-[11px] font-extrabold tracking-widest text-cobalt-muted uppercase">
              {meal.name}
            </h4>
            {meal.shared ? (
              <p className="mt-1.5 text-sm leading-relaxed font-medium text-cobalt-muted">{meal.shared}</p>
            ) : null}
            {meal.items ? <p className="mt-1 text-[15px] leading-relaxed font-medium">{meal.items}</p> : null}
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
  const menu = mess.data;

  const share = useShareFeedback({
    button: "Share today's menu",
    shared: "Shared ✓",
    copied: "Menu copied ✓",
    failed: "Could not share",
  });

  if (!menu) {
    return (
      <section className="wrap flex flex-col gap-5 py-6 sm:py-8">
        <header>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Mess menu</h1>
          <p className="mt-1 text-[15px] font-medium text-cobalt-muted">Weekly dining menu.</p>
        </header>
        <Card className="glass">
          <CardContent className="p-6">
            <p className="text-[15px] font-medium text-cobalt-muted">Menu unavailable right now.</p>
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
    <section className="wrap flex flex-col gap-5 py-6 sm:py-8">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Mess menu</h1>
        <p className="mt-1 text-[15px] font-medium text-cobalt-muted">Weekly dining menu.</p>
        <p className="mt-2 text-sm font-medium text-cobalt-muted">
          Items marked <strong>(L)</strong> are limited. The menu is subject to change by the mess
          administration.
        </p>
        <StateLine
          text={mess.isError ? "Showing the last saved menu; live updates could not be loaded." : null}
          onRetry={mess.isError ? () => void mess.refetch() : undefined}
        />
      </header>

      <Card className="glass" aria-live="polite">
        <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:gap-8">
          <div className="shrink-0">
            <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
              {next.isCurrent ? "Now serving" : "Up next"}
            </p>
            <h2 suppressHydrationWarning className="mt-1 text-2xl font-extrabold tracking-tight">
              {next.isCurrent
                ? `${next.name} is being served`
                : `${next.name} ${formatDuration(next.waitMinutes ?? 0)}`}
            </h2>
            <p suppressHydrationWarning className="mt-1 text-sm font-semibold text-cobalt-muted">
              {formatTime12(next.start)}–{formatTime12(next.end)}
              {next.dayOffset ? " tomorrow" : ""}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">Menu</p>
            <p className="mt-1 text-[15px] leading-relaxed font-medium">
              {[nextMenuMeal?.shared, nextMenuMeal?.dailyItems[next.menuDay]].filter(Boolean).join(" · ") ||
                "Menu details are unavailable."}
            </p>
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="todayMenuTitle" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
              Today&apos;s menu
            </p>
            <h2
              id="todayMenuTitle"
              suppressHydrationWarning
              className="text-xl font-extrabold tracking-tight"
            >
              {todayName}&apos;s menu
            </h2>
          </div>
          {shareEnabled.data !== false ? (
            <Button
              type="button"
              onClick={() =>
                void share.share(
                  `Mess menu — ${todayName}`,
                  buildMessShareText(
                    menu,
                    todayDayIndex(ist.day),
                    todayName,
                    istDateLabel(ist),
                    `${window.location.origin}/mess-menu`,
                  ),
                  () => recordShare(RPCS.recordMessMenuShare),
                )
              }
            >
              <Share2 aria-hidden />
              {share.label}
            </Button>
          ) : null}
        </div>

        <DayCard day={todayName} meals={today} />
      </section>

      <div>
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          aria-expanded={weeklyOpen}
          aria-controls="weeklyMenu"
          onClick={() => setWeeklyOpen((open) => !open)}
        >
          {weeklyOpen ? "Hide full weekly menu" : "See full weekly menu"}
          <ChevronDown
            aria-hidden
            className={cn("transition-transform duration-150", weeklyOpen && "rotate-180")}
          />
        </Button>
      </div>

      {weeklyOpen ? (
        <section id="weeklyMenu" aria-label="Full weekly menu">
          {/* Legacy: desktop table, mobile day cards. */}
          <Card className="glass hidden overflow-hidden min-[701px]:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border text-left">
                    <th scope="col" className="px-4 py-3 font-extrabold">
                      Meal
                    </th>
                    {MESS_DAYS.map((day) => (
                      <th key={day} scope="col" className="px-4 py-3 font-extrabold">
                        {day}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {menu.meals.map((meal) => (
                    <Fragment key={meal.name}>
                      <tr className="border-b border-border/60">
                        <th scope="row" rowSpan={2} className="px-4 py-3 text-left align-top font-extrabold">
                          {meal.name}
                        </th>
                        <td colSpan={7} className="px-4 py-3 font-medium text-cobalt-muted">
                          {meal.shared}
                        </td>
                      </tr>
                      <tr className="border-b border-border last:border-0">
                        {meal.dailyItems.map((items, dayIndex) => (
                          <td key={MESS_DAYS[dayIndex]} className="min-w-36 px-4 py-3 align-top font-medium">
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
          <div className="flex flex-col gap-3 min-[701px]:hidden">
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
