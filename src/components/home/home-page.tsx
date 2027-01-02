"use client";

// Home (legacy index.html): centred greeting hero, weather + alerts
// meta line, answer-biggest dashboard, shortcuts, service grid.
import dynamic from "next/dynamic";
import { Reveal } from "@/components/ui/motion";

// Three.js hero backdrop: lazy chunk, Three idle-imported inside.
const ThreeHero = dynamic(() => import("@/components/ui/three-hero").then((m) => m.ThreeHero), {
  ssr: false,
});
// tsParticles hero layer: idle-lazy chunk, pauses off-screen/hidden.
const HeroParticles = dynamic(() => import("@/components/ui/hero-particles").then((m) => m.HeroParticles), {
  ssr: false,
});
// Alerts button is hidden until push state resolves, so its chunk
// loads after first paint with no visual change.
const AlertsButton = dynamic(() => import("./alerts-button").then((m) => m.AlertsButton), {
  ssr: false,
});
// Service grid sits below the dashboard: chunk loads after first paint.
const ServiceGrid = dynamic(() => import("./service-grid").then((m) => m.ServiceGrid), {
  ssr: false,
});

import { Annotate } from "@/components/ui/annotate";
import { useProfileIdentity } from "@/lib/data/profile-identity";
import { DashboardCards, DashboardStatus } from "./dashboard-cards";
import { NextUpCard } from "./next-up";
import { WeatherBubble, WeatherGreeting } from "./weather-bubble";

export function HomePage() {
  const identity = useProfileIdentity();
  return (
    <section className="wrap pt-[var(--space-home-top)] pb-[var(--space-page-bottom-xl)] max700:pt-[var(--space-home-top-mobile)] max700:pb-[var(--space-home-bottom-mobile)]">
      <header className="relative isolate mb-6 flex flex-col items-center gap-[var(--space-md)] py-[var(--space-6xl)] text-center max700:mb-5 max700:py-[var(--space-5xl)]">
        <ThreeHero />
        <HeroParticles />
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
        <div data-tour="next-up">
          <NextUpCard />
        </div>
      </Reveal>
      <Reveal delay={0.05}>
        <div data-tour="dashboard">
          <DashboardCards />
        </div>
      </Reveal>
      <Reveal delay={0.1}>
        <div data-tour="services">
          <ServiceGrid />
        </div>
      </Reveal>
    </section>
  );
}
