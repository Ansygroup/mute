/**
 * The tools a session loaded through the tool search.
 *
 * The provider carries loaded tools on the messages of one request, and the step that fits a
 * request inside a provider budget can drop a message. A tool that disappears after it was
 * promised sends the model looking for it again, which is a loop with nothing to show. The set
 * is kept per session instead, so a promise made in one call holds for the next.
 */
interface Loaded {
  turn: number;
  names: Map<string, number>;
}

const loaded = new Map<string, Loaded>();

const keep = 500;

/** The most tools one search can add to the declared block. */
export const searchLoadCap = 6;

/** Turns a loaded tool stays declared without being loaded again. */
export const loadedIdleTurns = 3;

export function rememberLoadedTools(sessionId: string, names: Iterable<string>): void {
  const entry = loaded.get(sessionId) ?? { turn: 0, names: new Map<string, number>() };
  let added = 0;
  for (const name of names) {
    if (!name || added >= searchLoadCap) continue;
    entry.names.set(name, entry.turn);
    added += 1;
  }
  loaded.delete(sessionId);
  loaded.set(sessionId, entry);
  while (loaded.size > keep) {
    const oldest = loaded.keys().next().value;
    if (oldest === undefined) break;
    loaded.delete(oldest);
  }
}

/** Counts a turn, so a tool nobody asked for lately stops being declared. */
export function advanceLoadedTurn(sessionId: string): void {
  const entry = loaded.get(sessionId);
  if (entry) entry.turn += 1;
}

/** A tool the model just called keeps its place for another full run of idle turns. */
export function markLoadedToolsUsed(sessionId: string, names: Iterable<string>): void {
  const entry = loaded.get(sessionId);
  if (!entry) return;
  for (const name of names) if (entry.names.has(name)) entry.names.set(name, entry.turn);
}

export function loadedToolsFor(sessionId: string): Set<string> {
  const entry = loaded.get(sessionId);
  if (!entry) return new Set<string>();
  return new Set(
    [...entry.names]
      .filter(([, turn]) => entry.turn - turn <= loadedIdleTurns)
      .map(([name]) => name),
  );
}

export function forgetLoadedTools(sessionId: string): void {
  loaded.delete(sessionId);
}
