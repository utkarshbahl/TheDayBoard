"use client";

// Toast viewport: renders the central toast store (lib/store/toast)
// as a stack of glass pills above the dock/rail clearance. Mounted
// once in Providers. Action toasts (Undo) keep a real button; the
// region announces politely without stealing focus.
import { X } from "lucide-react";
import { useToastStore } from "@/lib/store/toast";
import { cn } from "@/lib/utils";

export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  if (!toasts.length) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--space-3xl)+env(safe-area-inset-bottom))] z-[var(--z-top)] flex flex-col items-center gap-2 px-[var(--mobile-gutter)] max900:bottom-[calc(var(--dock-height)+var(--dock-offset)+var(--space-2xl)+env(safe-area-inset-bottom))]"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="glass animate-rise pointer-events-auto flex w-full max-w-[var(--dimension-modal)] items-center gap-3 rounded-[var(--radius)] border border-border px-5 py-3 shadow-depth-overlay motion-reduce:animate-none"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[length:var(--type-small)] font-extrabold">
              {toast.title}
            </span>
            {toast.description ? (
              <span className="block text-[length:var(--type-meta)] leading-[var(--leading-relaxed)] text-cobalt-muted">
                {toast.description}
              </span>
            ) : null}
          </span>
          {toast.action ? (
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                dismiss(toast.id);
              }}
              className={cn(
                "inline-flex min-h-[var(--control-height)] shrink-0 items-center rounded-full bg-cobalt-cta px-[var(--space-2xl)] py-[var(--space-sm)]",
                "text-[length:var(--type-small)] font-extrabold text-cobalt-cta-ink shadow-depth-control transition-transform duration-[var(--motion-fast)] hover:-translate-y-px motion-reduce:transform-none",
              )}
            >
              {toast.action.label}
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismiss(toast.id)}
            className="grid size-11 shrink-0 place-items-center rounded-full text-cobalt-muted transition-colors hover:bg-cobalt-inner-hover hover:text-cobalt-text"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
