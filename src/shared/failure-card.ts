/*
 * What the owner reads when a turn fails.
 *
 * One sentence for every failure is a sentence that tells him nothing: a wrong key, a local model
 * that never started and a model that answered badly all read the same, and the card ended by
 * pointing at Settings, which is the remedy for exactly one of them. The recorded failure already
 * says which it was, so the card is chosen by cause, and the raw string moves behind a disclosure
 * where it belongs: it is what a report needs and it is not what a person reads first.
 *
 * Three rules hold for every lead: no provider name, no model id, no port, path or process text;
 * at most one action, and only where a setting is the remedy; and never a wait or a cause the
 * failure did not name.
 */
import {
  describeModelFailure,
  modelQuotaFailure,
  requestTooLong,
  type ModelFailureSummary,
} from './model-quota.ts';

export type FailureCause =
  | 'auth'
  | 'local-model'
  | 'quota'
  | 'too-large'
  | 'provider'
  | 'answer'
  | 'unknown';

export interface FailureAction {
  /** The button's own words, short enough for one line. */
  label: string;
  /** Which settings page fixes it; the app maps this to its route. */
  page: 'models';
}

export interface FailureCard {
  cause: FailureCause;
  /** What the person reads first, in their own terms. */
  lead: string;
  /** The one thing they can do here, when a setting is the remedy. */
  action?: FailureAction;
  /** The recorded failure exactly as it was logged, for a report. Shown behind a disclosure. */
  details: string;
}

export interface FailureInput {
  name?: string | null;
  error?: string | null;
  status?: number | null;
}

/** A local road that could not be reached or could not be started. */
const localFailure =
  /\bspawn\b|\bEACCES\b|\bENOENT\b|\bENOTDIR\b|\bdocker\b|command stream failed|not running|localhost.*ECONNREFUSED|ECONNREFUSED.*(?:127\.0\.0\.1|localhost)/i;
const authFailure =
  /invalid[ _-]?api[ _-]?key|incorrect[ _-]?api[ _-]?key|unauthori[sz]ed|forbidden|authentication failed|no api key|api key (?:is )?(?:missing|not set)/i;
const providerFailure =
  /\btimed? ?out\b|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|network|socket hang up|bad gateway|service unavailable|gateway timeout/i;
const answerFailure =
  /empty (?:response|answer|reply)|no usable answer|refus(?:ed|al)|cut off|stopped without|returned nothing/i;

/** The wait a provider named, said plainly; nothing here invents one. */
function waitFor(ms: number) {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.ceil(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/**
 * A plan limit in two sentences at most: the title says which limit, and the second sentence is
 * the one thing to do about it. The provider's own phrasing ("rejected this request due to rate or
 * quota limits") restates the title in its language, which is what this card exists to stop.
 */
function quotaLead(failure: ModelFailureSummary, retryAfterMs?: number) {
  switch (failure.kind) {
    case 'credits_depleted':
      return 'This account is out of prepayment credits. Add credits with the provider or choose another model.';
    case 'zero_quota':
      return 'This account has no quota for this model. Check its access with the provider or choose another model.';
    case 'daily_quota':
      return retryAfterMs
        ? `Daily quota reached. Wait ${waitFor(retryAfterMs)}, or choose another model.`
        : 'Daily quota reached. Check the limit with the provider or choose another model.';
    case 'tpm_limit':
      return 'This request is over the plan’s tokens-per-minute limit. Send a shorter message or choose another model.';
    case 'rate_limit':
      // The shared reader groups a spent quota with a rate limit. A quota does not clear in a
      // moment, so that one gets the quota sentence and no wait.
      return /insufficient_quota|quota\s+(?:exceeded|exhausted)|(?:exceeded|exhausted)\s+(?:your\s+)?(?:current\s+)?quota/i.test(
        failure.details,
      )
        ? 'This account is out of quota for this model. Check it with the provider or choose another model.'
        : 'Rate limit reached. Wait a moment, or choose another model.';
  }
}

const openSettings: FailureAction = { label: 'Open model settings', page: 'models' };

/**
 * The card for one failure. The input is the recorded failure, or just its text when that is all
 * the caller holds.
 */
export function failureCard(input: FailureInput | string): FailureCard {
  const details = (typeof input === 'string' ? input : (input.error ?? '')).trim();
  const status = typeof input === 'string' ? undefined : (input.status ?? undefined);
  const card = (cause: FailureCause, lead: string, action?: FailureAction): FailureCard => ({
    cause,
    lead,
    ...(action ? { action } : {}),
    details,
  });

  // A spawn failure carries no status and may mention a permission, so it is read before auth.
  if (localFailure.test(details))
    return card(
      'local-model',
      "The local model didn't start, so nothing could answer.",
      openSettings,
    );
  if (status === 401 || status === 403 || authFailure.test(details))
    return card('auth', "The model couldn't sign in with the key on this machine.", openSettings);

  // describeModelFailure reads every plan limit: credits gone, no quota, a daily cap and a plain
  // rate limit. modelQuotaFailure alone misses the rate limit, which then read as "something went
  // wrong" here, the same silence in a different shape.
  const quota = describeModelFailure(details);
  if (quota) return card('quota', quotaLead(quota, modelQuotaFailure(details)?.retryAfterMs), openSettings);

  if (status === 413 || requestTooLong(details))
    return card('too-large', 'This message was too long for the model that answered.');

  if ((status !== undefined && status >= 500) || providerFailure.test(details))
    return card('provider', "The model's provider didn't answer.");

  if (answerFailure.test(details))
    return card('answer', 'The model stopped without a usable answer.');

  return card('unknown', "That didn't go through.");
}
