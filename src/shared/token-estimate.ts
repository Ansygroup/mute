/**
 * How many tokens a request will cost, before it is sent.
 *
 * The library's estimate is `ceil(chars / 4)` for every message. That is a Latin-prose
 * number, and the error runs both ways. Measured 2026-12-30 with the tokeniser Mute ships
 * on its free tier (openai/gpt-oss-120b, the model `openai/gpt-oss-120b` in
 * src/server/free-tier/providers.ts), on the same twelve sentences written in English and
 * in Arabic:
 *
 *   English prose      4.84 chars/token   chars/4 over-counts by 21%
 *   Arabic prose       3.43 chars/token   chars/4 under-counts by 14%
 *   Arabic + tashkeel  1.54 chars/token   chars/4 under-counts by 61%
 *   TypeScript source  4.23 chars/token   chars/4 over-counts by 6%
 *
 * And the same Arabic passage through tokenisers of other models in the catalog:
 * qwen3 reads it at 2.88 chars/token (chars/4 under-counts by 28%) and the mistral BPE at
 * 1.10 (under-counts by 73%). No single constant covers that range, which is why this
 * module has two parts: a conservative per-script prior, and a per-model correction
 * learned from the counts the provider itself returns.
 *
 * The correction is the accurate number Mute already receives and throws away: every
 * response carries `usage.input` (plus cache reads and writes) for the exact request that
 * was just sent, and `requestCharacters` records that request's size. Pairing them is a
 * direct measurement of tokens per character for that model, and the pair is fed back
 * here so the next pre-flight estimate is corrected instead of guessed. The update is a
 * normalised least-mean-squares step on two features (Latin characters, other
 * characters), so it converges to the model's own rates and cannot be dragged out of its
 * clamps by one odd response.
 */

/** Characters per token for Latin script, digits, code and JSON: the old constant, kept. */
export const LATIN_CHARACTERS_PER_TOKEN = 4;

/**
 * Characters per token for every other script, as a prior.
 *
 * 1.4 is the conservative end of what was measured: Arabic reads at 3.4 chars/token on
 * the shipped tokeniser and 1.1 on the weakest one in the catalog, so the prior sits near
 * the weak end and the per-model correction moves it to the truth after the first
 * response. Under-counting is the failure that reaches the owner as a refusal, so the
 * prior errs towards over-counting.
 */
export const OTHER_CHARACTERS_PER_TOKEN = 1.4;

/** What a library-style estimate charges for an image, kept so the two agree on pictures. */
const ESTIMATED_IMAGE_CHARS = 4800;

/** Characters of each class in a piece of text. */
export interface CharacterCounts {
  latin: number;
  other: number;
}

/** Tokens per character, one rate per class. */
export interface TokenRates {
  latin: number;
  other: number;
}

export const priorRates: TokenRates = {
  latin: 1 / LATIN_CHARACTERS_PER_TOKEN,
  other: 1 / OTHER_CHARACTERS_PER_TOKEN,
};

/** No text is cheaper than this, and nothing the models in the catalog do is dearer. */
const rateBounds = { latin: [1 / 6, 1 / 1.5], other: [1 / 6, 1] } as const;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Count a string by script: ASCII is the cheap class, everything else is the dear one. */
export function countCharacters(text: string, into: CharacterCounts = { latin: 0, other: 0 }) {
  for (const character of text) {
    if (character.codePointAt(0)! < 128) into.latin += 1;
    else into.other += 1;
  }
  return into;
}

export function addCounts(a: CharacterCounts, b: CharacterCounts): CharacterCounts {
  return { latin: a.latin + b.latin, other: a.other + b.other };
}

/**
 * The characters one message puts in front of the model, by the same walk the library's
 * estimate uses, so a rate learned here applies to the same number it was learned on.
 */
export function messageCharacters(message: {
  role?: string;
  content?: unknown;
  sections?: unknown;
  toolsAdded?: unknown;
  summary?: unknown;
  command?: string;
  output?: string;
  excludeFromContext?: boolean;
}): CharacterCounts {
  const counts: CharacterCounts = { latin: 0, other: 0 };
  const addContent = (content: unknown) => {
    if (typeof content === 'string') return countCharacters(content, counts);
    if (!Array.isArray(content)) return counts;
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      const part = block as {
        type?: string;
        text?: string;
        thinking?: string;
        name?: string;
        arguments?: unknown;
      };
      if (part.type === 'text' && part.text) countCharacters(part.text, counts);
      else if (part.type === 'thinking' && part.thinking) countCharacters(part.thinking, counts);
      else if (part.type === 'toolCall') {
        countCharacters(part.name ?? '', counts);
        countCharacters(JSON.stringify(part.arguments ?? {}), counts);
      } else if (part.type === 'image') counts.latin += ESTIMATED_IMAGE_CHARS;
    }
    return counts;
  };
  switch (message.role) {
    case 'system': {
      addContent(message.content);
      if (message.sections && typeof message.sections === 'object')
        for (const section of Object.values(message.sections as Record<string, string>))
          if (section) countCharacters(section, counts);
      if (message.toolsAdded) countCharacters(JSON.stringify(message.toolsAdded), counts);
      return counts;
    }
    case 'bashExecution': {
      if (message.excludeFromContext) return counts;
      countCharacters(message.command ?? '', counts);
      countCharacters(message.output ?? '', counts);
      return counts;
    }
    case 'branchSummary':
    case 'compactionSummary':
      return countCharacters(String(message.summary ?? ''), counts);
    default:
      addContent(message.content);
      return counts;
  }
}

/** Tokens for a set of character counts at a set of rates. */
export function tokensFor(counts: CharacterCounts, rates: TokenRates) {
  return Math.ceil(counts.latin * rates.latin + counts.other * rates.other);
}

/** Characters and the tokens they cost, as one request reported them. */
export interface TokenObservation {
  characters: CharacterCounts;
  /** Prompt tokens the provider counted: input + cache reads + cache writes. */
  tokens: number;
}

/**
 * The per-model correction.
 *
 * Each model keeps its own two rates, because the tokeniser that reads the request belongs
 * to the model, not to Mute. A rate starts at the measured prior and moves towards what the
 * provider's own count says on every response. The step is normalised by the size of the
 * request's character vector, which makes it scale-free: a 200,000-character request and a
 * 200-character one move the rate by the same amount when they disagree by the same
 * proportion.
 */
export class TokenCalibration {
  private readonly rates = new Map<string, TokenRates>();
  private readonly step: number;
  private readonly keep: number;

  constructor(step = 0.35, keep = 500) {
    this.step = step;
    this.keep = keep;
  }

  /** The rates this model is currently estimated with. */
  ratesFor(model: string): TokenRates {
    return this.rates.get(model) ?? priorRates;
  }

  estimate(counts: CharacterCounts, model: string) {
    return tokensFor(counts, this.ratesFor(model));
  }

  /**
   * Learn from one response.
   *
   * A response that reports no prompt tokens (an error, an aborted stream) says nothing
   * about the tokeniser and is ignored rather than learned as zero.
   */
  observe(model: string, observation: TokenObservation) {
    const { latin, other } = observation.characters;
    const magnitude = latin * latin + other * other;
    if (!(magnitude > 0) || !(observation.tokens > 0) || !Number.isFinite(observation.tokens))
      return;
    const current = this.ratesFor(model);
    const predicted = latin * current.latin + other * current.other;
    // The provider's own count is the truth, but a stream that ended early can report a
    // partial count; a factor this far from the prediction is that, not a tokeniser.
    const factor = predicted > 0 ? observation.tokens / predicted : 0;
    if (factor > 4 || factor < 0.25) return;
    const error = observation.tokens - predicted;
    const next: TokenRates = {
      latin: clamp(
        current.latin + (this.step * error * latin) / magnitude,
        rateBounds.latin[0],
        rateBounds.latin[1],
      ),
      other: clamp(
        current.other + (this.step * error * other) / magnitude,
        rateBounds.other[0],
        rateBounds.other[1],
      ),
    };
    this.rates.delete(model);
    this.rates.set(model, next);
    while (this.rates.size > this.keep) {
      const oldest = this.rates.keys().next().value;
      if (oldest === undefined) break;
      this.rates.delete(oldest);
    }
  }

  /** How many models have been corrected. */
  get size() {
    return this.rates.size;
  }
}

/** The correction the process shares, keyed by provider and model. */
export const tokenCalibration = new TokenCalibration();

export function modelTokenKey(provider: string, model: string) {
  return `${provider}/${model}`;
}

/** The tokens a whole request will cost, by the model that is about to read it. */
export function estimateRequestTokens(
  context: { messages: Array<Parameters<typeof messageCharacters>[0]>; systemPrompt?: string },
  model: string,
  calibration: TokenCalibration = tokenCalibration,
) {
  let counts: CharacterCounts = { latin: 0, other: 0 };
  for (const message of context.messages) counts = addCounts(counts, messageCharacters(message));
  if (context.systemPrompt) counts = addCounts(counts, countCharacters(context.systemPrompt));
  return calibration.estimate(counts, model);
}

/** The tokens one message costs, by the model that is about to read it. */
export function estimateMessageTokens(
  message: Parameters<typeof messageCharacters>[0],
  model: string,
  calibration: TokenCalibration = tokenCalibration,
) {
  return calibration.estimate(messageCharacters(message), model);
}

/** The characters a whole request carries, for pairing with the provider's token count. */
export function requestCharacterCounts(context: {
  messages: Array<Parameters<typeof messageCharacters>[0]>;
  systemPrompt?: string;
}) {
  let counts: CharacterCounts = { latin: 0, other: 0 };
  for (const message of context.messages) counts = addCounts(counts, messageCharacters(message));
  if (context.systemPrompt) counts = addCounts(counts, countCharacters(context.systemPrompt));
  return counts;
}
