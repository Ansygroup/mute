// The app's record, read after it has finished saying what happened.
//
// Run 572 (2027-01-02) is why this exists. The walk gave up at 18:45:55.925 because the window had
// never asked the app for anything, and the app wrote its own account of that same instant at .925
// and .927 - `Chat window did not open: ...` and `The main process's timer arrived 12.8s late.
// phase=ready stage=ready runtime=ready wall=12781ms mono=12780ms shape=clocks-agree`. The check
// classified the failure from a read taken before those two lines existed, so its sentence was
// "a reason this check does not name yet" while the app had a sentence for it; the artifact's copy
// of the same file, taken in the failure handler a moment later, has them. Nothing was wrong with
// the check's vocabulary. The read was early.
//
// Two processes give up on the same timeout within milliseconds of each other, so a reader that
// wants the app's account of the failure has to wait for the file to stop growing rather than read
// it the instant the walk returns. The wait is bounded: a record that keeps growing is returned as
// it stands at the deadline, because a late sentence is worth more than none and a hang is not.
import { readFile } from 'node:fs/promises';

const defaultRead = (path) => readFile(path, 'utf8').catch(() => '');
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Read `path` until two consecutive reads are identical, or `deadlineMs` passes.
 *
 * `read` and `sleep` are injectable so the wait can be tested without a file or a clock.
 */
export async function settledRecord(
  path,
  { read = defaultRead, sleep = defaultSleep, quietMs = 300, deadlineMs = 3_000 } = {},
) {
  const rounds = Math.max(1, Math.ceil(deadlineMs / quietMs));
  let last = await read(path);
  for (let round = 0; round < rounds; round += 1) {
    await sleep(quietMs);
    const next = await read(path);
    if (next === last) return next;
    last = next;
  }
  return last;
}
