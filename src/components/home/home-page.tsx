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
    <section className="wrap pt-[calc(38px*var(--spacing-scale,1))] pb-[calc(84px*var(--spacing-scale,1))] max-[700px]:pt-[calc(24px*var(--spacing-scale,1))] max-[700px]:pb-[calc(60px*var(--spacing-scale,1))]">
      <header className="mb-8 flex flex-col items-center gap-4 pt-8 text-center max-[700px]:mb-6 max-[700px]:gap-3 max-[700px]:pt-5">
        <p className="mb-[calc(17px*var(--spacing-scale,1))] flex items-center justify-center gap-2 text-[0.70625rem] font-extrabold tracking-[1.6px] text-cobalt-muted uppercase">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
          Campus dayboard
        </p>
        <h1 className="text-[clamp(28.2px,4.7vw,41.4px)] max-[700px]:text-[clamp(26.32px,8.272vw,33.84px)] leading-[1.03] font-extrabold tracking-[-0.045em]">
          Hi, {identity?.firstName || "there"}.
        </h1>
        <p className="mt-3 text-[0.88125rem] leading-[1.55] max-[700px]:text-[0.76375rem] text-cobalt-muted">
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
