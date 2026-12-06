/**
 * Queue design (stability), same idea as the fence token on turns: a leader lock is released only if
 * it is still ours. If another leader took it after ours expired, our late release must not free theirs.
 */
export type ReleaseOutcome = 'released' | 'not-ours';

export async function releaseIfStillOurs(
  ourToken: number,
  currentToken: () => Promise<number | undefined>,
  release: () => Promise<void>,
): Promise<ReleaseOutcome> {
  const current = await currentToken();
  if (current !== ourToken) return 'not-ours';
  await release();
  return 'released';
}

/** Reads `cause` without letting a getter that throws take the error handler down with it. */
export function safeCause(error: unknown): unknown {
  try {
    return (error as { cause?: unknown } | null | undefined)?.cause;
  } catch {
    return undefined;
  }
}

function safeText(read: () => unknown): string | undefined {
  try {
    const value = read();
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

const maxDepth = 3;

/**
 * A short text for an error and its causes, for logs. It never throws: a message or cause that
 * cannot be read is skipped, a cycle is cut, and the chain stops after three levels.
 */
export function describeError(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < maxDepth && current !== undefined && !seen.has(current); depth += 1) {
    seen.add(current);
    const name = safeText(() => (current as { name?: unknown }).name);
    const message = safeText(() => (current as { message?: unknown }).message);
    parts.push([name, message].filter((part) => part !== undefined).join(': ') || 'Unknown error');
    current = safeCause(current);
  }
  return parts.join(' <- ');
}
