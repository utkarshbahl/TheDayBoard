"use client";

import { Skeleton } from "@/components/ui/skeleton";
// Campus weather (legacy home-dashboard.js): a plain centred line,
// no glass/padding — glyph icon, temperature, muted detail.
// Open-Meteo, keyless. A subtle skeleton holds the line until
// the first result — no invented temperature. A failed refresh keeps the
// last reading + Retry.
import { useIstNow, useWeather, WEATHER, weatherGlyph } from "@/lib/data";
import type { WeatherNow } from "@/lib/data/schemas";
import { refreshStateText, StateLine } from "./state-line";

/**
 * Weather-based greeting line under "Hi, name.": time-of-day (IST)
 * plus the live condition when weather has landed; the plain legacy
 * line until then, never an invented temperature.
 */
export function weatherGreeting(hour: number, weather: WeatherNow | null): string {
  const daypart =
    hour < 5
      ? "Up late"
      : hour < 12
        ? "Good morning"
        : hour < 17
          ? "Good afternoon"
          : hour < 22
            ? "Good evening"
            : "Good night";
  if (!weather) return "Everything on campus, right now.";
  const condition = weather.label.toLowerCase();
  const temp = `${Math.round(weather.temp)}°C`;
  if (weather.code >= 51 && weather.code <= 67)
    return `${daypart} — ${condition} on campus, ${temp}. Carry an umbrella.`;
  if (weather.code >= 95) return `${daypart} — thunderstorm on campus, ${temp}. Stay indoors if you can.`;
  if (weather.temp >= 38) return `${daypart} — ${condition} and ${temp} on campus. Stay hydrated.`;
  if (weather.temp <= 10) return `${daypart} — ${condition} and ${temp} on campus. Layer up.`;
  return `${daypart} — ${condition} and ${temp} on campus.`;
}

export function WeatherGreeting() {
  const ist = useIstNow();
  const weather = useWeather();
  return (
    <p className="text-[length:var(--type-body-sm)] leading-[var(--leading-copy)] max700:text-[length:var(--type-small)] text-cobalt-muted">
      {weatherGreeting(Math.floor(ist.minuteOfDay / 60), weather.data ?? null)}
    </p>
  );
}

export function WeatherBubble() {
  const weather = useWeather();
  const data = weather.data;

  if (!data && !weather.isError) {
    return (
      <span role="status" aria-label="Loading campus weather" className="inline-flex items-center">
        <Skeleton className="h-[var(--space-2xl)] w-44 rounded-full" />
      </span>
    );
  }

  if (!data) {
    return (
      <div className="inline-flex max-w-full items-center justify-center gap-2 text-center" role="status">
        <span aria-hidden className="text-[length:var(--type-body-lg)] leading-none text-cobalt-cta">
          {"\u25cc"}
        </span>
        <strong className="text-[length:var(--type-body-sm)] font-bold tracking-[length:var(--tracking-tight)] text-cobalt-cta">
          Unavailable
        </strong>
        <StateLine text={null} onRetry={() => void weather.refetch()} className="mt-0" />
      </div>
    );
  }

  return (
    <div
      className="inline-flex max-w-full items-center justify-center gap-2 text-center"
      role="status"
      aria-live="polite"
      aria-label={`Weather on campus, ${WEATHER.locationLabel}`}
    >
      <span aria-hidden className="text-[length:var(--type-body-lg)] leading-none text-cobalt-cta">
        {weatherGlyph(data.code)}
      </span>
      <span className="inline-flex min-w-0 flex-wrap items-baseline justify-center gap-x-2">
        <strong className="text-[length:var(--type-body-sm)] font-bold tracking-[length:var(--tracking-tight)] text-cobalt-cta">
          {Math.round(data.temp)}°C
        </strong>
        <small className="text-[length:var(--type-meta)] whitespace-nowrap text-cobalt-muted max640:whitespace-normal">
          {data.label} · feels {Math.round(data.feels)}° · {Math.round(data.humidity)}% ·{" "}
          {Math.round(data.wind)} km/h
        </small>
      </span>
      <StateLine
        className="mt-0"
        text={refreshStateText(true, weather.isError)}
        onRetry={weather.isError ? () => void weather.refetch() : undefined}
      />
    </div>
  );
}
