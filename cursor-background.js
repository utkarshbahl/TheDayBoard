const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
if (!finePointer.matches || reducedMotion.matches || !document.body) {
  // Keep touch devices and reduced-motion preferences still and uncluttered.
} else {
  let frame = 0;
  let x = window.innerWidth * 0.52;
  let y = window.innerHeight * 0.2;
  const paint = () => {
    frame = 0;
    document.body.style.setProperty("--cursor-x", `${x}px`);
    document.body.style.setProperty("--cursor-y", `${y}px`);
    document.body.classList.add("cursor-motion-active");
  };
  window.addEventListener("pointermove", (event) => {
    if (event.pointerType && event.pointerType !== "mouse" && event.pointerType !== "pen") return;
    x = event.clientX;
    y = event.clientY;
    if (!frame) frame = window.requestAnimationFrame(paint);
  }, { passive: true });
  window.addEventListener("pointerleave", () => {
    x = window.innerWidth * 0.52;
    y = window.innerHeight * 0.2;
    if (!frame) frame = window.requestAnimationFrame(paint);
  }, { passive: true });
}
