/*
 * The marker a conversation carries when the middle of it stops being carried.
 *
 * A window that keeps only the newest messages (or an anchor plus the newest) drops the messages
 * between them. The model is told where the hole is by a system row in the request; the person is
 * told here, once, at the boundary, because a conversation that quietly stops carrying its middle
 * is worse than one that is slow. A row rather than a transient line: it has to still be there
 * when the person scrolls back to the point where it started.
 */

export const contextGapStream = 'context-gap';

/**
 * What the person reads. The three true things: not lost, not read, starts here.
 *
 * Written for the language the conversation is in, because this is a sentence a person reads at the
 * moment they are most likely to be confused, and an English sentence in an Arabic conversation is
 * the worst place to make them work it out. The Arabic is not a word-for-word translation: it says
 * the same three things the way a person would explain them.
 */
export const contextGapMessages = {
  en: 'Earlier messages are out of context now. Mute still has them in the conversation, it just cannot see them when it answers.',
  ar: 'الرسائل القديمة خرجت من السياق دلوقتي. Mute لسه معاه المحادثة كلها، بس مش شايفها وهو بيرد.',
} as const;

export function contextGapMessage(language: string | undefined) {
  return language === 'Arabic' ? contextGapMessages.ar : contextGapMessages.en;
}

export function contextGapStreamId(turnId: string) {
  return `${contextGapStream}:${turnId}`;
}

export function isContextGap(streamId: string | null | undefined) {
  return typeof streamId === 'string' && streamId.startsWith(`${contextGapStream}:`);
}

/**
 * Whether this turn is the one that tells the person.
 *
 * The first turn the person is part of, on the surface that can show it: a background or scheduled
 * turn that starts the trim says nothing, and the next turn they are in posts the marker. A
 * conversation that fits never trims, so it never gets one, however long it runs.
 */
export function postsContextGap(input: {
  trimmed: boolean;
  channel: string;
  background: boolean;
  alreadyNoticed: boolean;
}) {
  return input.trimmed && input.channel === 'web' && !input.background && !input.alreadyNoticed;
}

/** The row a session can insert, and the once-per-thread stamp, as one statement. */
export const contextGapInsertSql = `WITH stamped AS (
  UPDATE threads SET trimmed_noticed_at = now()
  WHERE id = $1 AND trimmed_noticed_at IS NULL RETURNING id
)
INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text,stream_id,created_at)
SELECT $2,$3,$4,$5,'assistant',$6,$7,clock_timestamp() FROM stamped
RETURNING id`;
