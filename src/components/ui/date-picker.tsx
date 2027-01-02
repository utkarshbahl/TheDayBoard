"use client";

/**
 * React Day Picker central date field: a button showing the chosen
 * date, opening a Cobalt-styled calendar popover (bottom-sheet-like
 * on phones via the central Dialog). Keyboard accessible, touch
 * targets ≥44px. The picker library is dynamic-imported only when
 * the popover first opens. This is a date picker, not a select —
 * native dropdowns elsewhere are untouched.
 */
import dynamic from "next/dynamic";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const DayPickerLazy = dynamic(
  () =>
    Promise.all([import("react-day-picker"), import("react-day-picker/style.css"), import("./date-picker.css")]).then(
      ([mod]) => mod.DayPicker,
    ),
  { ssr: false },
);

function parseIso(value: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function toIso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function DatePickerField({
  label,
  value,
  onChange,
  required,
  placeholder = "Pick a date",
}: {
  label: string;
  /** ISO yyyy-mm-dd or "" */
  value: string;
  onChange: (iso: string) => void;
  required?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const selected = parseIso(value);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        aria-haspopup="dialog"
        aria-label={`${label}: ${value || placeholder}`}
        className="w-full justify-start"
        onClick={() => setOpen(true)}
      >
        {value || placeholder}
        {required && !value ? <span aria-hidden> *</span> : null}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-[var(--dimension-card-md)] overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <div className="dayboard-daypicker">
            <DayPickerLazy
              mode="single"
              selected={selected}
              defaultMonth={selected}
              onSelect={(date: Date | undefined) => {
                if (date) {
                  onChange(toIso(date));
                  setOpen(false);
                }
              }}
            />
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                onChange(toIso(new Date()));
                setOpen(false);
              }}
            >
              Today
            </Button>
            {value && !required ? (
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                Clear
              </Button>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
