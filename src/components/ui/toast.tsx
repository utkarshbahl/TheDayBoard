"use client";

/**
 * Toast viewport (Sonner): renders the central toast store
 * (lib/store/toast) through Sonner — stacking, swipe-to-dismiss and
 * enter/exit animation from the library, our glass pill UI on top.
 * This module (Sonner included) is dynamically imported by
 * Providers only when the first toast fires, so it never slows
 * first load.
 */
import { X } from "lucide-react";
import * as React from "react";
import { toast as sonnerToast, Toaster } from "sonner";
import { type Toast, useToastStore } from "@/lib/store/toast";
import { cn } from "@/lib/utils";

function ToastCard({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  return (
    <div
      role="status"
      className="glass pointer-events-auto flex w-[min(92vw,var(--dimension-modal))] items-center gap-3 rounded-[var(--radius)] border border-border px-5 py-3 shadow-depth-overlay"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[length:var(--type-small)] font-extrabold">{toast.title}</span>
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
            onDismiss();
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
        onClick={onDismiss}
        className="grid size-11 shrink-0 place-items-center rounded-full text-cobalt-muted transition-colors hover:bg-cobalt-inner-hover hover:text-cobalt-text"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}

export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  const shownRef = React.useRef<Set<number>>(new Set());

  React.useEffect(() => {
    const live = new Set(toasts.map((toast) => toast.id));
    for (const toast of toasts) {
      if (shownRef.current.has(toast.id)) continue;
      shownRef.current.add(toast.id);
      sonnerToast.custom(
        () => (
          <ToastCard
            toast={toast}
            onDismiss={() => {
              sonnerToast.dismiss(toast.id);
              dismiss(toast.id);
            }}
          />
        ),
        {
          id: toast.id,
          duration: Infinity,
          onDismiss: () => dismiss(toast.id),
        },
      );
    }
    for (const id of [...shownRef.current]) {
      if (!live.has(id)) {
        shownRef.current.delete(id);
        sonnerToast.dismiss(id);
      }
    }
  }, [toasts, dismiss]);

  return (
    <Toaster
      position="bottom-center"
      gap={8}
      visibleToasts={3}
      toastOptions={{ unstyled: true }}
      className="z-[var(--z-top)]"
      offset={{
        bottom:
          "calc(var(--dock-height) + var(--dock-offset) + var(--space-2xl) + env(safe-area-inset-bottom))",
      }}
      mobileOffset={{
        bottom:
          "calc(var(--dock-height) + var(--dock-offset) + var(--space-2xl) + env(safe-area-inset-bottom))",
      }}
    />
  );
}
