"use client";

// Mess menu (legacy mess-menu.html + mess-menu-runtime.js +
// service-tables.js): next-meal card, today's meals as a 2x2 grid
// on desktop / one column on mobile (Utkarsh's preview preference,
// overriding legacy stacked), with timings and Now/Up-next badges,
// share today's menu excluding staples, full weekly menu behind a
// toggle — desktop table, mobile day cards, exactly like legacy.
import { ChevronDown } from "lucide-react";
import { Fragment, useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Badge } from "@/components/ui/badge";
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
      <h3 className="bg-[var(--glass-fill)] glass-blur px-[var(--corner-clearance)] py-2 text-[0.94rem] font-extrabold tracking-[-0.4px]">
        {day}
      </h3>
      <div className="divide-y divide-border">
        {meals.map((meal) => (
          <section key={meal.name} className="px-5 py-3.5">
            <h4 className="text-[0.5875rem] font-extrabold tracking-[1px] text-cobalt-muted uppercase">
              {meal.name}
            </h4>
            {meal.shared ? (
              <p className="mt-1.5 text-[0.76375rem] leading-[1.55] text-cobalt-muted">{meal.shared}</p>
            ) : null}
            {meal.items ? <p className="mt-1 text-[0.76375rem] leading-[1.55]">{meal.items}</p> : null}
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
      <section className="wrap flex flex-col gap-5 page-shell">
        <header>
          <h1 className="text-[clamp(25.4px,3.95vw,39.5px)] leading-[1.03] font-extrabold tracking-[-0.045em] max-[700px]:text-[clamp(22.6px,7.14vw,30.1px)]">Mess menu</h1>
          <p className="mt-2 text-[0.8225rem] text-cobalt-muted">Weekly dining menu.</p>
        </header>
        <Card className="glass">
          <CardContent className="p-6">
            <p className="text-[0.9375rem] font-medium text-cobalt-muted">Menu unavailable right now.</p>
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
        <h1 className="text-[clamp(25.4px,3.95vw,39.5px)] leading-[1.03] font-extrabold tracking-[-0.045em] max-[700px]:text-[clamp(22.6px,7.14vw,30.1px)]">Mess menu</h1>
        <p className="mt-2 text-[0.8225rem] text-cobalt-muted">Weekly dining menu.</p>
        <p className="glass mt-3 rounded-[var(--radius)] px-[calc(17px*var(--spacing-scale,1))] py-[calc(14px*var(--spacing-scale,1))] text-[0.76375rem] text-cobalt-muted">
          Items marked <strong>(L)</strong> are limited. The menu is subject to change by the mess
          administration.
        </p>
        <StateLine
          text={mess.isError ? "Showing the last saved menu; live updates could not be loaded." : null}
          onRetry={mess.isError ? () => void mess.refetch() : undefined}
        />
      </header>

      <Card className="glass" aria-live="polite">
        <CardContent className="flex flex-col gap-4 p-6 min-[701px]:flex-row min-[701px]:gap-8 max-[700px]:p-[calc(19px*var(--spacing-scale,1))]">
          <div className="shrink-0">
            <p className="text-[0.5875rem] font-extrabold tracking-[1.3px] text-cobalt-cta uppercase">
              {next.isCurrent ? "Now serving" : "Up next"}
            </p>
            <h2 suppressHydrationWarning className="mt-1 text-[clamp(18.2px,2.48vw,25.7px)] leading-[1.05] font-extrabold tracking-[-1.4px]">
              {next.isCurrent
                ? `${next.name} is being served`
                : `${next.name} ${formatDuration(next.waitMinutes ?? 0)}`}
            </h2>
            <p suppressHydrationWarning className="mt-[13px] text-[0.705rem] text-cobalt-muted">
              {formatTime12(next.start)}–{formatTime12(next.end)}
              {next.dayOffset ? " tomorrow" : ""}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[0.5875rem] font-extrabold tracking-[1.3px] text-cobalt-cta uppercase">Menu</p>
            <p className="mt-1 text-[0.76375rem] leading-[1.65]">
              {[nextMenuMeal?.shared, nextMenuMeal?.dailyItems[next.menuDay]].filter(Boolean).join(" · ") ||
                "Menu details are unavailable."}
            </p>
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="todayMenuTitle" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-[0.705rem] font-extrabold tracking-[1.6px] text-cobalt-muted uppercase"><span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
              Today&apos;s menu
            </p>
            <h2
              id="todayMenuTitle"
              suppressHydrationWarning
              className="mt-2.5 text-[clamp(21.5px,2.5vw,29.7px)] leading-none font-extrabold tracking-[-1.5px]"
            >
              {todayName}&apos;s menu
            </h2>
          </div>
          {shareEnabled.data !== false ? (
            <Button
              type="button"
              variant="ghost"
              className="h-auto min-h-11 px-0 py-2 share-text-btn shadow-none hover:bg-transparent"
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
              {share.label}
            </Button>
          ) : null}
        </div>

        {/* Preview 2x2 grid (Utkarsh's preference): equal cards,
            one column on mobile. */}
        <div className="grid w-full grid-cols-1 gap-3 sm:auto-rows-fr sm:grid-cols-2">
          {today.map((meal) => (
            <Card
              key={meal.name}
              className={cn(
                "glass h-full",
                (meal.state === "current" || meal.state === "next") && "border-cobalt-cta/60",
                meal.state === "done" && "opacity-70",
              )}
            >
              <CardContent className="flex h-full flex-col gap-1.5 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold tracking-tight">{meal.name}</h3>
                  {meal.state === "current" ? <Badge>Now serving</Badge> : null}
                  {meal.state === "next" ? <Badge variant="secondary">Up next</Badge> : null}
                  <span className="ml-auto text-[0.8125rem] font-bold text-cobalt-muted tabular-nums">
                    {formatTime12(meal.timing.start)}–{formatTime12(meal.timing.end)}
                  </span>
                </div>
                {meal.shared ? (
                  <p className="text-sm leading-relaxed font-medium text-cobalt-muted">{meal.shared}</p>
                ) : null}
                {meal.items ? <p className="text-[0.9375rem] leading-relaxed font-medium">{meal.items}</p> : null}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <div>
        <Button
          type="button"
          variant="secondary"
          className="menu-toggle"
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
