/**
 * The context Mute injects before a turn is state, not history: the newest copy replaces the
 * older ones. Measured 2026-12-09 on a live app turn: one request carried three copies of the
 * injected location block (3,422 + 3,421 + 920 characters) and two copies of the owner context
 * (1,041 + 1,029), 5,370 of that turn's 18,905 message characters, every copy still naming a
 * time that had already passed.
 *
 * Each kind is recognised by the first line its own builder writes, so a real owner message is
 * never matched even if it talks about the time or about the owner.
 */
const injectedPrefixes = ['Owner context.', 'Current local time:', 'Current UTC time:'] as const;

function firstText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  for (const part of content) {
    if (part && typeof part === 'object') {
      const text = (part as { text?: unknown }).text;
      if (typeof text === 'string') return text;
    }
  }
  return '';
}

function injectedKind(message: { role: string; content?: unknown }): string | undefined {
  if (message.role !== 'user' && message.role !== 'custom') return undefined;
  const text = firstText(message.content);
  return injectedPrefixes.find((prefix) => text.startsWith(prefix));
}

/** Drops every injected block except the newest copy of its kind, leaving other messages as they are. */
export function newestInjectedOnly<T extends { role: string; content?: unknown }>(
  messages: readonly T[],
): T[] {
  const newest = new Map<string, number>();
  messages.forEach((message, index) => {
    const kind = injectedKind(message);
    if (kind) newest.set(kind, index);
  });
  if (!newest.size) return [...messages];
  return messages.filter((message, index) => {
    const kind = injectedKind(message);
    return !kind || newest.get(kind) === index;
  });
}
