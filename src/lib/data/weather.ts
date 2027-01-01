// Campus weather bubble. Legacy: Open-Meteo (keyless — no API key to
// gate on), always the campus coordinates from scripts/config.js
// WEATHER, never the visitor's location. 5-minute cache.
import { IST_TIME_ZONE } from "./date-format";
import { type WeatherNow, weatherResponseSchema } from "./schemas";

export const WEATHER = {
  latitude: 26.93641,
  longitude: 75.92381,
  timezone: IST_TIME_ZONE,
  locationLabel: "Jamdoli Jaipur",
  apiUrl: "https://api.open-meteo.com/v1/forecast",
  cacheMs: 5 * 60 * 1000,
} as const;

// WMO weather-code labels, legacy WEATHER_CONDITIONS wording.
const CONDITIONS: Record<number, string> = {
  0: "Clear",
  1: "Mostly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Drizzle",
  56: "Freezing drizzle",
  57: "Freezing drizzle",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  66: "Freezing rain",
  67: "Freezing rain",
  71: "Light snow",
  73: "Snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Light showers",
  81: "Showers",
  82: "Heavy showers",
  85: "Snow showers",
  86: "Snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm",
  99: "Thunderstorm",
};

export function weatherLabel(code: number): string {
  return CONDITIONS[code] ?? "Weather";
}

// Legacy glyph icons (scripts/home-dashboard.js WEATHER_CONDITIONS):
// plain text glyphs, never icon-font/Lucide substitutes.
const GLYPHS: Record<number, string> = {
  0: "\u25cb",
  1: "\u25d0",
  2: "\u25d1",
  3: "\u25cf",
  45: "\u224b",
  48: "\u224b",
  51: "\u25d2",
  53: "\u25d2",
  55: "\u25d2",
  56: "\u25d3",
  57: "\u25d3",
  61: "\u25d3",
  63: "\u25d3",
  65: "\u25d3",
  66: "\u25d3",
  67: "\u25d3",
  71: "\u2733",
  73: "\u2733",
  75: "\u2733",
  77: "\u2733",
  80: "\u25d2",
  81: "\u25d2",
  82: "\u25d3",
  85: "\u2733",
  86: "\u2733",
  95: "\u21af",
  96: "\u21af",
  99: "\u21af",
};

export function weatherGlyph(code: number): string {
  return GLYPHS[code] ?? "\u25cc";
}

export async function fetchWeather(): Promise<WeatherNow> {
  const url =
    `${WEATHER.apiUrl}?latitude=${WEATHER.latitude}&longitude=${WEATHER.longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&timezone=${encodeURIComponent(WEATHER.timezone)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Weather ${response.status}`);
  const { current } = weatherResponseSchema.parse(await response.json());
  return {
    temp: current.temperature_2m,
    feels: current.apparent_temperature,
    humidity: current.relative_humidity_2m,
    wind: current.wind_speed_10m,
    code: current.weather_code,
    label: weatherLabel(current.weather_code),
  };
}
