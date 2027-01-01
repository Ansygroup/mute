// The text a log line or a status message is allowed to carry: masked, then bounded.
//
// `bounded` used to rebuild its masker on every call - `createLiteralMasker([...roots, ...secrets])`
// compiles an alternation - and it is on every status update and every diagnostic. The profile of a
// frozen first launch puts 2,672 ms inside that masker, on the main thread, inside the block it was
// trying to report.
//
// So the masker is kept. But it cannot be frozen at the first call: the set it masks GROWS after
// startup. The engine's auth token, the database password and URL, the vault key and the traces token
// are all added to `knownSecrets` once those are known, and every one of them is added after this has
// already been called - so a masker built once on the environment's secrets would never mask the
// engine's own token for the rest of the launch, which is the exact value the set exists to keep out
// of a log. The old code rebuilt per call and so picked each one up on the next line; that property is
// kept, and it costs one integer compare per call instead of a compile.
//
// The rebuild also keeps the straddle guarantee honest: `overlap` is the longest literal at build
// time, so a literal longer than that arriving later would lose its head across the cut. A longer
// literal changes the count, so it rebuilds before it is ever used.
//
// The masker itself is injected rather than imported: the packaged app keeps `main/` and the engine
// apart, and the engine's `src/shared` is reached through `engineRoot`, not through a relative path.

const REDACTED_KEY = /\bsk-[A-Za-z0-9_-]+/g;

export function createMaskedText({ literals, createMasker }) {
  let masker = null;
  let built = -1;
  let overlap = 0;
  let builds = 0;
  return {
    /** How many times the masker was built. A growing set rebuilds; a steady one does not. */
    get builds() {
      return builds;
    },
    bounded(value, limit = 2000) {
      const entries = literals().filter(([literal]) => literal);
      if (!masker || entries.length !== built) {
        /*
         * Room for the longest literal past the cut, so a secret that straddles the boundary is
         * masked inside the prefix that is kept rather than surviving in it half-written.
         */
        overlap =
          entries.reduce((most, [literal]) => Math.max(most, String(literal).length), 0) + 32;
        masker = createMasker(entries);
        built = entries.length;
        builds += 1;
      }
      const text = String(value || 'The operation could not be completed.');
      const scan = text.length > limit + overlap ? text.slice(0, limit + overlap) : text;
      return masker(scan).replace(REDACTED_KEY, '[redacted]').slice(0, limit);
    },
  };
}
