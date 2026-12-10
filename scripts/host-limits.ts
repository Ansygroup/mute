type Unit = 'b' | 'k' | 'm' | 'g';

const units: Record<Unit, number> = { b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
const gib = units.g;

export function parseMemoryLimit(value: string | number): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([bkmg]?)b?\s*$/i.exec(String(value));
  if (!match) throw new Error(`${value} is not a memory size such as 8g or 512m.`);
  const unit = ((match[2] ?? '').toLowerCase() || 'b') as Unit;
  const size = Math.floor(Number(match[1]) * units[unit]);
  if (!(size > 0)) throw new Error(`${value} is not a memory size larger than zero.`);
  return size;
}

// The ceiling is an eighth of the daemon's memory.
// The desktop runtime gives each container that ratio: 1 GB at 8 GB and 2 GB at 16 GB.
// Rounding keeps a host that reports less than its nominal size on the same step.
export function hostMemoryCeiling(hostBytes: number): number {
  if (!Number.isFinite(hostBytes) || hostBytes <= 0) return Infinity;
  return Math.max(1, Math.round(hostBytes / (8 * gib))) * gib;
}

export function hostMemoryLimit(requestedBytes: number, hostBytes: number): number {
  return Math.min(requestedBytes, hostMemoryCeiling(hostBytes));
}

export function formatMemoryLimit(bytes: number): string {
  return bytes % gib === 0 ? `${bytes / gib}g` : `${Math.ceil(bytes / units.m)}m`;
}
