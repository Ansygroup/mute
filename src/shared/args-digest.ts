import { createHash } from 'node:crypto';

/*
 * One canonical spelling for the arguments of an action.
 *
 * A card names a payload; the executor runs a payload. They are the same payload only if they
 * hash the same, and key order, dropped undefined values and non-JSON leaves are the only things
 * that could make two equal payloads disagree, so they are the only things this touches.
 */
export function canonicalArgs(value: unknown): string {
  return JSON.stringify(sortValue(value)) ?? 'null';
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([key, item]) => [key, sortValue(item)]));
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  if (typeof value === 'bigint') return value.toString();
  return value ?? null;
}

export function argsDigest(value: unknown): string {
  return createHash('sha256').update(canonicalArgs(value)).digest('hex');
}

export function shortDigest(digest: string): string {
  return digest.slice(0, 8);
}
