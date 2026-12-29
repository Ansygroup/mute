// A reply the owner's channel never received. The app shows every assistant message the same
// Way, so without this the owner reads a reply as delivered when it is still waiting, may have
// Arrived, or never left at all: three different facts, and only one of them is good news.

export type UndeliveredState = 'pending' | 'uncertain' | 'blocked';

export interface UndeliveredReply {
  messageId: string;
  threadId: string | null;
  state: UndeliveredState;
  reason: string | null;
  excerpt: string;
}

export interface OutboxDeliveryRow {
  message_id: string;
  thread_id: string | null;
  state: string;
  reason: string | null;
  text: string;
}

// A blocked row is a reply that will never be sent. The other blocked reasons are the message
// Being replaced or its thread moving, which is not a failure the owner has to act on.
const blockedReasons: ReadonlySet<string> = new Set([
  'reply_window_closed',
  'presentation_unavailable',
]);

/** The reply in the owner's own words, short enough to recognise in a list. */
export function replyExcerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 90 ? `${flat.slice(0, 89)}…` : flat;
}

export function undeliveredReplies(rows: readonly OutboxDeliveryRow[]): UndeliveredReply[] {
  const replies: UndeliveredReply[] = [];
  for (const row of rows) {
    const state: UndeliveredState | null =
      row.state === 'uncertain' || row.state === 'pending'
        ? row.state
        : row.state === 'blocked' && row.reason !== null && blockedReasons.has(row.reason)
          ? 'blocked'
          : null;
    if (state === null) continue;
    replies.push({
      messageId: row.message_id,
      threadId: row.thread_id,
      state,
      reason: row.reason,
      excerpt: replyExcerpt(row.text),
    });
  }
  return replies;
}

/**
 * What the owner reads. An unconfirmed send and a send that has not happened are different
 * Facts: the first may already be in their chat, the second certainly is not.
 */
export function undeliveredLine(reply: UndeliveredReply): string {
  if (reply.state === 'uncertain')
    return 'Delivery not confirmed: this may already be in your chat. Check before resending.';
  if (reply.state === 'pending') return 'Not sent yet. Mute will try again.';
  if (reply.reason === 'reply_window_closed')
    return 'Not sent: that channel only accepts replies for a while after your last message.';
  return 'Not sent: this reply could not be delivered on that channel.';
}
