/*
 * The line for the case where nothing happens at all.
 *
 * Every other voice line in the engine fires when something occurs: a request arrives, a download
 * reports a percentage, a state changes. On 2027-01-02 a walk waited four minutes on a prepare the
 * engine had answered 200 to four times, and the engine's log held those four lines and then silence -
 * which was read as "the download stalled" and could equally have been "the download never started".
 * A log that can only record events cannot answer a question about the absence of events.
 *
 * This is the shape that can: a prepare was asked at a known moment, and a status read afterwards finds
 * the recogniser still in `not_downloaded`. That is not a slow download, it is a prepare that was
 * acknowledged and never entered, and it says so once per interval rather than on every poll.
 */
export type PrepareSilence = {
  /** A prepare was acknowledged. `at` is when the answer was sent. */
  asked: (at: number, which: 'input' | 'reply') => void;
  /** A status read observed `state` at `at`. */
  observed: (state: string, at: number) => void;
};

export function createPrepareSilence(
  options: { log?: (line: string) => void; intervalMs?: number } = {},
): PrepareSilence {
  const log = options.log ?? ((line: string) => console.info(line));
  const intervalMs = options.intervalMs ?? 10_000;
  let askedAt: number | undefined;
  let which: 'input' | 'reply' = 'reply';
  let saidAt: number | undefined;
  return {
    asked(at, askedWhich) {
      askedAt = at;
      which = askedWhich;
      saidAt = undefined;
    },
    observed(state, at) {
      if (askedAt === undefined) return;
      if (state !== 'not_downloaded') {
        // The prepare was entered. Nothing left to report about the silence.
        askedAt = undefined;
        saidAt = undefined;
        return;
      }
      if (at - askedAt < intervalMs) return;
      if (saidAt !== undefined && at - saidAt < intervalMs) return;
      saidAt = at;
      log(`[voice] prepare status=still-not_downloaded after=${at - askedAt} asked=${which}`);
    },
  };
}
