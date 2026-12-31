"use client";

// Home (legacy index.html): greeting, weather + alerts meta line,
// answer-biggest dashboard, shortcuts, service grid. Compact, full
// width inside the shell container, light/dark via tokens.
import { useProfileIdentity } from "@/lib/data/profile-identity";
import { AlertsButton } from "./alerts-button";
import { DashboardCards } from "./dashboard-cards";
import { ServiceGrid } from "./service-grid";
import { WeatherBubble } from "./weather-bubble";

export function HomePage() {
  const identity = useProfileIdentity();
  return (
    <section className="wrap flex flex-col gap-5 py-6 sm:gap-6 sm:py-8">
      <header className="flex flex-col items-center pt-8 pb-2 text-center max-[700px]:pt-5">
        <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">Campus dayboard</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Hi, {identity?.firstName || "there"}.</h1>
        <p className="mt-3 text-lg font-medium text-cobalt-muted">Everything on campus, right now.</p>
        <div className="mt-5 flex flex-col items-center justify-center gap-3">
          <WeatherBubble />
          <AlertsButton />
        </div>
      </header>
      <DashboardCards />
      <ServiceGrid />
    </section>
  );
}
