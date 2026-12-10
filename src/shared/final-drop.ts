/**
 * A model can speak after its turn has already stopped, and the runtime drops that text: the
 * Turn is over, or it is waiting on the owner, so nothing carries the words to the screen. The
 * Drop itself is correct. What was missing is any trace of it: a reply that disappears without a
 * Line looks exactly like a model that said nothing, so a defect here can survive for months.
 *
 * The record is metadata only, on purpose. A dropped reply is the owner's own content, and it can
 * Hold anything they typed or anything a tool returned, so the line carries the turn, the reason
 * and how much text was dropped, never the text itself and never a piece of it.
 */
export function logDroppedFinal(
  input: { turnId: string; stopped: boolean; speaks: boolean; text: string },
  warn: (line: string) => void = (line) => console.warn(line),
): string | undefined {
  if (!input.text.trim()) return undefined;
  const reason = input.stopped ? 'stopped' : 'silent';
  const line = `final dropped: turn=${input.turnId} reason=${reason} chars=${input.text.length}`;
  warn(line);
  return line;
}
