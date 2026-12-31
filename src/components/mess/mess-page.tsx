"use client";

// Mess menu (legacy mess-menu.html + mess-menu-runtime.js +
// service-tables.js): next-meal card, today's menu by meal with
// timings and current/next highlight, share today's menu excluding
// staples, full weekly menu behind a toggle.
import { ChevronDown, Share2 } from "lucide-react";
import { useState } from "react";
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
      <section className="wrap flex w-full flex-col gap-5 py-6 sm:py-8">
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
    <section className="wrap flex w-full flex-col gap-5 py-6 sm:py-8">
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

        <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
          {today.map((meal) => (
            <Card
              key={meal.name}
              className={cn(
                "glass",
                (meal.state === "current" || meal.state === "next") && "border-cobalt-cta/60",
                meal.state === "done" && "opacity-70",
              )}
            >
              <CardContent className="flex flex-col gap-1.5 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold tracking-tight">{meal.name}</h3>
                  {meal.state === "current" ? <Badge>Now serving</Badge> : null}
                  {meal.state === "next" ? <Badge variant="secondary">Up next</Badge> : null}
                  <span className="ml-auto text-[13px] font-bold text-cobalt-muted tabular-nums">
                    {formatTime12(meal.timing.start)}–{formatTime12(meal.timing.end)}
                  </span>
                </div>
                {meal.shared ? (
                  <p className="text-sm leading-relaxed font-medium text-cobalt-muted">{meal.shared}</p>
                ) : null}
                {meal.items ? <p className="text-[15px] leading-relaxed font-medium">{meal.items}</p> : null}
              </CardContent>
            </Card>
          ))}
        </div>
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
        <section id="weeklyMenu" aria-label="Full weekly menu" className="flex flex-col gap-3">
          {MESS_DAYS.map((day, dayIndex) => (
            <Card key={day} className="glass">
              <CardContent className="flex flex-col gap-3 p-5">
                <h3 className="text-base font-extrabold tracking-tight">{day}</h3>
                {menu.meals.map((meal) => (
                  <div key={meal.name} className="min-w-0">
                    <p className="text-sm font-extrabold">{meal.name}</p>
                    {meal.shared ? (
                      <p className="text-sm leading-relaxed font-medium text-cobalt-muted">{meal.shared}</p>
                    ) : null}
                    <p className="text-sm leading-relaxed font-medium">{meal.dailyItems[dayIndex]}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </section>
      ) : null}
    </section>
  );
}
