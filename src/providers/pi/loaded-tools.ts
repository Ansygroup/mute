/**
 * The tools a session loaded through the tool search.
 *
 * The provider carries loaded tools on the messages of one request, and the step that fits a
 * request inside a provider budget can drop a message. A tool that disappears after it was
 * promised sends the model looking for it again, which is a loop with nothing to show. The set
 * is kept per session instead, so a promise made in one call holds for the next.
 */
import { canonicalToolName } from '../../shared/action-names.ts';

const loaded = new Map<string, Set<string>>();

const keep = 500;

export function rememberLoadedTools(sessionId: string, names: Iterable<string>): void {
  const set = loaded.get(sessionId) ?? new Set<string>();
  for (const name of names) if (name) set.add(canonicalToolName(name));
  loaded.delete(sessionId);
  loaded.set(sessionId, set);
  while (loaded.size > keep) {
    const oldest = loaded.keys().next().value;
    if (oldest === undefined) break;
    loaded.delete(oldest);
  }
}

export function loadedToolsFor(sessionId: string): Set<string> {
  return new Set([...(loaded.get(sessionId) ?? [])].map(canonicalToolName));
}

export function forgetLoadedTools(sessionId: string): void {
  loaded.delete(sessionId);
}
