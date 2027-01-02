"use client";

/**
 * Tone.js Games sound effects: synth win/lose/click blips, OFF by
 * default, only ever after the player presses Sound on (explicit
 * interaction — no autoplay). Tone is dynamic-imported on first
 * enable. Visible mute control lives in the Games header; Admin can
 * disable the whole surface (games_sound_enabled).
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import { useGamesSoundEnabled } from "@/lib/data/hooks";

export function gamesSoundOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.gamesSound) === "on";
  } catch {
    return false;
  }
}

type Synth = {
  triggerAttackRelease(note: string, duration: string, when?: number): void;
};

let synthPromise: Promise<Synth | null> | null = null;

async function loadSynth(): Promise<Synth | null> {
  synthPromise ??= (async () => {
    try {
      const Tone = await import("tone");
      await Tone.start();
      const synth = new Tone.Synth({
        oscillator: { type: "triangle" },
        envelope: { attack: 0.005, decay: 0.12, sustain: 0.05, release: 0.25 },
      }).toDestination();
      synth.volume.value = -14;
      return synth as unknown as Synth;
    } catch {
      return null;
    }
  })();
  return synthPromise;
}

/** Play a short synth phrase if (and only if) sound is turned on. */
export function playGameSound(kind: "win" | "lose" | "click"): void {
  if (!gamesSoundOn()) return;
  void (async () => {
    const synth = await loadSynth();
    if (!synth) return;
    const Tone = await import("tone");
    const now = Tone.now();
    const notes = kind === "win" ? ["C5", "E5", "G5", "C6"] : kind === "lose" ? ["G4", "E4", "C4"] : ["A5"];
    notes.forEach((note, index) => {
      synth.triggerAttackRelease(note, "16n", now + index * 0.09);
    });
  })();
}

export function GameSoundToggle() {
  const enabled = useGamesSoundEnabled();
  const [on, setOn] = React.useState(false);
  React.useEffect(() => setOn(gamesSoundOn()), []);
  if (enabled.data === false) return null;
  return (
    <Button
      type="button"
      variant="secondary"
      size="compact"
      aria-pressed={on}
      aria-label={on ? "Turn game sound off" : "Turn game sound on"}
      onClick={() => {
        const next = !on;
        setOn(next);
        try {
          localStorage.setItem(STORAGE_KEYS.gamesSound, next ? "on" : "off");
        } catch {
          // Best-effort.
        }
        if (next) {
          // Explicit interaction: this press unlocks audio + loads Tone.
          void loadSynth().then(() => playGameSound("click"));
        }
      }}
    >
      {on ? "🔊 Sound on" : "🔇 Sound off"}
    </Button>
  );
}
