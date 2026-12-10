/**
 * A model can speak after its turn has already stopped, and the runtime drops that text: the
 * Turn is over, or it is waiting on the owner, so nothing carries the words to the screen. The
 * Drop itself is correct. What was missing is any trace of it: a reply that disappears without a
 * Line looks exactly like a model that said nothing, so a defect here can survive for months.
 * This records it and nothing else; it never changes what the turn does.
 */
export function logDroppedFinal(
  input: { turnId: string; stopped: boolean; speaks: boolean; text: string },
  warn: (line: string) => void = (line) => console.warn(line),
): string | undefined {
  const text = input.text.trim();
  if (!text) return undefined;
  const reason = input.stopped ? 'stopped' : 'silent';
  const line = `final dropped: turn=${input.turnId} reason=${reason} chars=${input.text.length} text=${input.text.slice(0, 80)}`;
  warn(line);
  return line;
}
