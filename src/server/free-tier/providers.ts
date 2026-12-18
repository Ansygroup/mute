// Reported by the person who tried it, not measured from here: first reply 0.48-2.30 s,
// Tool calling working, and 10 requests a minute confirmed by the eleventh returning 429.
// DeepSeek was not available on the free plan. Recorded as a report, so nothing here is
// Claimed as this project's own measurement until it is run again from here.
// Yes: on a free Subscription Plan every prompt, output and trace is "Program Content".
// Section 7.4 of the provider's own terms then grants a "worldwide, royalty-free, perpetual,
// Irrevocable" licence to use it to "develop, train, fine-tune, and evaluate AI models and to
// Sell and license such de-identified records and datasets to third-party businesses".
// Section 1.7 adds that on the free plan "storage of request and response content is enabled
// By default", and that turning storage off is a paid-plan option. Read 2026-12-18 at
// https://experientiallabs.ai/terms (effective 2026-11-17). So it is an explicit choice only:
// Never a silent fallback, and the gate refuses the owner's files through it, exactly as it
// Does for nvidia and gemini.
import type { RequestDifficulty } from '../../shared/request-difficulty.ts';
import type { FreeProvider } from './router.ts';
import { requestExtrasFor } from '../../shared/provider-request.ts';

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
export const freeTierChain: readonly FreeProvider[] = [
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
  // Experimental only, not a default route: `liquid/lfm-3-1.7b:free` answered in 0.40 / 1.54 /
  // 0.83 s but with `content: null` every time, all of its 40 completion tokens spent on
  // `reasoning_tokens` (finish_reason "length"). A fast empty answer is not a fast answer, so
  // The slug is out of the chain until a budget that reaches an actual reply is measured.
  // The entry it had, kept for that measurement:
  //   Name: openrouter-lfm, baseUrl https://openrouter.ai/api/v1,
  //   Model liquid/lfm-3-1.7b:free, keyEnv OPENROUTER_API_KEY,
  //   RequestsPerMinute 20, requestsPerDay 50, streaming true.
  {
    name: 'gemini',
    trainingPolicy: 'yes',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    // Measured 2026-12-09 on this key: gemini-flash-lite-latest answered in 3.05 / 0.77 /
    // 1.81 s to first token, three calls 3 s apart, all 200. 2.5 Flash was the earlier pick,
    // From when it was the only model this key had answered.
    model: 'gemini-flash-lite-latest',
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
    name: 'groq',
    trainingPolicy: 'no',
    baseUrl: 'https://api.groq.com/openai/v1',
    // 120b second: Groq gives it the same free allowance as 20b (30 RPM, 1K RPD, 8K TPM,
    // 200K TPD, read 2026-12-07).
    model: 'openai/gpt-oss-120b',
    keyEnv: 'GROQ_API_KEY',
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
  // OpenRouter is deliberately absent: its free slug `baidu/ernie-5.5-flash-preview:free`
  // Is gone from the catalog (GET /api/v1/models on 2026-12-07 lists only the paid
  // `baidu/ernie-5.5-flash-preview`), and a request for the free slug answers 404
  // "This model is unavailable for free". A replacement could not be proven to answer
  // 200 because no OpenRouter key exists here, so the line is out rather than guessed.
  // Cloudflare Workers AI is deliberately absent: on this account its free
  // Allocation is spent by image generation before any text request arrives.
  // Measured 2026-12-07 over the previous 24 hours: 96 requests to
  // `@cf/black-forest-labs/flux-1-schnell` used 21.72k of the 21.73k neurons
  // Spent against a 10,000-per-day limit, while all text use together was 12.49
  // Neurons (`@cf/meta/llama-3.1-8b-instruct-fast`, 2 requests). The text model
  // This entry named, `@cf/ibm-granite/granite-4.0-h-micro`, answered 429 on both
  // Requests it received. Cloudflare is an image provider on this account, not a
  // Text provider, so a text hop here only costs a failed request. The model and
  // The base URL are recorded in docs/free-tier-measurements.md, and the base URL
  // Is already in `freeTierBaseUrls` if an image pool is built later.
  // NVIDIA NIM is not in the chain yet: its endpoint answers (GET /v1/models 200,
  // 32 models; POST without a key 401, measured 2026-12-07) and its docs promise a
  // Free trial tier without a card, but no key exists to measure a real reply, and
  // Its API Trial Terms leave open whether User Content may be used during a
  // Session. It belongs in the default route only after both are settled.
  // Mistral is deliberately absent: the key works (its /v1/models answers 200)
  // But every chat completion returns 402 billing_no_api_budget_configured,
  // "You need a subscription to access this API". Its API is paid for this
  // Account, and this project takes no paid key. Measured 2026-12-06.
  // Cerebras is deliberately absent: its signup asks for a card, and this
  // Project takes no paid key. See docs/free-tier-measurements.md.
  // Regolo is deliberately absent: what it calls free is a 30-day trial, once per
  // Subscriber, then pay-as-you-go (regolo.ai/pricing and /faq, read 2026-12-07),
  // And no key exists for this account, so the entry could never serve a request
  // And would only cost a failed hop. Its endpoint answers GET /v1/models 200 and
  // POST without a key 401 (measured 2026-12-07). It comes back as one entry
  // Behind REGOLO_API_KEY if a trial key ever exists, and its base URL is already
  // In `freeTierBaseUrls` (src/shared/free-tier.ts).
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
    // Yes: on a free Subscription Plan every prompt, output and trace is "Program Content", and
    // Section 7.4 of the provider's own terms grants a "worldwide, royalty-free, perpetual,
    // irrevocable" licence to use it to "develop, train, fine-tune, and evaluate AI models and to
    // sell and license such de-identified records and datasets to third-party businesses,
    // including AI developers and approved data resellers". Section 1.7 adds that on the free plan
    // "storage of request and response content is enabled by default", and that turning storage
    // off is a paid-plan option. Read 2026-12-18 at https://experientiallabs.ai/terms (effective
    // 2026-11-17). So it is an explicit choice only: never a silent fallback, and the gate refuses
    // the owner's files through it, exactly as it does for nvidia and gemini.
    trainingPolicy: 'yes',
    baseUrl: 'https://api.experientiallabs.ai/v1',
    model: 'gpt-6-luna',
    keyEnv: 'EXPERIENTIAL_API_KEY',
    // Reported by the person who tried it, not measured from here: first reply 0.48-2.30 s,
    // tool calling working, and 10 requests a minute confirmed by the eleventh returning 429.
    // DeepSeek was not available on the free plan. Recorded as a report, so nothing below is
    // claimed as this project's own measurement until it is run again from here.
    requestsPerMinute: 10,
    tokensPerMinute: 250_000,
    tokensPerDay: 1_000_000,
    streaming: true,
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
    name: 'pollinations',
    // Unknown: the anonymous tier's terms are not recorded here.
    trainingPolicy: 'unknown',
    baseUrl: 'https://text.pollinations.ai/openai',
    model: 'openai-fast',
    // Documented anonymous-tier estimate, unverified.
    requestsPerMinute: 20,
    // From the provider's own 413 of 2026-12-07: "Prompt too long for the free
    // Classic API: 16,000 characters max (about 4,000 tokens), counting
    // Messages and tools counted together."
    requestChars: 16_000,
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
