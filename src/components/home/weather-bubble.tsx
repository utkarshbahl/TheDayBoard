"use client";

// Campus weather (legacy home-dashboard.js): a plain centred line,
// no glass/padding — glyph icon, temperature, muted detail.
// Open-Meteo, keyless. Nothing renders until the first result — no
// skeleton, no invented temperature. A failed refresh keeps the
// last reading + Retry.
import { useWeather, WEATHER, weatherGlyph } from "@/lib/data";
import { refreshStateText, StateLine } from "./state-line";

export function WeatherBubble() {
  const weather = useWeather();
  const data = weather.data;

  if (!data && !weather.isError) return null;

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
