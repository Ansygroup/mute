/**
 * How many characters the last request of a session carried.
 *
 * The size is measured where the request is built and read where the usage row is written, so
 * one call reports one number instead of an estimate. A session makes one request at a time,
 * which is what makes the last number the right one.
 */
const sizes = new Map<string, number>();

const keep = 500;

export function requestCharacters(context: { messages?: unknown; tools?: unknown }): number {
  return JSON.stringify({ messages: context.messages ?? [], tools: context.tools ?? [] }).length;
}

/**
 * How many characters the turns before the newest one carry.
 *
 * A trigger that read the whole request would fire on a single large tool result, and a
 * Summary cannot shrink the result that made the request big. Only the turns before the
 * Newest one are summarisable, so only they are measured here.
 */
export function historyCharacters(context: { messages?: unknown; tools?: unknown }): number {
  const messages = Array.isArray(context.messages) ? context.messages : [];
  let start = messages.length;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const role = (messages[index] as { role?: unknown } | undefined)?.role;
    if (role === 'user') {
      start = index;
      break;
    }
  }
  return requestCharacters({ messages: messages.slice(0, start), tools: context.tools });
}

export function rememberRequestCharacters(sessionId: string, characters: number): void {
  if (!Number.isFinite(characters) || characters <= 0) return;
  sizes.delete(sessionId);
  sizes.set(sessionId, characters);
  while (sizes.size > keep) {
    const oldest = sizes.keys().next().value;
    if (oldest === undefined) break;
    sizes.delete(oldest);
  }
}

export function requestCharactersFor(sessionId: string): number | undefined {
  return sizes.get(sessionId);
}
