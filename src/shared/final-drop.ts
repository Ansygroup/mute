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
 * The writer's half of the dropped-final trail.
 *
 * The runtime logs the drop when it happens. Whether that fact survives to the turn is a different
 * question: the count travels on the run's result, and the result is built on the way out of a run
 * that has already stopped. This line is written where the turn records the drop, so one job log
 * carries both halves: the runtime saying a final was dropped, and the writer saying what arrived.
 * Logged, never acted on; the event is written exactly as before.
 *
 * The line reports what the writer saw, which is not always a drop. A turn that carried nothing is
 * the ordinary case, and saying `drop` there would train a reader to ignore the word on the turn
 * where it is true, so the no-drop case keeps its trace at info and never uses the word. The drop
 * case is the warning, because that is the one someone has to act on.
 */
export function logDroppedFinalAtWriter(
  input: { turnId: string; status: string; stoppedChars?: number | undefined },
  warn: (line: string) => void = (line) => console.warn(line),
  info: (line: string) => void = (line) => console.info(line),
): string {
  const carried = input.stoppedChars ?? 0;
  if (carried > 0) {
    const line = `final drop at writer: turn=${input.turnId} status=${input.status} carried=${carried}`;
    warn(line);
    return line;
  }
  const line = `writer result: turn=${input.turnId} status=${input.status} carried=0`;
  info(line);
  return line;
}

/**
 * The line the turn carries when a stopped turn's answer was dropped.
 *
 * Nothing is delivered: the words were written for a turn that had already stopped, and the owner
 * was asked something or stopped the turn himself. What the record gains is the fact that a final
 * existed and how much of it went, so the drop can be counted rather than only logged.
 */
export function droppedFinalEvent(chars: number): string | undefined {
  if (!Number.isFinite(chars) || chars <= 0) return undefined;
  return `Dropped the answer the model wrote because the turn stopped (${chars} characters).`;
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

/**
 * Whether a run that ended clean delivered nothing and said nothing about it.
 *
 * A silent background run is allowed: an initiative turn that found nothing worth saying is doing
 * its job. What is not allowed is a silent run that reads as a clean success, because the owner
 * cannot tell it from a run that reported nothing to him. The fact is recorded; no message is
 * invented to fill the silence.
 */
export function recordsSilentRun(input: {
  background: boolean;
  declaredSilent: boolean;
  delivered: boolean;
  dropped: boolean;
}): boolean {
  return input.background && !input.declaredSilent && !input.delivered && !input.dropped;
}
