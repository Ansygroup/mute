import type { Hear } from './hear';

/* Consent at the approval card, as one decision with one source.

   The card said "Hold the circle and say yes" and "Let go, or say nothing, and nothing sends",
   and the code behind it was a 900ms press timer that approved whether or not the owner made a
   sound. An approval taken from someone who was told he had not given one is worse than a missing
   feature, so the decision moved here: a released hold means what the microphone heard, and a build
   that cannot hear says so instead of pretending to listen.

   The pure parts are exported so the decision can be tested without a microphone. */

/** Words that are a yes, in the two languages the frame is written for. */
const affirmative =
  /(^|[\s.,!?])(yes|yeah|yep|ok|okay|sure|confirm|confirmed|approve|approved|go ahead|do it)([\s.,!?]|$)|(أيوه|ايوه|أيوة|ايوة|نعم|تمام|موافق|موافقة|أكد|اكد|اتفضل|اتفضلي|ماشي)/iu;

/** A refusal wins over a yes in the same breath: "no, do not do it" is a no. */
const refusal =
  /(^|[\s.,!?])(no|not|nope|never|stop|don't|do not|cancel|wait)([\s.,!?]|$)|(لا|مش|بلاش|استنى|إلغاء)/iu;

/**
 * A question is not a yes. "sure?", "ok?" and "are you ok" all contain a word that is a yes on its
 * own, and taking any of them as consent is the defect this file exists to remove: an approval
 * taken from someone who was told he had not given one.
 *
 * The word list is question openers only. Bare auxiliaries were here first and withheld a real yes:
 * "do it", "yes, do it", "ok, I can do that" and "yes, that will work" are answers, not questions.
 * A guard that withholds a yes is the same defect from the other side.
 */
const question =
  /[?؟]|(^|[\s.,!?])(are|should|could|would|did|does|what|why|how|when|where|who)([\s.,!?]|$)|(هل|إيه|ايه|ماذا|لماذا|ليش|كيف|امتى|إمتى|فين|أين|اين)/iu;

export function isAffirmative(heard: string) {
  if (refusal.test(heard)) return false;
  if (question.test(heard)) return false;
  return affirmative.test(heard);
}

/**
 * What a released hold means.
 *
 * `pressed` is the build that cannot hear: the press is the whole gesture, the card says so, and
 * the owner is told the hold is the yes rather than told to speak into a microphone nobody opened.
 */
export type AskConsent = 'pressed' | 'said-yes' | 'silent' | 'said-other';

export function consentFrom({
  heard,
  listening,
}: {
  /** Every line the microphone landed while the circle was held. */
  heard: string[];
  /** False only when this build has said it cannot hear. Unknown counts as hearing. */
  listening: boolean;
}): AskConsent {
  if (!listening) return 'pressed';
  const said = heard.join(' ').trim();
  if (!said) return 'silent';
  return isAffirmative(said) ? 'said-yes' : 'said-other';
}

/** Only these two send. Silence and a heard no are both a no, and a no is never a loss. */
export function approvedBy(consent: AskConsent) {
  return consent === 'pressed' || consent === 'said-yes';
}

/** The two sentences under the circle. They must be the same fact as the behaviour above. */
export function askCopy(listening: boolean) {
  return listening
    ? {
        hold: 'Hold the circle and say yes',
        safe: 'Let go without a yes, and nothing sends.',
      }
    : {
        hold: 'Hold the circle to confirm',
        safe: 'Let go and nothing sends. This build cannot hear, so the hold is the yes.',
      };
}

/**
 * What a released hold decided.
 *
 * `stop()` waits for the last transcription window on purpose, so the final line lands while it is
 * awaited. The decision therefore reads the array after the await: reading it first, or copying it,
 * loses the spoken yes of every hold shorter than one window, which is most of them.
 */
export async function releaseHold({
  hear,
  listening,
  heard,
}: {
  hear?: Hear;
  listening: boolean;
  /** The array the microphone pushes into. Read after stop(), never copied before it. */
  heard: string[];
}): Promise<{ consent: AskConsent; failure: unknown }> {
  const failure = await hear?.stop().then(
    () => undefined,
    (error: unknown) => error,
  );
  return { consent: consentFrom({ heard, listening }), failure };
}
