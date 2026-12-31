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

/**
 * A provider that is out of allowance for the minute says so in its own words, with the
 * organisation, the model and the token counts. The owner cannot act on any of that: he needs to
 * know Mute is busy and that his message was not lost.
 */
const rateLimited =
  /(^|[^0-9])429([^0-9]|$)|rate_limit_exceeded|rate limit reached|too many requests|quota exceeded/i;

/**
 * A usage cap is not the per-minute allowance, and calling it one would be a false statement about
 * what happened: a monthly cap does not clear in a moment, and the owner has to change something.
 */
const usageCap = /monthly|daily|per day|usage limit|allowance (?:exhausted|reached)/i;

/**
 * A chain whose providers are all cooling answers 503 with a body that names its own code. That is
 * the same fact as a rate limit - Mute is busy this minute and nothing was lost - so it reads as
 * the busy line rather than as the provider's JSON. Any other 503 keeps its status and its reason:
 * a provider's own words are what make a failure diagnosable.
 */
const cooling = /"code"\s*:\s*"cooling"|\bcode:\s*cooling\b/i;

/**
 * The model alias in front of a reason is the transport talking, not Mute. The status and the
 * reason stay, because they are what makes a failure diagnosable.
 */
const transportPrefix = /^[a-z0-9][a-z0-9._-]*:\s*(?=\d{3}\b)/i;

export const toolRejectionLine =
  'The model tried to use a tool this request does not offer, so the reply stopped before it was written. Send the message again.';

/**
 * A connection whose own definition is incomplete fails inside the provider composer, and the
 * composer's sentence names its internals: "Provider compatible, model undefined: no \"api\"
 * specified." The owner cannot act on that, and on the free endpoint he cannot fix it himself, so
 * the turn says which connection is at fault and what he can do. The composer's words stay in the
 * log.
 */
const misconfiguredConnection = /no "api" specified|"baseUrl" is required/i;

export const misconfiguredConnectionLine =
  'The connection Mute used is not set up correctly, so the reply could not start. In Settings > Models, check it, or use your own key instead of the free endpoint.';

export const busyLine =
  'Every provider Mute can use is busy this minute. That clears on its own, so this is temporary, not a fault: send the message again in a minute.';

/**
 * The reason as the owner should read it: a plain line when the provider's words are internal.
 *
 * A rate limit that comes with advice is the exception. The advice is built from the provider's
 * numbers (a daily quota and its retry delay, a request longer than the plan's token limit) and it
 * tells the owner what to do, so it is kept whole. The busy line is for the rate limit that carries
 * nothing the owner can act on.
 */
/**
 * The busy line with the wait the provider itself gave, when that wait is short enough to
 * say out loud. "In a minute" is a guess; the failure record already holds the moment the
 * connection comes back, so the owner reads the number instead.
 */
/**
 * A provider that refuses its own model name is not busy, and the busy line's promise ("that clears
 * on its own, send it again in a minute") can be false for hours. Measured 2026-12-15: the same
 * keyless alias answered 200 in 252ms at 07:06 and was refused with `400 Invalid model or alias` at
 * 07:20 and 07:21. Measured again 2026-12-21: 200 at 03:14Z and 03:16Z, then the same 400 for both
 * published names at 04:11Z. The way past it is a connection of the owner's own, so the line says so.
 */
export const refusedModelLine =
  'The free model Mute was using was refused by the service that provides it. That is on their side, not yours, and it usually clears within the hour. To stop depending on it, add your own key in Settings > Models and Mute will use that instead.';

const modelRefused = /invalid model or alias|isn't on the classic api|model[ _-]?not[ _-]?found/i;

/** Whether every paused road was refused for its own model name rather than for being busy. */
export function everyRoadRefusedItsModel(reasons: readonly string[]): boolean {
  return reasons.length > 0 && reasons.every((reason) => modelRefused.test(reason));
}

export function busyLineFor(retryAt: number | undefined, now = Date.now()): string {
  if (retryAt === undefined) return busyLine;
  const seconds = Math.ceil((retryAt - now) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= 60) return busyLine;
  return `Every provider Mute can use is busy this minute. That clears on its own, so this is temporary, not a fault: send the message again in about ${seconds} second${seconds === 1 ? '' : 's'}.`;
}

export function humanFailureText(reason: string, advised = false): string {
  if (providerToolRejection.test(reason)) return toolRejectionLine;
  if (misconfiguredConnection.test(reason)) return misconfiguredConnectionLine;
  if (!advised && (rateLimited.test(reason) || cooling.test(reason)) && !usageCap.test(reason))
    return busyLine;
  // Nothing the owner can act on is left once the transport's prefix is gone.
  return reason.replace(transportPrefix, '');
}

/**
 * The paused providers as one log field: which one, and when it comes back. The owner never
 * reads this; it is what turns "no provider could serve" into a fact about a specific
 * connection and a specific minute.
 */
export function busyLogLine(
  paused: ReadonlyArray<{ provider: string; model: string; retryAt: number }>,
  now = Date.now(),
) {
  return paused
    .map(
      (item) =>
        `${item.provider}/${item.model} back in ${Math.max(1, Math.ceil((item.retryAt - now) / 1000))}s`,
    )
    .join('; ');
}

/**
 * The sentence the owner reads when the clock, not the work, ended the turn. It states the limit
 * the code runs with rather than a number of its own: the caller passes the wall clock it actually
 * enforces, so the sentence and the limit cannot drift apart.
 */
export function runtimeLimitText(limitMs: number): string {
  const minutes = Math.max(1, Math.round(limitMs / 60_000));
  return `This turn reached its ${minutes}-minute runtime limit and was stopped.`;
}

/**
 * What a stop reason recorded on the row says to the owner, or undefined when the row carries no
 * reason this code knows. The lease sweep settles a turn whose body never noticed the abort, and
 * this is how it says why that turn stopped instead of calling every one of them interrupted.
 */
export function stopReasonText(
  stopReason: string | null | undefined,
  limitMs: number,
): string | undefined {
  return stopReason === 'runtime_limit' ? runtimeLimitText(limitMs) : undefined;
}

/**
 * The same fact for a scheduled run's notice, where the person reads about the run in the third
 * person. It is built from the same limit for the same reason: a notice that states a different
 * number from the row is two stories about one event.
 */
export function runtimeLimitNotice(limitMs: number): string {
  const minutes = Math.max(1, Math.round(limitMs / 60_000));
  return `It reached its ${minutes}-minute runtime limit and was stopped.`;
}

/**
 * What the notice says about a run whose row recorded a reason, or undefined when the row recorded
 * none. A run the clock stopped is not one that stopped partway because Mute was closed, and the
 * notice is the one place a scheduled run talks to the person, so it is chosen from the reason the
 * row carries rather than from the path that settled it.
 */
export function stopNoticeReason(
  stopReason: string | null | undefined,
  limitMs: number,
): string | undefined {
  return stopReason === 'runtime_limit' ? runtimeLimitNotice(limitMs) : undefined;
}

/**
 * What an interrupted turn says about the action it may have taken outside Mute.
 *
 * Three states, because a boolean could not tell them apart and the middle one is where the old
 * sentence lied: an approval the owner resolved as run reached the reassuring form and told them
 * nothing had been sent. `ran` names what ran and what came back, and says plainly when no result
 * was recorded, because a sentence that needs a note to exist is wrong exactly when it is missing.
 */
export type OutsideAction = 'none' | 'ran' | 'unknown';
export type OutsideDone = { action?: string; outcome?: string | null; note?: string | null };

export function interruptedOutside(action: OutsideAction, done?: OutsideDone | null) {
  if (action === 'ran') {
    const what = done?.action ? `${done.action} ran` : 'An action ran';
    return done?.note
      ? `${what} outside Mute before this stopped: ${done.note}. Check it before you ask me to continue.`
      : `${what} outside Mute before this stopped, and I do not have what it returned. Check it before you ask me to continue.`;
  }
  if (action === 'unknown')
    return 'Something I started outside Mute may not have finished, so check it before you ask me to continue.';
  return 'Nothing was sent, submitted or deleted since your last message. Reply to continue.';
}
