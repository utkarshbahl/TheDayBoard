"use client";

// Campus weather bubble (legacy home weather): Open-Meteo, keyless.
// Nothing renders until the first result — no skeleton, no invented
// temperature. A failed refresh keeps the last reading + Retry.
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  type LucideIcon,
  Sun,
} from "lucide-react";
import { useWeather } from "@/lib/data";
import { refreshStateText, StateLine } from "./state-line";

function iconFor(code: number): LucideIcon {
  if (code === 0) return Sun;
  if (code === 1 || code === 2) return CloudSun;
  if (code === 45 || code === 48) return CloudFog;
  if (code >= 51 && code <= 57) return CloudDrizzle;
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return CloudRain;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return CloudSnow;
  if (code >= 95) return CloudLightning;
  return Cloud;
}

export function WeatherBubble() {
  const weather = useWeather();
  const data = weather.data;

  if (!data && !weather.isError) return null;

  if (!data) {
    return (
      <div className="glass flex items-center gap-3 px-4 py-2.5" role="status">
        <Cloud className="size-5 shrink-0 text-cobalt-muted" aria-hidden />
        <span className="text-sm font-bold">Unavailable</span>
        <StateLine text={null} onRetry={() => void weather.refetch()} />
      </div>
    );
  }

  const Icon = iconFor(data.code);
  return (
    <div
      className="glass flex items-center gap-3 px-4 py-2.5"
      role="status"
      aria-live="polite"
      aria-label="Weather on campus, Jamdoli Jaipur"
    >
      <Icon className="size-5 shrink-0 text-cobalt-cta" aria-hidden />
      <span className="flex flex-wrap items-baseline gap-x-2">
        <strong className="text-base font-extrabold">{Math.round(data.temp)}°C</strong>
        <small className="text-xs font-semibold text-cobalt-muted">
          {data.label} · feels {Math.round(data.feels)}° · {Math.round(data.humidity)}% ·{" "}
          {Math.round(data.wind)} km/h
        </small>
      </span>
      <StateLine
        text={refreshStateText(true, weather.isError)}
        onRetry={weather.isError ? () => void weather.refetch() : undefined}
      />
    </div>
  );
}
