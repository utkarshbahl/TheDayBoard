// Opt-in alerts: every kind OFF by default, quiet hours in IST,
// dedupe by a stable key per user+kind+event. Pure logic here;
// delivery runs in /api/cron/alerts against alert_preferences /
// alert_deliveries (migration 20270101, not yet run on prod).
export const ALERT_KINDS = ["bus", "mess", "dates"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export interface AlertPrefs {
  enabled: Record<AlertKind, boolean>;
  leadMinutes: number;
  quietStart: string; // "22:00" IST
  quietEnd: string; // "07:00" IST
}
export const DEFAULT_ALERT_PREFS: AlertPrefs = {
  enabled: { bus: false, mess: false, dates: false },
  leadMinutes: 15,
  quietStart: "22:00",
  quietEnd: "07:00",
};
export const ALERT_PREFS_KEY = "thedayboard-alert-prefs-v1";
const timeOk = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export function parseAlertPrefs(raw: unknown): AlertPrefs {
  const r = (raw ?? {}) as Partial<AlertPrefs>;
  const enabled = (r.enabled ?? {}) as Partial<Record<AlertKind, unknown>>;
  return {
    enabled: {
      bus: enabled.bus === true,
      mess: enabled.mess === true,
      dates: enabled.dates === true,
    },
    leadMinutes: [5, 10, 15, 30, 60].includes(r.leadMinutes as number) ? (r.leadMinutes as number) : 15,
    quietStart: timeOk(r.quietStart) ? r.quietStart : DEFAULT_ALERT_PREFS.quietStart,
    quietEnd: timeOk(r.quietEnd) ? r.quietEnd : DEFAULT_ALERT_PREFS.quietEnd,
  };
}
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Quiet window may wrap midnight; start === end means no quiet hours. */
export function inQuietHours(
  minuteOfDayIst: number,
  prefs: Pick<AlertPrefs, "quietStart" | "quietEnd">,
): boolean {
  const start = toMin(prefs.quietStart);
  const end = toMin(prefs.quietEnd);
  if (start === end) return false;
  return start < end
    ? minuteOfDayIst >= start && minuteOfDayIst < end
    : minuteOfDayIst >= start || minuteOfDayIst < end;
}
export function istMinuteOfDay(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return (get("hour") % 24) * 60 + get("minute");
}
export function alertDedupeKey(userId: string, kind: AlertKind, eventKey: string): string {
  return `${userId}:${kind}:${eventKey}`;
}
export interface AlertDecision {
  send: boolean;
  reason: "ok" | "opted-out" | "quiet" | "duplicate" | "too-early" | "too-late";
}
/** Single gate every alert passes: opt-in, lead window, quiet, dedupe. */
export function decideAlert(args: {
  prefs: AlertPrefs;
  kind: AlertKind;
  minutesUntilEvent: number;
  now: Date;
  alreadySent: ReadonlySet<string>;
  dedupeKey: string;
}): AlertDecision {
  if (!args.prefs.enabled[args.kind]) return { send: false, reason: "opted-out" };
  if (args.minutesUntilEvent > args.prefs.leadMinutes) return { send: false, reason: "too-early" };
  if (args.minutesUntilEvent < 0) return { send: false, reason: "too-late" };
  if (inQuietHours(istMinuteOfDay(args.now), args.prefs)) return { send: false, reason: "quiet" };
  if (args.alreadySent.has(args.dedupeKey)) return { send: false, reason: "duplicate" };
  return { send: true, reason: "ok" };
}
export function readAlertPrefs(): AlertPrefs {
  try {
    return parseAlertPrefs(JSON.parse(localStorage.getItem(ALERT_PREFS_KEY) || "null"));
  } catch {
    return DEFAULT_ALERT_PREFS;
  }
}
export function writeAlertPrefs(prefs: AlertPrefs): void {
  try {
    localStorage.setItem(ALERT_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}
