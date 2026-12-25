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

/**
 * Whether a final the runtime dropped should still reach the owner.
 *
 * A background run has no other way to speak: a schedule run is told to deliver with send_message,
 * and when it answers in text instead those words are dropped where nobody reads them, so the run
 * is recorded as a success that reported nothing. The owner cannot tell that apart from a run with
 * nothing to report. Work he scheduled is his, so it is delivered; work nobody asked for stays
 * silent, because silence is the point there.
 */
export function deliversDroppedFinal(input: {
  status: string;
  droppedFinal?: string;
  ownerScheduled: boolean;
  delivered: boolean;
}): string | undefined {
  if (input.status !== 'succeeded' || !input.ownerScheduled || input.delivered) return undefined;
  const text = input.droppedFinal?.trim();
  return text ? text : undefined;
}
