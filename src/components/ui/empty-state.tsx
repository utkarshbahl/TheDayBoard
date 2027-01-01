"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Central empty state: dashed-border glass panel, centred title,
 * one muted line of explanation and an optional action. Used where
 * a list legitimately has nothing to show (all Home cards hidden,
 * no search matches) — never as a loading or error substitute.
 */
export function EmptyState({
  title,
  description,
  icon: Icon,
  action,
  className,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "glass flex flex-col items-center gap-2 rounded-[var(--radius)] border-dashed px-5 py-[var(--space-5xl)] text-center",
        className,
      )}
    >
      {Icon ? <Icon aria-hidden className="size-[var(--dimension-icon-lg)] text-cobalt-muted" /> : null}
      <p className="text-[length:var(--type-body-lg)] font-extrabold tracking-[length:var(--tracking-tight)]">
        {title}
      </p>
      {description ? (
        <p className="max-w-[var(--measure-copy)] text-[length:var(--type-small)] leading-[var(--leading-copy)] text-cobalt-muted">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
