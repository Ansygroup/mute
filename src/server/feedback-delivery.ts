import type { FeedbackDelivery, FeedbackEnvelope } from '../ports/feedback.ts';
import type { FeedbackReceipt } from '../shared/feedback.ts';

/**
 * Local-only feedback delivery, written for Mute.
 *
 * This build has no feedback intake: nothing here reads configuration, opens a
 * connection, or hands a report to another service. Every submission and every
 * status lookup therefore answers with the same plain outcome — rejected, not
 * sent — so callers keep the report on the owner's computer and can say so
 * honestly. Turning sending on later means writing a new delivery behind the
 * FeedbackDelivery port and wiring it in composition; it cannot happen by
 * setting a variable or passing an option to this factory.
 */
function rejectedReceipt(submissionId: unknown): FeedbackReceipt {
  return {
    submissionId: typeof submissionId === 'string' ? submissionId : '',
    status: 'rejected',
  };
}

export function createFeedbackDelivery(): FeedbackDelivery {
  const delivery: FeedbackDelivery = {
    configured: false,
    recipient: null,
    submit: (envelope: FeedbackEnvelope) =>
      Promise.resolve(rejectedReceipt(envelope?.submissionId)),
    status: (submissionId: string) => Promise.resolve(rejectedReceipt(submissionId)),
  };
  return Object.freeze(delivery);
}
