"use client";

/**
 * Central photo dropzone (react-dropzone): drag & drop or tap to
 * choose, with a clear drag-over state. Enhances existing photo
 * upload inputs (Lost & Found report) — same file rules, same
 * submit path, just a visible drop target.
 */
import { ImagePlus } from "lucide-react";
import * as React from "react";
import { useDropzone } from "react-dropzone";

import { cn } from "@/lib/utils";

export function PhotoDropzone({
  id,
  label,
  hint,
  invalid,
  onFile,
}: {
  id: string;
  label: string;
  hint: string;
  invalid?: boolean;
  onFile: (file: File | null) => void;
}) {
  const onDrop = React.useCallback((accepted: File[]) => onFile(accepted[0] ?? null), [onFile]);
  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop,
    accept: { "image/jpeg": [], "image/png": [], "image/webp": [] },
    maxFiles: 1,
    noClick: true,
    noKeyboard: true,
  });

  return (
    <div
      {...getRootProps()}
      className={cn(
        "flex w-full flex-wrap items-center gap-3 rounded-[var(--radius)] border-[length:var(--dimension-hairline-lg)] border-dashed border-border bg-cobalt-inner p-4 shadow-depth-inner transition-[border-color,background-color,transform] duration-[var(--motion-base)]",
        isDragActive && "scale-[1.01] border-cobalt-cta bg-cobalt-inner-hover",
        invalid && "border-cobalt-error",
      )}
    >
      <input {...getInputProps({ id })} />
      <span className="grid size-11 shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-cta">
        <ImagePlus aria-hidden className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[length:var(--type-small)] font-extrabold">
          {isDragActive ? "Drop the photo here" : label}
        </span>
        <span className="mt-[var(--space-2xs)] block text-[length:var(--type-small)] font-medium text-cobalt-muted">
          {hint}
        </span>
      </span>
      <button
        type="button"
        onClick={open}
        className="inline-flex shrink-0 cursor-pointer items-center rounded-full bg-cobalt-cta px-[var(--space-xl)] py-2 text-[length:var(--type-caption)] font-extrabold whitespace-nowrap text-cobalt-cta-ink shadow-depth-control"
      >
        Choose file
      </button>
    </div>
  );
}
