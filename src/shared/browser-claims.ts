// What a page said, and where on the page it said it.
//
// A pin that points at the wrong row is worse than no pin, so a position is recorded when the page
// is read and never guessed afterwards: the browser hands over each block of text it took from the
// page together with the block's own rectangle, and the record keeps both. A claim with no recorded
// block gets no pin.

export interface ClaimBlock {
  /** The block's text, as the page drew it, whitespace collapsed. */
  text: string;
  /** Where the block sits in the page's own coordinates, not the window's. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ClaimSnapshot {
  browserId: string;
  tabId: string;
  url: string;
  pageWidth: number;
  pageHeight: number;
  scrollX: number;
  scrollY: number;
  blocks: ClaimBlock[];
  takenAt: string;
}

export interface ClaimPin extends ClaimBlock {
  /** The claim the pin belongs to, as it was written. */
  claim: string;
}

const flat = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * The pins a page's record supports.
 *
 * A pin exists only where the claim names a block the record holds, word for word. A claim that is
 * a sentence built out of several blocks has no single block and therefore no pin: pointing at one
 * of them would be a guess dressed as a fact.
 */
export function claimPins(snapshot: Pick<ClaimSnapshot, 'blocks'>, claims: readonly string[]) {
  const byText = new Map<string, ClaimBlock>();
  for (const block of snapshot.blocks) {
    const key = flat(block.text);
    if (key && !byText.has(key)) byText.set(key, block);
  }
  const pins: ClaimPin[] = [];
  for (const claim of claims) {
    const key = flat(claim);
    const block = key ? byText.get(key) : undefined;
    if (!block) continue;
    if (pins.some((pin) => flat(pin.claim) === key)) continue;
    pins.push({ ...block, claim });
  }
  return pins;
}

/**
 * A pin's place inside the picture of the page.
 *
 * The picture is the page's top-left corner at the size the box gives it, so a pin is the block's
 * rectangle scaled by the same factor, and a pin whose block sits outside the page is dropped
 * rather than clamped onto an edge it does not belong to.
 */
export function pinBox(
  block: Pick<ClaimBlock, 'x' | 'y' | 'w' | 'h'>,
  page: { width: number; height: number },
  box: { width: number; height: number },
) {
  if (page.width <= 0 || page.height <= 0 || box.width <= 0 || box.height <= 0) return undefined;
  if (block.x < 0 || block.y < 0) return undefined;
  const scale = Math.min(box.width / page.width, box.height / page.height);
  return {
    left: block.x * scale,
    top: block.y * scale,
    width: Math.max(1, block.w * scale),
    height: Math.max(1, block.h * scale),
  };
}

/**
 * The blocks an answer actually used.
 *
 * The record holds what the page said; the answer is written from it. A block belongs to the answer
 * when the answer carries that block's words as they were written, so the pin marks the row the
 * person can check against the sentence they just read. Blocks too short to mean anything on their
 * own are left out rather than sprinkled over the page.
 */
export function blocksUsedBy(
  snapshot: Pick<ClaimSnapshot, 'blocks'>,
  answer: string,
): ClaimBlock[] {
  const said = flat(answer);
  if (!said) return [];
  const used: ClaimBlock[] = [];
  for (const block of snapshot.blocks) {
    const key = flat(block.text);
    if (key.length < 4) continue;
    if (!said.includes(key)) continue;
    if (used.some((seen) => flat(seen.text) === key)) continue;
    used.push(block);
  }
  return used;
}
