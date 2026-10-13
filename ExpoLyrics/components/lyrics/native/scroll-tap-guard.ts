/** A finger lifting after a drag, or a tap that stops a fling, must not count as a line tap. */
export const SCROLL_TAP_QUIET_MS = 350;

export function createScrollTapGuard(now: () => number = Date.now) {
  let dragging = false;
  let momentum = false;
  let lastScrollAt = -Infinity;
  const settle = () => { lastScrollAt = now(); };
  return {
    dragBegin() { dragging = true; settle(); },
    dragEnd() { dragging = false; settle(); },
    momentumBegin() { momentum = true; settle(); },
    momentumEnd() { momentum = false; settle(); },
    /** True only for a deliberate tap while the list is still. */
    allowsTap() { return !dragging && !momentum && now() - lastScrollAt >= SCROLL_TAP_QUIET_MS; },
  };
}
