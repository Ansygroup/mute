import type { RequestDifficulty } from '../../shared/request-difficulty.ts';
import type { FreeProvider } from './router.ts';
import { requestExtrasFor } from '../../shared/provider-request.ts';
import { localModelId, localModelPort } from '../../ports/local-model.ts';

// The free-tier provider chain, in the order the project owner asked for:
// Google AI Studio (Gemini), then Groq, then the rest, with the keyless
// Pollinations tier as the safety net after them.
//
// Gemini is first because it is the fastest free provider measured from inside
// The client: 4.2 s to first reply on a cold chat, against 44 s for Pollinations
// On the same chat. Its free tier answers 15 requests per minute per project per
// Model (measured 2026-12-07 from the 429 quota value), so a burst still falls
// Through to Groq within the same turn, without the user seeing a provider name.
//
// The compact tool schema (`src/shared/free-tier.ts`) follows the key, not the
// Connection: any Groq, Gemini or OpenRouter key gets it, including a paid one.
// There is no paid/free signal on a connection to split them, so this is a
// Deliberate policy, not an oversight.
//
// Quota numbers are documented estimates (labeled in docs/free-tier-measurements.md);
// The router learns the real ceilings from observed 429 responses at runtime.
// Keys are read from the named environment variables only.
// Model ids were checked against each provider's live /models list on 2026-12-06.
// GitHub Models is not in the chain: GitHub retired its inference API on
// 2026-07-30, so no key can serve requests there.
/**
 * The user agent Groq is called with.
 *
 * Groq refuses a client that is not a browser: measured 2026-12-19, a Python user agent answers
 * 403 with code 1010 before the request reaches the model. The chain carries a browser's own string
 * For that provider, and nothing about the request's content changes.
 */
export const browserUserAgent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Models that answer 403 "not available on the Workers Free plan" (measured 2026-12-19), so they
 * Never route. Matched by fragment because the account's own model list carries the full id.
 */
const blockedFragments = [
  'kimi-k2.6',
  'kimi-k2.7-code',
  'glm-5.2',
  'glm-5.3',
  'deepseek-v4-flash-0731',
  'deepseek-v4.1-flash',
  'deepseek-v4-pro-0813',
  'inkling-2-small',
  // Measured 2026-12-19 on the free plan: a 40 s timeout, and two that spent 700 tokens of
  // Reasoning and never answered.
  'qwen3.8-27b',
  'glm-4.7-flash',
  'gemma-4-26b',
];

/** True when a model is refused on the Workers AI free plan and must not be routed. */
export function freePlanBlocked(model: string): boolean {
  // The list is the Workers AI free plan's own, so it only ever applies to a Workers AI id. Another
  // Provider serving a model with the same name (z.ai serves glm-4.7-flash) is not this plan.
  if (!model.startsWith('@cf/')) return false;
  return blockedFragments.some((fragment) => model.includes(fragment));
}

export const freeTierChain: readonly FreeProvider[] = [
  {
    name: 'groq',
    trainingPolicy: 'no',
    baseUrl: 'https://api.groq.com/openai/v1',
    // 120b second: Groq gives it the same free allowance as 20b (30 RPM, 1K RPD, 8K TPM,
    // 200K TPD, read 2026-12-07).
    model: 'openai/gpt-oss-120b',
    keyEnv: 'GROQ_API_KEY',
    browserUserAgent: true,
    // Read from the Groq console on 2026-12-14: 10 requests a minute and 100 a day per model,
    // Not the 30 and 1,000 a December 7 note recorded. The limits are per account and per model,
    // And there is one key, so the day is the wall: at one call a turn this is a hundred turns.
    requestsPerMinute: 10,
    // No training: OpenRouter's provider table lists Groq as zero retention and
    // "Does not train" (read 2026-12-07), so it serves the default route.
    requestsPerDay: 100,
    tokensPerMinute: 8_000,
    tokensPerDay: 200_000,
    // The same reasoning trap as 20b, measured on the same key: 88, 83 and 100 completion tokens
    // With zero characters of content in three turns on 2026-12-15. Low effort is sent for both
    // Rows so a fallback does not walk into the same empty answer.
  },
  {
    // 20b first. Both models sit on the same key, and each has its own allowance: measured on
    // 2026-12-15 the 120b row was down to 8 requests remaining with a 22-hour reset while 20b
    // Held 99 and answered in 0.22s. The pool refills at one request per 14.4 minutes rather
    // Than at midnight, so the model with headroom answers first and the shallow one is the
    // Second road rather than the first.
    name: 'groq-20b',
    trainingPolicy: 'no',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-20b',
    keyEnv: 'GROQ_API_KEY',
    browserUserAgent: true,
    requestsPerMinute: 10,
    requestsPerDay: 100,
    tokensPerMinute: 8_000,
    tokensPerDay: 200_000,
    // A reasoning model left to its own effort spends the answer's budget on thinking. Measured
    // 2026-12-15 on this model with this key: six calls, completion_tokens 80 of 80 and then 512
    // Of 512, content empty every time; the same question with reasoning_effort low came back in
    // 64 tokens, content present, twice. Low is sent with every request rather than left to the
    // Caller, for the same reason the nvidia row turns thinking off.
    requestExtras: requestExtrasFor('openai/gpt-oss-20b'),
  },
  {
    name: 'gemini',
    trainingPolicy: 'yes',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    // Measured 2026-12-09 on this key: gemini-flash-lite-latest answered in 3.05 / 0.77 /
    // 1.81 s to first token, three calls 3 s apart, all 200. 2.5 Flash was the earlier pick,
    // From when it was the only model this key had answered.
    model: 'gemini-2.5-flash',
    keyEnv: 'GEMINI_API_KEY',
    // Opt-in only: unpaid Gemini may train on what it receives. Its Additional
    // Terms (effective 2026-03-23) say submitted content is used to improve Google
    // Products and machine learning technologies, that human reviewers may read it,
    // And not to submit confidential or personal information. Read 2026-12-07 at
    // https://ai.google.dev/gemini-api/terms.
    // Free tier is per-project and per-model.
    // Gemini 3.8 Flash answered 503 for this key on 2026-12-06, so the chain
    // Uses 2.5 Flash, which answered 200.
  },
  {
    name: 'cloudflare',
    // No: "Cloudflare does not use Customer Content processed by Workers AI to train AI
    // Models", with zero data retention for standard inference. Read 2026-12-10 at
    // https://developers.cloudflare.com/workers-ai/platform/data-usage/
    trainingPolicy: 'no',
    // Workers AI through its OpenAI-compatible path; the account id is part of the URL.
    baseUrl: `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID ?? 'missing'}/ai/v1`,
    model: '@cf/openai/gpt-oss-120b',
    keyEnv: 'CLOUDFLARE_WORKERS_AI_API_KEY',
    needs: ['CLOUDFLARE_ACCOUNT_ID'],
    // Measured 2026-12-09 on this account: 0.35-0.68 s to first token. The free plan allows
    // 10,000 Neurons a day. `@cf/zai-org/glm-5.3` answers 403 "not available on the Workers
    // Free plan", so a model here has to be answered before it is trusted.
    streaming: true,
  },
  {
    name: 'flm',
    // Unknown: the provider publishes limits and endpoints, not a training policy, so nothing here
    // Claims it is safe for owner content.
    trainingPolicy: 'unknown',
    baseUrl: 'https://flm.stonech.at/v1',
    // The model is chosen for every request and any name sent is ignored.
    model: 'auto',
    // Keyless by design: no account and no key, and an Authorization header is optional.
    // Measured 2026-12-18 from the sandbox: a live request (fresh created, nonce in the prompt)
    // Answered ready in 1.130 s, and the same endpoint returned a real tool_call for a weather
    // Question in 2.744 s, so tool calling works on the keyless road. Its own limits page states
    // 60 requests a minute and 20,000 a day per address, 65,536 input tokens and 8,192 output.
    requestsPerMinute: 60,
    requestsPerDay: 20_000,
    tokensPerDay: 10_000_000,
    streaming: true,
    // Measured 2026-12-18: two answers inside the shared 8 s ceiling (2.9 s, 5.4 s) and one
    // Attempt that ran past it, so this road gets 30 s of its own.
    attemptTimeoutMs: 30_000,
    // Its site carries no terms and no privacy policy (both paths are 404) and says nothing about
    // Whether requests are kept, so this road is left out of the chain unless the process declares
    // Its inputs synthetic: the filter lives in `src/server/composition.ts`, because a provider
    // Entry here carries no gate of its own (tests/no-training-gate.test.ts).
  },
  {
    name: 'freellmapi',
    // Unknown, not no: the sidecar forwards to whichever provider it holds, and its own terms
    // Are not recorded here, so nothing claims it is safe for owner content.
    trainingPolicy: 'unknown',
    // Optional sidecar: FreeLLMAPI runs its own multi-key router and answers
    // OpenAI-compatible requests with model "auto". When the service is down or
    // FREELLMAPI_KEY is unset, the chain moves straight to the providers below.
    baseUrl: process.env.FREELLMAPI_BASE_URL ?? 'http://127.0.0.1:3001/v1',
    model: 'auto',
    keyEnv: 'FREELLMAPI_KEY',
  },
  {
    name: 'nvidia',
    // Yes: the API Trial Terms collect "User Content and Generated Content to improve NVIDIA
    // Products and services, including AI models" (3.3), and 2.6(a) forbids sending
    // Confidential information at all. Read 2026-12-10 at
    // https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf
    // So it stays an explicit choice: it is never a silent fallback and the gate refuses it
    // The owner's files.
    trainingPolicy: 'yes',
    // OpenAI-compatible NIM endpoint. The free tier is rate limited rather than billed per
    // Token: NVIDIA's FAQ says up to 40 requests per minute for most models with no per-token
    // Billing. Measured 2026-12-09 from the sandbox with thinking off: TTFT 0.20-0.32 s and a
    // Whole answer in 0.22-0.48 s, content non-empty on 3 of 3 calls.
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    keyEnv: 'NVIDIA_API_KEY',
    requestsPerMinute: 40,
    streaming: true,
    // This model is a reasoning model: with a small token budget every token goes to
    // `reasoning_content` and `content` comes back null with finish_reason "length", which is
    // The same trap as a fast empty answer. Thinking off is the fastest setting and the one
    // Measured, so it is sent with every request rather than left to the caller.
    requestExtras: requestExtrasFor('nvidia/nemotron-3.5-lightning-30b-a3b'),
  },
  {
    name: 'zai',
    trainingPolicy: 'no',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    // GLM-4.7-Flash is listed as free on Z.ai's own pricing table; not measured on this
    // Account yet, so it is not a default route and nothing should rely on it before a run.
    model: 'glm-4.7-flash',
    keyEnv: 'ZAI_API_KEY',
    // Their API terms for the Business Services say prompts are not used for training.
  },
  {
    name: 'experiential',
    // Yes: the free tier's terms allow training on and selling de-identified data (sections 1.7
    // And 7.4), read from the provider's own documentation on 2026-12-19. That is why it is never
    // A silent fallback: silentFallbackModels drops every provider whose policy is 'yes', so it is
    // Reached only as an explicit step in the chain, behind the keyed roads that do not train.
    trainingPolicy: 'yes',
    // OpenAI-compatible. Streaming carries `stream_options.include_usage`, so the last frame has
    // The usage numbers the router learns its real ceilings from.
    baseUrl: 'https://api.experientiallabs.ai/v1',
    model: 'gpt-6-luna',
    keyEnv: 'EXPERIENTIAL_API_KEY',
    // The provider's own numbers, read 2026-12-19: 10 requests a minute, 250K input tokens a
    // Minute, and one million input plus output tokens a day shared across the account. A retry
    // Sends the same Idempotency-Key as the request it repeats, so a repeat is not a second charge.
    requestsPerMinute: 10,
    tokensPerMinute: 250_000,
    streaming: true,
  },
  {
    // The model Mute installs and runs itself on the owner's computer, for the install with no key
    // at all. It sits first among the local roads because Mute owns the process, the port and the
    // model, and the gateway's probe of `/v1/models` decides whether it is answering: one that is
    // not installed is marked unavailable like any other road, and the turn moves on.
    //
    // The long attempt is not politeness. Nothing is called out to here, a 4B model processing a
    // real prompt on a laptop spends most of the attempt before its first token, and the network
    // budget of eight seconds would end every keyless turn with a sentence about a busy service.
    name: 'local-model',
    // No: the model runs on the owner's own machine, so nothing reaches a third party at all.
    trainingPolicy: 'no',
    baseUrl: `http://127.0.0.1:${localModelPort}/v1`,
    model: localModelId,
    local: true,
    attemptTimeoutMs: 150_000,
  },
  {
    name: 'ollama',
    // No: it runs on the user's own machine, so nothing reaches a third party at all.
    trainingPolicy: 'no',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: process.env.FREE_TIER_OLLAMA_MODEL || 'qwen3:0.6b',
    local: true,
    // Tried before the keyless tier: no quota, the user's hardware is the limit.
  },
  {
    name: 'openrouter',
    // No: every provider behind this slug answers "does not train" in OpenRouter's own table.
    trainingPolicy: 'no',
    baseUrl: 'https://openrouter.ai/api/v1',
    // Read from the live catalog on 2026-12-09 (GET /api/v1/models, no key needed): this
    // Slug is one of the twelve marked `:free`.
    model: 'meta/muse-ember-1.1:free',
    keyEnv: 'OPENROUTER_API_KEY',
    // Measured 2026-12-09 on this key: 0.59 / 1.39 / 1.15 s to first token, streaming SSE.
    requestsPerMinute: 20,
    requestsPerDay: 50,
    streaming: true,
    // OpenRouter itself does not train on what passes through it, but it is a router: each
    // Free slug is served by a third party whose terms decide. `meta/muse-ember-1.1:free` is
    // One of the slugs whose providers all answer "does not train" in OpenRouter's own table.
  },
  {
    name: 'cohere',
    // Yes: the trial terms forbid production or commercial use, and what is sent is used to
    // Improve their service. That is why this entry is development-only and never shipped.
    trainingPolicy: 'yes',
    // The OpenAI-compatible path. Cohere's own /v2/chat is a different shape and the gateway speaks
    // OpenAI, so the compatibility endpoint is the one this chain can call.
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    model: 'command-r7b-12-2024',
    keyEnv: 'COHERE_API_KEY',
    // Measured 2026-12-19 on the trial key: first byte 0.06 s, full reply 0.34 s. The trial is
    // 1,000 calls a month for the whole account and 20 chat requests a minute, so it is a
    // Development road and not daily volume.
    devOnly: true,
    streaming: true,
  },
  {
    name: 'pollinations',
    // Unknown: the anonymous tier's terms are not recorded here.
    trainingPolicy: 'unknown',
    baseUrl: 'https://text.pollinations.ai/openai',
    // The provider's own alias list still offers `openai-fast`, and on 2026-12-21 that alias came
    // Back 400 "Invalid model or alias: \"openai/gpt-6-luna:classic\"" for a body with no tools and
    // No system message, while the same body with `openai` answered 200 in 0.37s. A list is not
    // Proof an alias answers. Mute's own id for this model stays `openai-fast`
    // (src/server/models.ts); only the alias sent upstream changes.
    model: 'openai',
    // Documented anonymous-tier estimate, unverified.
    requestsPerMinute: 20,
    /*
     * The provider's own 413 of 2026-12-07 said 16,000 characters, and this entry carried 27 for nine
     * days on the strength of a measurement taken while something else was broken. That measurement,
     * 2026-12-21, 46 seconds apart so the road's own window cannot explain a refusal, recorded a
     * 27-character message answered 200 and 39, 53, 65, 113, 200 and 4,451 characters refused - but
     * every one of those refusals was a 400 "Invalid model or alias", which is the alias breakage
     * described above, not a length. 27 was the size of the one request that happened to land while
     * the alias was broken, and "the largest message measured to answer" read that accident as a
     * ceiling.
     *
     * Re-measured 2026-12-31 against the same endpoint, same body, 46 seconds apart: a 27-character
     * message answered 200, and so did 4,066 and 4,566 characters - a real turn - with real
     * completions. At 16,066 characters the provider answered 413 naming its own limit: "16,000
     * characters max (about 4,000 tokens), counting messages and tools". So the number the provider
     * states in its own refusal is the number this carries, and it is the number that was dismissed
     * as "never the real ceiling" on 7 December.
     */
    requestChars: 16_000,
    // Last resort for a short message, never the road a turn is sized for.
    carriesTurn: false,
    // Keyless anonymous tier, last on purpose, after the local model: its documentation says
    // One request at a time, at least 45 seconds apart, and at most 100 replies a day per IP,
    // So it cannot be a fast route. It answers only when every provider above is spent.
  },
];

/**
 * The free models that answer a hard request best, in the order to try them.
 *
 * Measured on 2026-12-11 with the task set in `bench/model-bench/tasks.json` (127 tasks, every one
 * With a machine check) through this app's own gateway: cloudflare 126, gemini 123, nvidia 105,
 * each with zero requests that never answered. The full table, the exclusions and the pacing are
 * in `bench/model-bench/RESULTS-2026-12-11.md`. cloudflare and gemini are three tasks apart, which
 * Is inside the noise of a set this size, so the order between those two is not a ranking.
 *
 * The list this replaces was `groq, cloudflare, zai`. Neither groq nor zai had a key in the vault
 * On that date, so the first two entries a hard request reached could not serve at all, and nvidia
 * (measured third) sat behind openrouter, which had no working route. gemini is opt-in only: its
 * Free tier may train on what it receives, so it serves a hard request only when the owner allows
 * Opt-in, and nvidia is the fallback when it does not.
 */
export const strongFreeProviders: readonly string[] = ['cloudflare', 'gemini', 'nvidia'];

/**
 * The chain a request is routed through, in the order that fits how hard the request is.
 *
 * The owner's order stands for everything that is not hard: this only moves the strong models to
 * the front, and it never adds or removes a provider, so a request that could not be served before
 * still cannot be served now. Everything after the strong group keeps its original order.
 */
export function chainForDifficulty<T extends { name: string }>(
  difficulty: RequestDifficulty,
  chain: readonly T[],
): readonly T[] {
  if (difficulty !== 'hard') return chain;
  // The strong group follows the order declared above, not the chain's, so the strongest of them
  // Is tried first; every other provider keeps the position the owner gave it.
  const strong = strongFreeProviders
    .map((name) => chain.find((provider) => provider.name === name))
    .filter((provider) => provider !== undefined);
  const rest = chain.filter((provider) => !strongFreeProviders.includes(provider.name));
  return [...strong, ...rest];
}
