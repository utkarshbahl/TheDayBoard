// biome-ignore-all lint/suspicious/noArrayIndexKey: digit slots are fixed positions
"use client";

/**
 * Central segmented code input (input-otp): big digit boxes for the
 * Jam 6-digit room code — paste, autofill and keyboard all work,
 * active box highlighted in Cobalt. Enhances the existing join
 * input; same code, same join path.
 */
import { OTPInput, REGEXP_ONLY_DIGITS } from "input-otp";

import { cn } from "@/lib/utils";

export function CodeInput({
  value,
  onChange,
  length,
  disabled,
  ariaLabel,
  onComplete,
}: {
  value: string;
  onChange: (value: string) => void;
  length: number;
  disabled?: boolean;
  ariaLabel: string;
  onComplete?: (value: string) => void;
}) {
  return (
    <OTPInput
      value={value}
      onChange={(next) => onChange(next.replace(/\D/g, "").slice(0, length))}
      onComplete={onComplete}
      maxLength={length}
      pattern={REGEXP_ONLY_DIGITS}
      inputMode="numeric"
      autoComplete="one-time-code"
      disabled={disabled}
      aria-label={ariaLabel}
      containerClassName="flex min-w-0 flex-1 items-center gap-1.5"
      render={({ slots }) => (
        <>
          {slots.map((slot, index) => (
            <div
              key={`digit-slot-${index}`}
              aria-hidden
              className={cn(
                "grid h-[var(--control-height)] min-w-0 flex-1 place-items-center rounded-[var(--radius-inner)] border border-border bg-cobalt-inner text-lg font-extrabold tabular-nums shadow-depth-inner transition-[border-color,transform] duration-[var(--motion-fast)]",
                slot.isActive && "scale-105 border-cobalt-cta",
                slot.char && "border-cobalt-cta text-cobalt-cta",
              )}
            >
              {slot.char ?? (slot.isActive ? <span className="animate-pulse">|</span> : "·")}
            </div>
          ))}
        </>
      )}
    />
  );
}
