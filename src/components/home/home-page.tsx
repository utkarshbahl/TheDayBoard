"use client";

// Home (legacy index.html): centred greeting hero, weather + alerts
// meta line, answer-biggest dashboard, shortcuts, service grid.
import dynamic from "next/dynamic";
import { Reveal } from "@/components/ui/motion";

// Three.js hero backdrop: lazy chunk, Three idle-imported inside.
const ThreeHero = dynamic(() => import("@/components/ui/three-hero").then((m) => m.ThreeHero), {
  ssr: false,
});

import { Annotate } from "@/components/ui/annotate";
import { useProfileIdentity } from "@/lib/data/profile-identity";
import { AlertsButton } from "./alerts-button";
import { DashboardCards, DashboardStatus } from "./dashboard-cards";
import { NextUpCard } from "./next-up";
import { ServiceGrid } from "./service-grid";
import { WeatherBubble, WeatherGreeting } from "./weather-bubble";

export function HomePage() {
  const identity = useProfileIdentity();
  return (
    <section className="wrap pt-[var(--space-home-top)] pb-[var(--space-page-bottom-xl)] max700:pt-[var(--space-home-top-mobile)] max700:pb-[var(--space-home-bottom-mobile)]">
      <header className="relative isolate mb-6 flex flex-col items-center gap-[var(--space-md)] py-[var(--space-6xl)] text-center max700:mb-5 max700:py-[var(--space-5xl)]">
        <ThreeHero />
        <p className="glass-frost flex items-center justify-center gap-2 rounded-full border border-border px-[var(--space-4xl)] py-[var(--space-sm)] text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted uppercase shadow-depth-control">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
          Campus dayboard
        </p>
        <h1 className="text-[length:var(--type-hero)] max700:text-[length:var(--type-hero-mobile)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Hi,{" "}
          <Annotate>
            <span className="text-cobalt-cta">{identity?.firstName || "there"}</span>
          </Annotate>
          .
        </h1>
        <WeatherGreeting />
        <div className="flex flex-col items-center justify-center gap-[var(--space-md)]">
          <WeatherBubble />
          <AlertsButton />
          <DashboardStatus />
        </div>
      </header>
      <Reveal>
        <NextUpCard />
      </Reveal>
      <Reveal delay={0.05}>
        <DashboardCards />
      </Reveal>
      <Reveal delay={0.1}>
        <ServiceGrid />
      </Reveal>
    </section>
  );
}
