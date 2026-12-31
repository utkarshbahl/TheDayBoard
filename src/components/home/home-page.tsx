"use client";

// Home (legacy index.html): centred greeting hero, weather + alerts
// meta line, answer-biggest dashboard, shortcuts, service grid.
import { useProfileIdentity } from "@/lib/data/profile-identity";
import { AlertsButton } from "./alerts-button";
import { DashboardCards, DashboardStatus } from "./dashboard-cards";
import { ServiceGrid } from "./service-grid";
import { WeatherBubble } from "./weather-bubble";

export function HomePage() {
  const identity = useProfileIdentity();
  return (
    <section className="wrap pt-[var(--space-page-top)] pb-[var(--space-page-bottom-xl)] max700:pt-[var(--space-5xl)] max700:pb-[var(--space-home-bottom-mobile)]">
      <header className="mb-8 flex flex-col items-center gap-4 pt-8 text-center max700:mb-6 max700:gap-3 max700:pt-5">
        <p className="mb-[var(--space-3xl)] flex items-center justify-center gap-2 text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted uppercase">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
          Campus dayboard
        </p>
        <h1 className="text-[length:var(--type-hero)] max700:text-[length:var(--type-hero-mobile)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Hi, {identity?.firstName || "there"}.
        </h1>
        <p className="mt-3 text-[length:var(--type-body-sm)] leading-[var(--leading-copy)] max700:text-[length:var(--type-small)] text-cobalt-muted">
          Everything on campus, right now.
        </p>
        <div className="mt-5 flex flex-col items-center justify-center gap-3">
          <WeatherBubble />
          <AlertsButton />
          <DashboardStatus />
        </div>
      </header>
      <DashboardCards />
      <ServiceGrid />
    </section>
  );
}
