import webpush from "web-push";
import { type AlertKind, alertDedupeKey, decideAlert, parseAlertPrefs } from "@/lib/data/alerts";
import { nextBuses, parseBusSchedule } from "@/lib/data/bus";
import { todayInIndia } from "@/lib/data/date-format";
import { DEFAULT_BUS_SCHEDULE, DEFAULT_MESS_MENU } from "@/lib/data/defaults";
import { parseStoredJson } from "@/lib/data/json";
import { nextMeal, parseMessMenu } from "@/lib/data/mess";
import { istParts } from "@/lib/data/time";
import { envValue } from "@/lib/env";
import { databaseConfigured, supabaseRest } from "@/lib/server/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Opt-in alert sender, hit by Vercel Cron (vercel.json) every 5 min.
// Fail-closed: no CRON_SECRET -> disabled. Every send passes
// decideAlert (opt-in OFF by default, IST quiet hours, lead window)
// and claims a unique dedupe_key in alert_deliveries BEFORE sending,
// so overlapping cron runs cannot double-send. Requires migration
// supabase-migration-phase3-5-...-20270101.sql (not run on prod yet);
// until then the preference query fails and this returns 503.
interface PrefRow {
  user_id: string;
  bus_enabled: boolean;
  mess_enabled: boolean;
  dates_enabled: boolean;
  lead_minutes: number;
  quiet_start: string;
  quiet_end: string;
}
interface SubRow {
  id: number;
  user_id: string | null;
  subscription: webpush.PushSubscription;
}
interface Candidate {
  kind: AlertKind;
  eventKey: string;
  minutesUntil: number;
  title: string;
  body: string;
  url: string;
}

async function setting(key: string): Promise<unknown> {
  const rows = await supabaseRest<Array<{ value: string }>>(`site_settings?key=eq.${key}&select=value`).catch(
    () => null,
  );
  return rows?.[0]?.value ? parseStoredJson(rows[0].value) : null;
}

async function candidates(now: Date): Promise<Candidate[]> {
  const ist = istParts(now);
  const out: Candidate[] = [];
  const schedule = parseBusSchedule(await setting("bus_schedule_data")) ?? DEFAULT_BUS_SCHEDULE;
  const [bus] = nextBuses(schedule, ist, 1, "fromCampus");
  if (bus)
    out.push({
      kind: "bus",
      eventKey: `${todayInIndia(now)}-${bus.time}-${bus.from}-${bus.to}`,
      minutesUntil: bus.waitMinutes,
      title: "Bus leaving soon",
      body: `${bus.from} → ${bus.to} departs in ${bus.waitMinutes} min.`,
      url: "/bus-timings",
    });
  const menu = parseMessMenu(await setting("mess_menu_data")) ?? DEFAULT_MESS_MENU;
  const meal = nextMeal(menu.timings, ist);
  if (!meal.isCurrent && meal.waitMinutes !== undefined)
    out.push({
      kind: "mess",
      eventKey: `${todayInIndia(now)}-${meal.name}-${meal.start}`,
      minutesUntil: meal.waitMinutes,
      title: `${meal.name} soon`,
      body: `${meal.name} starts in ${meal.waitMinutes} min.`,
      url: "/mess-menu",
    });
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const rows = await supabaseRest<Array<{ title: string; starts_on: string }>>(
    `academic_dates?starts_on=eq.${todayInIndia(tomorrow)}&select=title,starts_on`,
  ).catch(() => []);
  for (const row of rows ?? [])
    out.push({
      kind: "dates",
      eventKey: `${row.starts_on}-${row.title}`,
      // Date alerts fire once on the evening before (from 18:00 IST;
      // quiet hours + dedupe still gate repeats).
      minutesUntil: ist.minuteOfDay >= 18 * 60 ? 0 : 24 * 60,
      title: "Tomorrow",
      body: row.title,
      url: "/dates",
    });
  return out;
}

export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "cron_disabled" }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`)
    return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!databaseConfigured() || !envValue("VAPID_PUBLIC_KEY") || !envValue("VAPID_PRIVATE_KEY"))
    return Response.json({ error: "not_configured" }, { status: 503 });

  let prefs: PrefRow[];
  try {
    prefs = await supabaseRest<PrefRow[]>(
      "alert_preferences?or=(bus_enabled.eq.true,mess_enabled.eq.true,dates_enabled.eq.true)&select=*",
    );
  } catch {
    return Response.json({ error: "alert_tables_missing" }, { status: 503 });
  }
  const now = new Date();
  const events = await candidates(now);
  if (!prefs.length || !events.length) return Response.json({ sent: 0, skipped: 0 });

  const subs = await supabaseRest<SubRow[]>(
    "push_subscriptions?user_id=not.is.null&select=id,user_id,subscription",
  ).catch(() => [] as SubRow[]);
  webpush.setVapidDetails(
    envValue("VAPID_SUBJECT"),
    envValue("VAPID_PUBLIC_KEY"),
    envValue("VAPID_PRIVATE_KEY"),
  );

  let sent = 0;
  let skipped = 0;
  for (const row of prefs) {
    const userPrefs = parseAlertPrefs({
      enabled: { bus: row.bus_enabled, mess: row.mess_enabled, dates: row.dates_enabled },
      leadMinutes: row.lead_minutes,
      quietStart: String(row.quiet_start).slice(0, 5),
      quietEnd: String(row.quiet_end).slice(0, 5),
    });
    const userSubs = subs.filter((s) => s.user_id === row.user_id);
    if (!userSubs.length) {
      skipped += 1;
      continue;
    }
    for (const event of events) {
      const key = alertDedupeKey(row.user_id, event.kind, event.eventKey);
      const decision = decideAlert({
        prefs: userPrefs,
        kind: event.kind,
        minutesUntilEvent: event.minutesUntil,
        now,
        alreadySent: new Set(),
        dedupeKey: key,
      });
      if (!decision.send) {
        skipped += 1;
        continue;
      }
      // Claim first: unique PK makes this the dedupe gate.
      try {
        await supabaseRest("alert_deliveries", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ dedupe_key: key, user_id: row.user_id, kind: event.kind }),
        });
      } catch {
        skipped += 1;
        continue;
      } // duplicate claim
      const results = await Promise.allSettled(
        userSubs.map((s) =>
          webpush.sendNotification(
            s.subscription,
            JSON.stringify({
              title: event.title,
              body: event.body,
              url: event.url,
              tag: key,
              type: "announcement",
            }),
          ),
        ),
      );
      if (results.some((r) => r.status === "fulfilled")) sent += 1;
      else {
        skipped += 1;
        // Roll the claim back so a later run can retry delivery.
        await supabaseRest(`alert_deliveries?dedupe_key=eq.${encodeURIComponent(key)}`, {
          method: "DELETE",
        }).catch(() => {});
      }
    }
  }
  return Response.json({ sent, skipped });
}
