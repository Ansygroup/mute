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

/**
 * A provider can refuse a turn because the model called a tool the request does not
 * offer, and it says so in its own words: "Tool call validation failed: attempted to
 * call tool 'json' which was not in request.tools", with an HTTP status appended by the
 * transport. That sentence reached the owner as the reply and means nothing to him, so
 * the turn says what happened instead, and the provider's own words stay in the log.
 */
const providerToolRejection =
  /tool call validation failed|which was not in request\.tools|tool_use_failed/i;

export const toolRejectionLine = {
  en: 'The model tried to use a tool this request does not offer, so the reply stopped before it was written. Send the message again.',
  ar: 'الموديل حاول يستخدم أداة مش متاحة في الطلب ده، فالرد وقف قبل ما يتكتب. ابعتها تاني.',
};

/** The reason as the owner should read it: a plain line when the provider's words are internal. */
export function humanFailureText(reason: string, arabic = false): string {
  if (providerToolRejection.test(reason))
    return arabic ? toolRejectionLine.ar : toolRejectionLine.en;
  return reason;
}
