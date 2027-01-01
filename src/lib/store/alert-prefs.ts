import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  ALERT_PREFS_KEY,
  type AlertKind,
  type AlertPrefs,
  DEFAULT_ALERT_PREFS,
  parseAlertPrefs,
} from "@/lib/data/alerts";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

/** Alert opt-ins: OFF by default. Saved on device immediately;
 *  mirrored to alert_preferences when signed in and the migration
 *  has been applied — failure is reported, never faked as synced. */
interface AlertPrefsState {
  prefs: AlertPrefs;
  syncState: "idle" | "synced" | "device-only";
  setKind: (kind: AlertKind, on: boolean) => void;
  setLead: (minutes: number) => void;
  setQuiet: (quietStart: string, quietEnd: string) => void;
}
async function mirror(prefs: AlertPrefs, set: (s: Partial<AlertPrefsState>) => void) {
  try {
    const supabase = await getSupabaseBrowserClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      set({ syncState: "device-only" });
      return;
    }
    const { error } = await supabase.from("alert_preferences").upsert(
      {
        user_id: data.user.id,
        bus_enabled: prefs.enabled.bus,
        mess_enabled: prefs.enabled.mess,
        dates_enabled: prefs.enabled.dates,
        lead_minutes: prefs.leadMinutes,
        quiet_start: prefs.quietStart,
        quiet_end: prefs.quietEnd,
      },
      { onConflict: "user_id" },
    );
    set({ syncState: error ? "device-only" : "synced" });
  } catch {
    set({ syncState: "device-only" });
  }
}
export const useAlertPrefs = create<AlertPrefsState>()(
  persist(
    (set, get) => {
      const update = (prefs: AlertPrefs) => {
        set({ prefs });
        void mirror(prefs, set);
      };
      return {
        prefs: DEFAULT_ALERT_PREFS,
        syncState: "idle",
        setKind: (kind, on) => update({ ...get().prefs, enabled: { ...get().prefs.enabled, [kind]: on } }),
        setLead: (leadMinutes) => update(parseAlertPrefs({ ...get().prefs, leadMinutes })),
        setQuiet: (quietStart, quietEnd) => update(parseAlertPrefs({ ...get().prefs, quietStart, quietEnd })),
      };
    },
    {
      name: ALERT_PREFS_KEY,
      skipHydration: true,
      partialize: (state) => ({ prefs: state.prefs }),
      merge: (persisted, current) => ({
        ...current,
        prefs: parseAlertPrefs((persisted as Partial<AlertPrefsState> | null)?.prefs),
      }),
    },
  ),
);
