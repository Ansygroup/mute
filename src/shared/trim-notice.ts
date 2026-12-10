/**
 * The one line the owner reads when a turn dropped older messages to stay inside the
 * connection's limit. A starved trim could not leave half the request budget for the
 * conversation, so the reply is written from much less context than the connection
 * carries; saying that is the difference between a shorter answer and a wrong one.
 */
const trimmedLine = {
  ar: '\u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0629 \u0637\u0627\u0644\u062a\u060c \u0641\u0634\u064a\u0644\u062a \u0623\u0642\u062f\u0645 \u062c\u0632\u0621 \u0648\u0643\u0645\u0651\u0644\u062a \u0628\u0627\u0644\u0628\u0627\u0642\u064a.',
  en: 'The conversation got long, so I dropped the oldest part and continued with the rest.',
};

const starvedLine = {
  ar: '\u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0629 \u0623\u0637\u0648\u0644 \u0645\u0646 \u062d\u062f \u0627\u0644\u0627\u062a\u0635\u0627\u0644\u060c \u0641\u0634\u064a\u0644\u062a \u062c\u0632\u0621 \u0643\u0628\u064a\u0631 \u0645\u0646\u0647\u0627. \u0627\u0644\u0631\u062f \u062f\u0647 \u0645\u0645\u0643\u0646 \u064a\u0643\u0648\u0646 \u0646\u0627\u0642\u0635 \u0633\u064a\u0627\u0642 \u0642\u062f\u064a\u0645.',
  en: 'The conversation is longer than this connection can carry, so I dropped a large part of it. This reply may be missing older context.',
};

/** The line for the owner's language, saying the trim left too little context when it did. */
export function trimNotice(language: string, starved: boolean): string {
  const lines = starved ? starvedLine : trimmedLine;
  return language === 'ar' ? lines.ar : lines.en;
}
