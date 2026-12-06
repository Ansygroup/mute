export interface PromptPart {
  id: string;
  text: string;
  /** 'fixed' never changes between turns of one run; 'session' changes rarely; 'turn' changes every turn. */
  stability: 'fixed' | 'session' | 'turn';
}

const rank: Record<PromptPart['stability'], number> = { fixed: 0, session: 1, turn: 2 };

/**
 * Cache-aware order (queue item K2): the parts that change least come first, so the longest possible
 * prefix is identical from one request to the next and a provider can read it from its cache.
 * The order inside one stability group is kept as given, so the result is stable and predictable.
 */
export function orderForCache(parts: PromptPart[]): PromptPart[] {
  return parts
    .map((part, index) => ({ part, index }))
    .toSorted((a, b) => rank[a.part.stability] - rank[b.part.stability] || a.index - b.index)
    .map((entry) => entry.part);
}

/** How many leading characters two requests share. A longer shared prefix means more cacheable input. */
export function sharedPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[i] === b[i]) i += 1;
  return i;
}

/**
 * The share of the second request that the first one already holds as its prefix. Null for an empty
 * request: with nothing to share there is no number to give, and null is not "0% cached".
 */
export function prefixReuse(previous: PromptPart[], next: PromptPart[]): number | null {
  const joined = (parts: PromptPart[]): string => parts.map((part) => part.text).join('\n');
  const after = joined(orderForCache(next));
  if (after.length === 0) return null;
  return sharedPrefixLength(joined(orderForCache(previous)), after) / after.length;
}
