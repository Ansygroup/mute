/**
 * When the memory panel switches to its compact layout, and why the switch has a band.
 *
 * The panel measures itself with a ResizeObserver and the compact layout is a different layout of
 * that same element, so a single threshold lets a width sitting on it flip the layout, then measure
 * the flipped one, then flip back. That loop never settles and it holds the main thread while it
 * spins, which is invisible to a screenshot and fatal to anything waiting on the renderer.
 *
 * Two thresholds leave a band a width can sit in without changing the layout: compact at or below
 * 640, comfortable at or above 681, and whatever it already was in between.
 */
export const compactWidth = 640;
export const comfortableWidth = 681;

export function nextCompact(compact: boolean, width: number) {
  if (width <= compactWidth) return true;
  if (width >= comfortableWidth) return false;
  return compact;
}
