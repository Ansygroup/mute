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
