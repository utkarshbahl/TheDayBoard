"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import * as React from "react";

import { FrostGlass } from "@/components/ui/liquid-glass";
import { cn } from "@/lib/utils";

/**
 * Popup: scrim blurs the background and Radix locks body scroll
 * (data-scroll-locked). Centred card on desktop; on phones
 * (<=700px) every dialog becomes a bottom sheet — full width,
 * pinned to the bottom edge, top corners rounded, grab handle,
 * safe-area padding. Animations stay off sitewide — instant open
 * (fade only, removed under prefers-reduced-motion).
 */
const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "animate-fade motion-reduce:animate-none bg-[var(--scrim)] backdrop-filter-[var(--glass-blur)] fixed inset-0 z-[var(--z-top)]",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { hideClose?: boolean }
>(({ className, children, hideClose = false, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content asChild {...props}>
      <FrostGlass
        ref={ref}
        variant="popup"
        className={cn(
          "glass-card animate-fade motion-reduce:animate-none fixed top-1/2 left-1/2 z-[var(--z-top)] max-h-[var(--dialog-max-height)] w-[calc(100%-var(--space-7xl))] max-w-[var(--dimension-modal)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-border p-6 text-card-foreground shadow-depth-overlay outline-none max700:top-auto max700:right-0 max700:bottom-0 max700:left-0 max700:max-h-[92dvh] max700:w-full max700:max-w-none max700:translate-x-0 max700:translate-y-0 max700:rounded-b-none max700:pt-3 max700:pb-[calc(var(--space-5xl)+env(safe-area-inset-bottom))]",
          className,
        )}
        contentClassName="grid gap-4"
      >
        <span
          aria-hidden
          className="mx-auto hidden h-1 w-10 shrink-0 rounded-full bg-[color-mix(in_srgb,var(--cobalt-muted)_45%,transparent)] max700:block"
        />
        {children}
        {!hideClose && (
          <DialogPrimitive.Close
            aria-label="Close"
            className="absolute top-4 right-4 grid size-11 place-items-center rounded-full text-cobalt-muted transition-colors outline-none hover:bg-cobalt-inner-hover hover:text-cobalt-text focus-visible:outline-2 focus-visible:outline-cobalt-cta disabled:pointer-events-none"
          >
            <X className="size-4" />
          </DialogPrimitive.Close>
        )}
      </FrostGlass>
    </DialogPrimitive.Content>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1.5 text-left", className)} {...props} />;
}

function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col-reverse gap-2 compact:flex-row compact:justify-end", className)}
      {...props}
    />
  );
}

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-lg leading-tight font-extrabold tracking-tight", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
