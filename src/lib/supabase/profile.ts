import { z } from "zod";

// Central batch/branch definitions, ported from PROFILE in legacy
// scripts/config.js (branch list mirrors curriculum order there).
// Batch options run from the latest intake year back five years.
// Intake is August: before August the latest batch is last year's
// (Jan 2027 -> 2026 down to 2021; 2027 batch does not exist yet).
export const BRANCHES = ["CSE", "CCE", "ECE", "AI", "AI-DS", "MME", "DUAL CSE", "DUAL ECE"] as const;

export type Branch = (typeof BRANCHES)[number];

export const BATCH_YEARS_BACK = 5;
export const BATCH_YEARS_AHEAD = 0;

export function getBatchYears(now: Date = new Date()): number[] {
  const current = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
  const years: number[] = [];
  for (let year = current + BATCH_YEARS_AHEAD; year >= current - BATCH_YEARS_BACK; year -= 1) {
    years.push(year);
  }
  return years;
}

export function isBranch(value: unknown): value is Branch {
  return typeof value === "string" && (BRANCHES as readonly string[]).includes(value);
}

export function isValidBatchYear(value: unknown, now: Date = new Date()): value is number {
  return typeof value === "number" && getBatchYears(now).includes(value);
}

/** Form values are strings (select elements); batch_year is coerced on save. */
export const completeProfileSchema = z.object({
  batch_year: z.string().refine((value) => isValidBatchYear(Number(value)), { message: "Pick your batch." }),
  branch: z.string().refine(isBranch, { message: "Pick your branch." }),
});

export type CompleteProfileValues = z.infer<typeof completeProfileSchema>;

export interface ProfileBasics {
  batch_year: number | null;
  branch: string | null;
}

/** The popup is required whenever batch or branch is missing (legacy nav.js). */
export function needsProfileCompletion(profile: ProfileBasics | null | undefined): boolean {
  return !profile?.batch_year || !profile?.branch;
}
