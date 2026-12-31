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
    <section className="wrap pt-[calc(38px*var(--spacing-scale,1))] pb-[calc(84px*var(--spacing-scale,1))] max-[700px]:pt-[calc(26px*var(--spacing-scale,1))] max-[700px]:pb-[calc(64px*var(--spacing-scale,1))]">
      <header className="mb-8 flex flex-col items-center text-center max-[700px]:mb-6">
        <p className="mb-[calc(17px*var(--spacing-scale,1))] flex items-center justify-center gap-2 text-[0.70625rem] font-extrabold tracking-[1.6px] text-cobalt-muted uppercase">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
          Campus dayboard
        </p>
        <h1 className="text-[clamp(28.2px,4.7vw,41.4px)] leading-[1.03] font-extrabold tracking-[-0.045em]">
          Hi, {identity?.firstName || "there"}.
        </h1>
        <p className="mt-3 text-[0.88125rem] leading-[1.55] font-medium text-cobalt-muted">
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
