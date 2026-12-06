// Deliberately empty of runtime: the module resolves, exports a marker, and
// Runtime.ts treats a module without InferenceSession.create as absent. See
// README.md for why this package exists at all.
export const empty = true;
