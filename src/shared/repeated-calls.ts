export interface ToolCall {
  name: string;
  args: unknown;
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stable(entry)}`).join(',')}}`;
}

/** The same call in a different key order is the same call, so the signature sorts the keys. */
export function callSignature(call: ToolCall): string {
  return `${call.name}(${stable(call.args)})`;
}

/**
 * Queue item K10: the calls a run made more than `allowed` times, identical in name and arguments.
 * A repeated call is not always wrong, so this reports them; the caller decides what to do.
 */
export function repeatedCalls(calls: readonly ToolCall[], allowed = 1): string[] {
  const counts = new Map<string, number>();
  for (const call of calls) {
    const signature = callSignature(call);
    counts.set(signature, (counts.get(signature) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > allowed)
    .map(([signature]) => signature);
}
