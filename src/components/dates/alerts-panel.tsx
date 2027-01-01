"use client";
// Shared opt-in alert toggle (bus/mess/dates). OFF by default;
// quiet hours IST. Lives in dates/ per edit scope, imported by all three.
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { AlertKind } from "@/lib/data/alerts";
import { useAlertPrefs } from "@/lib/store/alert-prefs";

const LABELS: Record<AlertKind, string> = {
  bus: "Bus departure alerts",
  mess: "Meal alerts",
  dates: "Date alerts",
};
export function AlertsPanel({ kind }: { kind: AlertKind }) {
  const prefs = useAlertPrefs((s) => s.prefs);
  const syncState = useAlertPrefs((s) => s.syncState);
  const setKind = useAlertPrefs((s) => s.setKind);
  const setLead = useAlertPrefs((s) => s.setLead);
  useEffect(() => {
    void useAlertPrefs.persist.rehydrate();
  }, []);
  const on = prefs.enabled[kind];
  return (
    <Card className="glass" aria-label={LABELS[kind]}>
      <CardContent className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <strong className="font-extrabold tracking-tight">{LABELS[kind]}</strong>
          <p className="text-[length:var(--type-small)] text-cobalt-muted">
            Off unless you turn it on. Quiet {prefs.quietStart}–{prefs.quietEnd} IST.
            {on && syncState === "device-only"
              ? " Saved on this device; account sync is not available yet."
              : ""}
            {on && syncState === "synced" ? " Saved to your account." : ""}
          </p>
        </div>
        {on ? (
          <label className="flex items-center gap-2 text-[length:var(--type-small)] font-bold">
            Lead
            <select
              aria-label="Alert lead time"
              className="min-h-[var(--control-height)] rounded-[var(--radius-inner)] border border-border bg-transparent px-2"
              value={prefs.leadMinutes}
              onChange={(e) => setLead(Number(e.target.value))}
            >
              {[5, 10, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} min
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button
          type="button"
          variant={on ? "secondary" : "primary"}
          aria-pressed={on}
          className="min-h-[var(--control-height)] px-[var(--button-pad-x)]"
          onClick={() => setKind(kind, !on)}
        >
          {on ? "Turn off" : "Turn on"}
        </Button>
      </CardContent>
    </Card>
  );
}
