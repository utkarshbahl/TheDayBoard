"use client";

/**
 * Spotlight card (Aceternity-style) + border beam (Magic UI-style),
 * rebuilt on the central Motion system and Cobalt tokens — no extra
 * library, no theme change. Pointer-fine hover only; touch and
 * reduced-motion get the plain card, so phones pay nothing.
 */
import { m, useMotionTemplate, useMotionValue, useReducedMotion } from "motion/react";
import type * as React from "react";
import { cn } from "@/lib/utils";

export function Spotlight({ children, className }: { children: React.ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  const x = useMotionValue(-400);
  const y = useMotionValue(-400);
  const background = useMotionTemplate`radial-gradient(320px circle at ${x}px ${y}px, color-mix(in srgb, var(--cobalt-cta) 16%, transparent), transparent 70%)`;

  return (
    <div
      className={cn("group/spotlight relative", className)}
      onPointerMove={(event) => {
        if (reduce || event.pointerType !== "mouse") return;
        const rect = event.currentTarget.getBoundingClientRect();
        x.set(event.clientX - rect.left);
        y.set(event.clientY - rect.top);
      }}
      onPointerLeave={() => {
        x.set(-400);
        y.set(-400);
      }}
    >
      {children}
      <m.span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[var(--radius)] opacity-0 transition-opacity duration-[var(--motion-base)] group-hover/spotlight:opacity-100 motion-reduce:hidden"
        style={{ background }}
      />
      {/* Magic UI border beam: a light travelling the card edge. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[var(--radius)] motion-reduce:hidden"
      >
        <m.span
          className="absolute top-0 left-0 h-px w-24 bg-gradient-to-r from-transparent via-cobalt-cta to-transparent opacity-70"
          animate={reduce ? undefined : { x: ["-100%", "420%"] }}
          transition={{ duration: 3.2, repeat: Infinity, repeatDelay: 2.4, ease: "easeInOut" }}
        />
      </span>
    </div>
  );
}
