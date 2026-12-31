// Zod schemas for every external payload this page group consumes.
// Shapes mirror the legacy validators (isValidMessMenuData in
// scripts/mess-menu-data.js, isValidBusSchedule in scripts/bus-data.js,
// api/firebase-data.js laundry response, Open-Meteo current weather).
import { z } from "zod";

const timeString = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM 24h time");

export const messTimingSchema = z.object({
  name: z.string().min(1),
  start: timeString,
  end: timeString,
});

export const messMealSchema = z.object({
  name: z.string().min(1),
  shared: z.string(),
  dailyItems: z.array(z.string()).length(7),
});

export const messMenuSchema = z
  .object({
    meals: z.array(messMealSchema).length(4),
    timings: z.object({
      weekday: z.array(messTimingSchema).length(4),
      weekend: z.array(messTimingSchema).length(4),
    }),
  })
  .superRefine((menu, ctx) => {
    const names = ["Breakfast", "Lunch", "Snacks", "Dinner"];
    menu.meals.forEach((meal, i) => {
      if (meal.name !== names[i]) {
        ctx.addIssue({ code: "custom", message: `meal ${i} must be ${names[i]}` });
      }
    });
    (["weekday", "weekend"] as const).forEach((period) => {
      menu.timings[period].forEach((timing, i) => {
        if (timing.name !== names[i] || timing.start >= timing.end) {
          ctx.addIssue({
            code: "custom",
            message: `${period} timing ${i} invalid`,
          });
        }
      });
    });
  });

export type MessTiming = z.infer<typeof messTimingSchema>;
export type MessMeal = z.infer<typeof messMealSchema>;
export type MessMenu = z.infer<typeof messMenuSchema>;
export type MessTimings = MessMenu["timings"];

export const busEntrySchema = z.object({
  from: z.string().trim().min(1),
  to: z.string().trim().min(1),
  time: timeString,
  days: z.array(z.number().int().min(0).max(6)).min(1),
});

export const busScheduleSchema = z.object({
  weekday: z.array(busEntrySchema).min(1),
  weekend: z.array(busEntrySchema).min(1),
});

export type BusEntry = z.infer<typeof busEntrySchema>;
export type BusSchedule = z.infer<typeof busScheduleSchema>;

// GET /api/firebase-data?app=laundry -> { readyThrough, updatedAt }
export const laundryStatusSchema = z.object({
  readyThrough: z.number().int().min(0),
  updatedAt: z.string().nullable().optional(),
});

export type LaundryStatus = z.infer<typeof laundryStatusSchema> & {
  source: "firebase" | "supabase";
};

// Supabase site_settings row (value is a JSON string for menu/schedule,
// "true"/"false" for toggles).
export const siteSettingRowSchema = z.object({
  value: z.string().nullable(),
});

// Open-Meteo current weather (keyless; campus coords in weather.ts).
export const weatherResponseSchema = z.object({
  current: z.object({
    temperature_2m: z.number(),
    relative_humidity_2m: z.number(),
    apparent_temperature: z.number(),
    weather_code: z.number(),
    wind_speed_10m: z.number(),
  }),
});

export interface WeatherNow {
  temp: number;
  feels: number;
  humidity: number;
  wind: number;
  code: number;
  label: string;
}
