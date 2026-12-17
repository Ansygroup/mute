/*
 * What a session has already spent, read from our own records.
 *
 * The model sees its own meter so it can answer "how much has this cost" from a number somebody
 * measured instead of an impression. Every figure here was recorded by us when the turn ran: the
 * provider's own token counts, our tool_usage rows, our timestamps. Nothing is estimated, and there
 * is no remaining figure of any kind - a number for what is left would be a promise about the
 * provider's next request, which nobody here can measure.
 *
 * One query, no model call, no provider round trip. Design cue: microsoft/FreeHand's README, "After
 * every turn it also sees its own meter: context size, tokens (with the cached share), cost and
 * elapsed time."
 */

export interface TurnMeter {
  /** Tokens the provider reported for the last recorded request in this session; null if it did not say. */
  tokensIn: number | null;
  tokensOut: number | null;
  /** Wall seconds of that turn, from its start to its finish; null when either was not recorded. */
  wallSeconds: number | null;
  /** Tool calls we recorded today, and turns that started today, in the owner's own day. */
  callsToday: number;
  turnsToday: number;
}

type Rows = {
  query(text: string, values: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

const meterQuery = `
  WITH zone AS (SELECT COALESCE($4::text, 'UTC') AS tz),
       day AS (
         SELECT date_trunc('day', now() AT TIME ZONE (SELECT tz FROM zone))
                  AT TIME ZONE (SELECT tz FROM zone) AS since
       ),
       last AS (
         SELECT prompt_tokens, completion_tokens, started_at, finished_at
           FROM turns
          WHERE owner_id=$1 AND session_id=$2 AND id<>$3 AND prompt_tokens IS NOT NULL
          ORDER BY created_at DESC, id DESC
          LIMIT 1
       )
  SELECT
    (SELECT prompt_tokens FROM last) AS tokens_in,
    (SELECT completion_tokens FROM last) AS tokens_out,
    (SELECT EXTRACT(EPOCH FROM (finished_at - started_at)) FROM last) AS wall_seconds,
    (SELECT count(*)::int FROM tool_usage WHERE owner_id=$1 AND created_at >= (SELECT since FROM day)) AS calls_today,
    (SELECT count(*)::int FROM turns WHERE owner_id=$1 AND started_at IS NOT NULL AND created_at >= (SELECT since FROM day)) AS turns_today
`;

const number = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * The meter for one turn, or undefined when the read fails.
 *
 * The session is what a person thinks of as the conversation: a session's later turns carry the
 * earlier ones, so the last recorded request in it is the context size the next one starts from.
 */
export function createTurnMeter(pool: Rows, ownerId: string) {
  return async (
    turnId: string,
    sessionId: string,
    timeZone?: string,
  ): Promise<TurnMeter | undefined> => {
    const { rows } = await pool.query(meterQuery, [ownerId, sessionId, turnId, timeZone ?? null]);
    const row = rows[0];
    if (!row) return undefined;
    const wall = number(row.wall_seconds);
    return {
      tokensIn: number(row.tokens_in),
      tokensOut: number(row.tokens_out),
      wallSeconds: wall === null ? null : Math.round(wall * 10) / 10,
      callsToday: number(row.calls_today) ?? 0,
      turnsToday: number(row.turns_today) ?? 0,
    };
  };
}
