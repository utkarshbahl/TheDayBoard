/**
 * Central popup scroll lock.
 *
 * Lock on <html>, never <body>: `overflow: hidden` on body makes
 * body the scroll container and the sticky top bar un-sticks,
 * jumping to the document top — opening the campus menu (or any
 * popup) while scrolled made the nav bar disappear (2027-01-01).
 * Locking the root element keeps sticky bars stuck in place.
 * Radix dialogs lock body themselves; globals.css overrides that
 * the same way (body overflow clip + html overflow hidden).
 *
 * Ref-counted so overlapping popups unlock only when the last
 * one closes.
 */
let lockCount = 0;
let previousOverflow = "";

export function lockScroll(): () => void {
  if (lockCount === 0) {
    previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
  }
  lockCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0) {
      document.documentElement.style.overflow = previousOverflow;
    }
  };
}
