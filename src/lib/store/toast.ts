import { create } from "zustand";

/**
 * Central toasts with an optional undo/action. One store sitewide;
 * <ToastViewport /> (components/ui/toast, mounted in Providers)
 * renders it. Callers use pushToast() — e.g. hiding a Home card or
 * clearing shortcuts offers Undo instead of a confirm dialog.
 * Toasts auto-dismiss; an action toast stays a little longer so
 * Undo is reachable. Never persisted, never counted publicly.
 */

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: number;
  title: string;
  description?: string;
  action?: ToastAction;
}

export interface ToastInput {
  title: string;
  description?: string;
  action?: ToastAction;
  /** Override the auto-dismiss delay (ms). */
  durationMs?: number;
}

export const TOAST_DURATION_MS = 5_000;
export const TOAST_ACTION_DURATION_MS = 8_000;
const MAX_TOASTS = 3;

interface ToastState {
  toasts: Toast[];
  push: (input: ToastInput) => number;
  dismiss: (id: number) => void;
  clear: () => void;
}

let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function cancelTimer(id: number) {
  const timer = timers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

export const useToastStore = create<ToastState>()((set, get) => ({
  toasts: [],
  push: (input) => {
    const id = nextId++;
    const toast: Toast = { id, title: input.title, description: input.description, action: input.action };
    set((state) => {
      const kept = state.toasts.slice(-(MAX_TOASTS - 1));
      for (const dropped of state.toasts.slice(0, state.toasts.length - kept.length)) {
        cancelTimer(dropped.id);
      }
      return { toasts: [...kept, toast] };
    });
    const duration = input.durationMs ?? (input.action ? TOAST_ACTION_DURATION_MS : TOAST_DURATION_MS);
    if (duration > 0) {
      timers.set(
        id,
        setTimeout(() => get().dismiss(id), duration),
      );
    }
    return id;
  },
  dismiss: (id) => {
    cancelTimer(id);
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },
  clear: () => {
    for (const id of [...timers.keys()]) cancelTimer(id);
    set({ toasts: [] });
  },
}));

/** Fire a toast from anywhere (event handlers, stores, hooks). */
export function pushToast(input: ToastInput): number {
  return useToastStore.getState().push(input);
}
