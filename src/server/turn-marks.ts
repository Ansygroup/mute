import { pool } from './db.ts';
import { ownerId } from './config.ts';

/**
 * When the answer's request left for the provider, and when the provider answered it.
 *
 * `first_token_at` is one mark after both, so on its own it cannot say whether a slow first token
 * was a slow provider or a request that took a long time to build. These two split it: sent to
 * first byte is the network and the provider's own queue, first byte to first token is prefill.
 *
 * Only the answer's own request is marked, and only its first one. A memory select or a summary
 * shares the turn and the provider but is not the request the owner waited on, and a retry or a
 * tool follow-up must not move a mark that already says when the wait began. A request to this
 * server's own gateway is not marked either: the keyless road reaches the provider from the
 * gateway's request context, so a mark there would time a localhost hop and call it a provider.
 * That context adopts the turn from a header, and the provider call it makes is marked here.
 *
 * A failed write costs the mark, never the turn, which is the rule `markFirstToken` follows for
 * the same reason. Every write is scoped to the owner, because the gateway takes a turn id from a
 * header and a header is the caller's to set.
 */
type Query = (sql: string, values: unknown[]) => Promise<unknown>;

export function createTurnMarks(query: Query, owner: string) {
  const marked = new Set<string>();
  function once(key: string, sql: string, turnId: string) {
    if (marked.has(key)) return;
    if (marked.size >= 5_000) marked.clear();
    marked.add(key);
    void query(sql, [turnId, owner]).catch(() => undefined);
  }
  return {
    /** The moment the answer's request was handed to fetch. */
    markProviderSent: (turnId: string) =>
      once(
        `sent:${turnId}`,
        'UPDATE turns SET provider_sent_at=now() WHERE id=$1 AND owner_id=$2 AND provider_sent_at IS NULL',
        turnId,
      ),
    /** The moment that request's response headers arrived. */
    markProviderFirstByte: (turnId: string) =>
      once(
        `byte:${turnId}`,
        'UPDATE turns SET provider_first_byte_at=now() WHERE id=$1 AND owner_id=$2 AND provider_first_byte_at IS NULL',
        turnId,
      ),
  };
}

const marks = createTurnMarks((sql, values) => pool.query(sql, values), ownerId);

export const { markProviderSent, markProviderFirstByte } = marks;
