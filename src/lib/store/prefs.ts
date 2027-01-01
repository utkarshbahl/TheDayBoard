import { create } from "zustand";
import { persist } from "zustand/middleware";
import { STORAGE_KEYS } from "@/lib/data/central-keys";

/**
 * User preferences: theme + 3D depth.
 * Persisted to localStorage under `thedayboard-prefs`; the root layout's
 * no-flash script reads the same key before first paint and sets
 * html[data-theme] / html[data-depth]. Keep the two in sync.
 *
 * Theme convention (legacy): data-theme="light" | "dusk" on <html>.
 * Depth convention: data-depth="on" | "off" — off removes all depth
 * shadows in both modes (see globals.css).
 */

export const PREFS_STORAGE_KEY = STORAGE_KEYS.prefs;

export type ThemePreference = "light" | "dusk" | "system";
export type ResolvedTheme = "light" | "dusk";

export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#FBF8FC",
  dusk: "#131316",
};

export function resolveTheme(theme: ThemePreference): ResolvedTheme {
  if (theme !== "system") return theme;
  if (typeof window === "undefined") return "dusk";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dusk" : "light";
}

/** Apply prefs to <html>. Safe to call on the server (no-op). */
export function applyPrefs(theme: ThemePreference, depth: boolean): ResolvedTheme {
  const resolved = resolveTheme(theme);
  if (typeof document === "undefined") return resolved;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.depth = depth ? "on" : "off";
  root.style.backgroundColor = THEME_COLORS[resolved];
  root.style.colorScheme = resolved === "dusk" ? "dark" : "light";
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = THEME_COLORS[resolved];
  return resolved;
}

interface PrefsState {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  /** 3D depth on/off. Off removes every depth shadow, both modes. */
  depth: boolean;
  setTheme: (theme: ThemePreference) => void;
  /** Flip between light and dusk based on the currently resolved theme. */
  toggleTheme: () => void;
  setDepth: (depth: boolean) => void;
  toggleDepth: () => void;
  /** Re-apply to the DOM (after hydration / system scheme change). */
  sync: () => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set, get) => ({
      // Legacy default is dusk — never light-then-flip.
      theme: "dusk",
      resolvedTheme: "dusk",
      depth: true,
      setTheme: (theme) => set({ theme, resolvedTheme: applyPrefs(theme, get().depth) }),
      toggleTheme: () => get().setTheme(get().resolvedTheme === "dusk" ? "light" : "dusk"),
      setDepth: (depth) => {
        set({ depth });
        applyPrefs(get().theme, depth);
      },
      toggleDepth: () => get().setDepth(!get().depth),
      sync: () => set({ resolvedTheme: applyPrefs(get().theme, get().depth) }),
    }),
    {
      name: PREFS_STORAGE_KEY,
      partialize: (state) => ({ theme: state.theme, depth: state.depth }),
      onRehydrateStorage: () => (state) => {
        if (state) state.resolvedTheme = applyPrefs(state.theme, state.depth);
      },
    },
  ),
);

/**
 * Wire prefs to the DOM once, from Providers: apply after hydration and
 * follow OS scheme changes while theme === "system". Returns a cleanup.
 */
export function initPrefs(): () => void {
  usePrefs.getState().sync();
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => {
    if (usePrefs.getState().theme === "system") usePrefs.getState().sync();
  };
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
