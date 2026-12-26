// Whether the reply this check read really came from the model on this computer.
//
// The check used to pass when the server named no model at all: `if (served.id && !/mute-local/.test(served.id))
// throw` is false for a missing id, so a reply whose provider the server never named counted as proven.
// That is the defect this whole lane exists to remove - a check that succeeds on absence - and it was
// in the one check that can say the keyless path works rather than that it worked once.
//
// The id is not a pattern. src/ports/local-model.ts:13 says it in as many words: `localModelId` is
// "the id Mute sends, and the alias the server reports from /v1/models", and it is the fixed string
// below. A prefix test would accept a keyed provider that happened to be named mute-local-something,
// and would accept a typo. A test in this repository reads that file and requires the two strings to
// be the same, so the constant here cannot drift from the contract it copies.

/** src/ports/local-model.ts: `export const localModelId = 'mute-local-4b'`. */
export const LOCAL_MODEL_ID = 'mute-local-4b';

/**
 * What is wrong with the model id the server reported for the reply, or null when nothing is.
 * A missing id is a failure: it means the run cannot say which provider answered.
 */
export function servedModelProblem(servedId) {
  if (typeof servedId !== 'string' || servedId.trim() === '')
    return 'the server named no model for the reply, so this run cannot say the model on this computer answered';
  if (servedId !== LOCAL_MODEL_ID)
    return `the reply came from ${servedId}, not ${LOCAL_MODEL_ID}, the model on this computer`;
  return null;
}
