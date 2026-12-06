export interface CappedOutput {
  text: string;
  truncated: boolean;
  bytes: number;
}

const encoder = new TextEncoder();

export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

export function capOutput(
  text: string,
  maxBytes: number,
  marker = '\n[output truncated]',
): CappedOutput {
  if (!Number.isInteger(maxBytes) || maxBytes <= 0)
    throw new Error('The output cap must be a whole number of bytes above zero.');
  const bytes = byteLength(text);
  if (bytes <= maxBytes) return { text, truncated: false, bytes };
  let kept = text;
  while (byteLength(kept) + byteLength(marker) > maxBytes && kept.length > 0) {
    kept = kept.slice(0, Math.max(0, kept.length - Math.ceil(kept.length / 10)));
  }
  return { text: kept + marker, truncated: true, bytes };
}
