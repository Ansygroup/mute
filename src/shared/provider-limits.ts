/**
 * Per-minute input ceilings for providers that publish or enforce one.
 *
 * A context window says how much a model can hold. A tokens-per-minute ceiling says how
 * much the provider will accept in one request right now. A request above the ceiling is
 * refused before the model sees it, so the chain must skip that provider instead of
 * spending a call on a 413.
 *
 * Only ceilings with a source are listed. An absent entry means unknown, never unlimited:
 * the chain keeps its previous behaviour rather than inventing a number.
 */
const ceilings: Record<string, number> = {
  // Measured 2026-12-07: Groq refused a 12,913-token request with
  // "413 rate_limit_exceeded; type: tokens; ... input tokens per minute (ITPM): Limit 7000".
  'groq/qwen/qwen3.8-27b': 7_000,
  // Measured 2026-12-07 against the live endpoint: 8,000 characters of prompt returned 200,
  // 30,000 and 60,000 returned "413 PAYLOAD_TOO_LARGE ... the free Classic API: 16,000
  // characters max (about 4,000 tokens), counting messages and tools". Every Pollinations
  // model shares that ceiling, so it is keyed by provider.
  'pollinations/*': 4_000,
};

export function providerTokenCeiling(provider: string, modelId: string): number | undefined {
  return ceilings[`${provider}/${modelId}`] ?? ceilings[`${provider}/*`];
}
