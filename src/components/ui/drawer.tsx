"use client";

/**
 * Central drawer (Vaul): drag-to-dismiss bottom sheet, loaded only
 * where a caller dynamically imports it (Home Customise) so Vaul
 * never rides in the first bundle. Same glass/scrim tokens as the
 * central Dialog; blur scrim + scroll lock like every popup.
 */
import { Drawer as DrawerPrimitive } from "vaul";
import { cn } from "@/lib/utils";

export const Drawer = DrawerPrimitive.Root;
export const DrawerClose = DrawerPrimitive.Close;
export const DrawerTitle = DrawerPrimitive.Title;
export const DrawerDescription = DrawerPrimitive.Description;

export function DrawerContent({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Content>) {
  return (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Overlay className="animate-fade motion-reduce:animate-none bg-[var(--scrim)] backdrop-filter-[var(--glass-blur)] fixed inset-0 z-[var(--z-top)]" />
      <DrawerPrimitive.Content
        className={cn(
          "glass-card fixed right-0 bottom-0 left-0 z-[var(--z-top)] mx-auto flex max-h-[92dvh] w-full max-w-[var(--dimension-modal)] flex-col gap-4 overflow-y-auto overscroll-contain rounded-[var(--radius)] rounded-b-none border border-border p-6 pt-3 pb-[calc(var(--space-5xl)+env(safe-area-inset-bottom))] text-card-foreground shadow-depth-overlay outline-none",
          className,
        )}
        {...props}
      >
        <DrawerPrimitive.Handle className="mx-auto h-1 w-10 shrink-0 rounded-full bg-[color-mix(in_srgb,var(--cobalt-muted)_45%,transparent)]" />
        {children}
      </DrawerPrimitive.Content>
    </DrawerPrimitive.Portal>
  );
}
