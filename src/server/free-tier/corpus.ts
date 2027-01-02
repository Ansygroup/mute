/**
 * The teacher corpus: what a provider was asked, what it answered, and whether that answer may be
 * used to train anything.
 *
 * The licence is the load-bearing field. The Zero lane read the terms provider by provider and the
 * answer differs: Gemini and Cloudflare forbid training a model on their output, OpenRouter passes
 * the decision to whoever serves the model, Pollinations says nothing, Groq's terms make the output
 * the customer's, and a model running on this machine is the owner's own. Recording an answer
 * without that flag poisons the corpus invisibly - the first fine-tune would bake it in and nothing
 * downstream could tell.
 *
 * So a record is always written with its licence, a provider that is not in the table is 'unknown',
 * and only 'allowed' is trainable. 'unknown' is not a synonym for 'silent': silent means the terms
 * were read and say nothing, unknown means nobody has read them yet.
 *
 * The table below is the short form of docs/zero-teacher-corpus.md, kept here so the recorder can
 * never run without an answer. When that document lands, this table is replaced by it rather than
 * re-derived, and the test that pins 'unknown' for an unlisted provider is what keeps the two
 * honest.
 */
export type Licence = 'allowed' | 'forbidden' | 'silent' | 'unknown';

export interface CorpusRecord {
  /** When the turn happened, ISO 8601. */
  at: string;
  provider: string;
  model: string;
  /** The prompt as it was sent, not as the owner typed it. */
  prompt: string;
  /** The answer as it came back, before any repair. */
  answer: string;
  /** What the road actually did: answered, empty, reasoning only, or an error. */
  outcome: 'answered' | 'empty' | 'reasoning-only' | 'error';
  licence: Licence;
}

const LICENCES: Record<string, Licence> = {
  gemini: 'forbidden',
  cloudflare: 'forbidden',
  openrouter: 'silent',
  pollinations: 'silent',
  groq: 'allowed',
  'groq-20b': 'allowed',
  'local-model': 'allowed',
};

/** The licence for a provider's output. An unlisted provider is unknown, never allowed. */
export function licenceOf(provider: string): Licence {
  return LICENCES[provider] ?? 'unknown';
}

/** Only output whose terms allow it may train a model. */
export function trainable(licence: Licence): boolean {
  return licence === 'allowed';
}

/** One record, as a line of the readable file. Plain JSON so it can be read without this code. */
export function corpusLine(record: CorpusRecord): string {
  return `${JSON.stringify(record)}\n`;
}
