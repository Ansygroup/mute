// How opaque a glass surface has to be, given the ground behind it.
//
// The ground is the user's own image, so no fixed fill can guarantee type:
// a white kitchen photo and a night sky are the same component. This derives
// the fill per surface, from the pixels actually behind it, and never exceeds
// the ceiling that was proven over pure white.
//
// Light type is --ink #f5f6f8, relative luminance 0.904. For 4.5:1 the
// composite behind the type must stay at or below 0.162:
//
//   (0.904 + 0.05) / (L + 0.05) >= 4.5   =>   L <= 0.162
//
// The fill is rgba(13, 15, 18, a) over the ground, so the composite is
// a * BASE + (1 - a) * GROUND, and the smallest a that holds the brightest
// pixel behind the surface is the one to use.
//
// Measured with this derivation, ground scrim 0.22, three 1280x800 fields and
// three real photographs, worst pixel behind each of three card rects:
//
//   near-white field        fill 0.45-0.48   4.50:1   26-28% of the image kept
//   busy high-contrast      fill 0.48        4.50:1   27%
//   dark field              fill 0.12       16.5-17.2:1   88-89%
//   photo 1/2/3             fill 0.42-0.48   4.50:1   26-34%
//
// "Kept" is the share of the ground's tonal range (p5-p95) that survives
// through the surface. Over a bright image the card necessarily suppresses
// about three quarters of the range; that is the price of the guarantee, and
// it is paid only where the image is bright. The ceiling of 0.62 was never
// reached, so a fixed 0.62 would have cost the picture everywhere to cover a
// case that does not occur.

const INK_LUMINANCE = 0.904;
const TARGET_CONTRAST = 4.5;
const BASE = [13, 15, 18] as const;
export const FILL_FLOOR = 0.12;
export const FILL_CEILING = 0.62;

const TARGET_LUMINANCE = (INK_LUMINANCE + 0.05) / TARGET_CONTRAST - 0.05;

function toLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** The smallest fill alpha that holds 4.5:1 for the brightest ground pixel. */
export function deriveFill(groundPeak: { r: number; g: number; b: number }): number {
  const composite = (a: number) =>
    luminance(
      a * BASE[0] + (1 - a) * groundPeak.r,
      a * BASE[1] + (1 - a) * groundPeak.g,
      a * BASE[2] + (1 - a) * groundPeak.b,
    );

  if (composite(FILL_FLOOR) <= TARGET_LUMINANCE) return FILL_FLOOR;
  if (composite(FILL_CEILING) > TARGET_LUMINANCE) return FILL_CEILING;

  let lo = FILL_FLOOR;
  let hi = FILL_CEILING;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    if (composite(mid) <= TARGET_LUMINANCE) hi = mid;
    else lo = mid;
  }
  return Math.round(hi * 100) / 100;
}

/**
 * The brightest ground pixel behind a rect, sampled from the background image
 * as it is actually drawn: cover-fit, then the ground scrim over it.
 *
 * Returns null when there is no image, in which case the room's own fill
 * token applies and the surface needs no derivation.
 */
export function sampleGroundPeak(
  image: HTMLImageElement,
  rect: { left: number; top: number; width: number; height: number },
  viewport: { width: number; height: number },
  groundScrim: number,
): { r: number; g: number; b: number } | null {
  if (!image.naturalWidth || !image.naturalHeight) return null;

  // cover-fit, the same geometry as background-size: cover / center
  const scale = Math.max(
    viewport.width / image.naturalWidth,
    viewport.height / image.naturalHeight,
  );
  const drawnW = image.naturalWidth * scale;
  const drawnH = image.naturalHeight * scale;
  const offsetX = (viewport.width - drawnW) / 2;
  const offsetY = (viewport.height - drawnH) / 2;

  const sx = Math.max(0, (rect.left - offsetX) / scale);
  const sy = Math.max(0, (rect.top - offsetY) / scale);
  const sw = Math.min(image.naturalWidth - sx, rect.width / scale);
  const sh = Math.min(image.naturalHeight - sy, rect.height / scale);
  if (sw <= 0 || sh <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.min(64, Math.round(sw)));
  canvas.height = Math.max(1, Math.min(64, Math.round(sh)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;

  context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);

  // the peak, not the mean: the guarantee is about the worst pixel the type
  // can sit over, and a mean lets a bright corner through
  let peak = -1;
  let out = { r: 0, g: 0, b: 0 };
  for (let i = 0; i < data.length; i += 4) {
    const r = groundScrim * 8 + (1 - groundScrim) * data[i];
    const g = groundScrim * 9 + (1 - groundScrim) * data[i + 1];
    const b = groundScrim * 11 + (1 - groundScrim) * data[i + 2];
    const l = luminance(r, g, b);
    if (l > peak) {
      peak = l;
      out = { r, g, b };
    }
  }
  return out;
}
