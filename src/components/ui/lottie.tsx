"use client";

import { useReducedMotion } from "motion/react";
/**
 * Lazy Lottie (lottie-react): the player chunk loads only when a
 * celebration actually renders (Games personal best), never on a
 * loading path. Reduced motion renders nothing — the emoji/icon
 * beside it carries the meaning.
 */
import dynamic from "next/dynamic";

const Lottie = dynamic(() => import("lottie-react").then((m) => m.LottieLight), { ssr: false });

/** Small hand-authored pulse-ring celebration, Cobalt CTA colour. */
const PULSE = {
  v: "5.7.4",
  fr: 30,
  ip: 0,
  op: 45,
  w: 200,
  h: 200,
  nm: "pulse",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "ring",
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [90] },
            { t: 45, s: [0] },
          ],
        },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [100, 100, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { t: 0, s: [30, 30, 100], e: [160, 160, 100] },
            { t: 45, s: [160, 160, 100] },
          ],
        },
      },
      ao: 0,
      shapes: [
        {
          ty: "el",
          p: { a: 0, k: [0, 0] },
          s: { a: 0, k: [100, 100] },
          nm: "ellipse",
        },
        {
          ty: "st",
          c: { a: 0, k: [0.71, 0.77, 1, 1] },
          o: { a: 0, k: 100 },
          w: { a: 0, k: 6 },
          lc: 2,
          lj: 2,
          nm: "stroke",
        },
      ],
      ip: 0,
      op: 45,
      st: 0,
      bm: 0,
    },
  ],
};

export function CelebrationLottie({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <span aria-hidden className={className}>
      <Lottie src={PULSE} loop={false} autoplay className="size-full" />
    </span>
  );
}
