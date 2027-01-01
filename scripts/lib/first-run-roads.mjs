// Which road the first-run walk takes, and what a reply that did not arrive means.
//
// Both used to be decided inline by environment variables whose safe value was the one nobody set:
// the key screens were walked only when `FIRST_RUN_REQUIRE_PROVIDER` was set, and an empty reply
// failed only when `FIRST_RUN_REQUIRE_ANSWER` was set. The two workflows that decide whether a
// release is good set neither, so the release gate could skip the key road on the strength of a
// field that answers yes for a model that is still coming (`src/shared/contracts.ts:288`), and then
// pass on a turn that answered nothing. The decisions live here so a test can drive them instead of
// reading the script's source text.

/**
 * Where the walk goes. The key road is the default; the local road is asked for by name.
 *
 * `skip` is what the harness acts on, and `line` is what it says - a skip always names the flag that
 * caused it, because a skipped check is not a note about a run, it is a check the job chose not to
 * run.
 */
export function walkRoads({ configured, allowLocalRoad }) {
  if (configured && allowLocalRoad)
    return {
      skip: true,
      line: 'first run: FIRST_RUN_ALLOW_LOCAL_ROAD=1 was asked for, so the key screens are skipped and the local road is what this run tests',
    };
  if (configured)
    return {
      skip: false,
      line: 'first run: the app reports llmReady, but this run did not ask for the local road, so the key screens are walked rather than skipped',
    };
  return { skip: false, line: null };
}

/**
 * What one reply means for the run.
 *
 * `no reply` and `could not answer` are statements about the build and fail by default. `provider
 * busy` is a statement about someone else's service: a build check must not redden on it, so it is
 * neutral unless a job's own question needs a model to have run, and then it says so.
 */
export function replyVerdict({ outcome, failOnBusyProvider = false, allowNoAnswer = false }) {
  if (outcome === 'answered') return 'pass';
  if (allowNoAnswer) return 'neutral';
  if (outcome === 'provider busy') return failOnBusyProvider ? 'fail' : 'neutral';
  return 'fail';
}
