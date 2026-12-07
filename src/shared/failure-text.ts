/**
 * The sentence the owner sees when a turn ends without a reply. Without a reply the
 * owner's message has been consumed and dropped, so it has to be sent again; saying that
 * plainly is the difference between a reason and a next step.
 */
export const unansweredReplyNote =
  'The reply failed and your message was not answered. Send it again.';

/**
 * The failure text as the owner reads it: the reason, plus the note when no reply was
 * committed. A reason that is already empty yields the note alone, with no stray space.
 */
export function presentedFailureText(reason: string, replied: boolean): string {
  const text = reason.trim();
  if (replied) return text;
  return text ? `${text} ${unansweredReplyNote}` : unansweredReplyNote;
}
