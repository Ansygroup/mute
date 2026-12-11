import type { FeedbackDelivery } from '../ports/feedback.ts';
import { createN8nFeedback } from '../providers/webhooks/feedback.ts';

/**
 * Bug reports never leave the machine in this build.
 *
 * The intake address is not read at all, so no environment variable can turn sending on: an
 * address set by mistake, or inherited from a template, would otherwise start posting a report
 * that carries the owner's activity to a server he never chose. The card says sending is not
 * enabled, and the report stays on his computer. The n8n intake stays wired below only so the
 * receipt format is still validated by its own tests; nothing reaches it from here.
 */
export function createFeedbackDelivery(): FeedbackDelivery {
  return createN8nFeedback({ enabled: false });
}
