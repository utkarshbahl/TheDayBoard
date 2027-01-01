import { UI_CONSTANTS } from "@/lib/config/site";

/** Central Recharts styling — one source for every chart sitewide.
 * Colours are Cobalt tokens, animation stays off (locked UI rule). */
export const CHART = {
  margin: { top: 18, right: 8, bottom: 0, left: 8 },
  tick: {
    fill: "var(--cobalt-muted)",
    fontSize: UI_CONSTANTS.chartTickFontSize,
    fontWeight: UI_CONSTANTS.chartTickFontWeight,
  },
  /** Value labels above/right of bars. */
  labelStyle: { fill: "var(--cobalt-text)", fontWeight: 800 },
  /** Muted value labels (Admin trend). */
  mutedLabelStyle: {
    fill: "var(--cobalt-muted)",
    fontSize: UI_CONSTANTS.chartTickFontSize,
    fontWeight: UI_CONSTANTS.chartTickFontWeight,
  },
  barFill: "var(--cobalt-cta)",
  barBackground: { fill: "var(--cobalt-inner)", radius: 8 },
  barRadiusTop: [8, 8, 0, 0] as [number, number, number, number],
  barRadiusRight: [0, 8, 8, 0] as [number, number, number, number],
} as const;
