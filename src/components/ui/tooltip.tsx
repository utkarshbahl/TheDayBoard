"use client";

/**
 * Central icon-button tooltip shell. The Radix implementation
 * (tooltip-radix) idle-loads after first paint (2027-01-02
 * first-load trim) so its floating/focus machinery never weighs
 * every page's initial bundle; the control itself renders
 * immediately with its aria-label, and hover/focus tooltips work
 * exactly as before once the chunk lands (well before a first
 * deliberate hover in practice). Touch taps activate directly.
 */
import dynamic from "next/dynamic";
import * as React from "react";

const RadixIconTooltip = dynamic(() => import("./tooltip-radix").then((m) => m.IconTooltip), { ssr: false });
const RadixControlledTooltip = dynamic(() => import("./tooltip-radix").then((m) => m.ControlledTooltip), {
  ssr: false,
});

function useIdleReady(): boolean {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    const start = () => {
      if (!cancelled) setReady(true);
    };
    let cancel: () => void;
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start, { timeout: 1500 });
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(start, 600);
      cancel = () => window.clearTimeout(id);
    }
    return () => {
      cancelled = true;
      cancel();
    };
  }, []);
  return ready;
}

export function IconTooltip({
  label,
  side = "bottom",
  sideOffset,
  contentClassName,
  children,
}: {
  label: string;
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  const ready = useIdleReady();

  if (!ready) return <>{children}</>;
  return (
    <RadixIconTooltip label={label} side={side} sideOffset={sideOffset} contentClassName={contentClassName}>
      {children}
    </RadixIconTooltip>
  );
}

/**
 * Controlled tooltip shell (Dates day cells): same idle-load as
 * IconTooltip; the trigger renders immediately, pinned/hovered
 * state is honoured as soon as the Radix chunk lands.
 */
export function ControlledTooltip({
  open,
  onOpenChange,
  content,
  contentClassName,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  content: React.ReactNode;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  const ready = useIdleReady();
  if (!ready) return <>{children}</>;
  return (
    <RadixControlledTooltip
      open={open}
      onOpenChange={onOpenChange}
      content={content}
      contentClassName={contentClassName}
    >
      {children}
    </RadixControlledTooltip>
  );
}
