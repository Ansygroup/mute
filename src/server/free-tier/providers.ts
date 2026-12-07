import type { FreeProvider } from './router.ts';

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
    // Optional sidecar: FreeLLMAPI runs its own multi-key router and answers
    // OpenAI-compatible requests with model "auto". When the service is down or
    // FREELLMAPI_KEY is unset, the chain moves straight to the providers below.
    baseUrl: process.env.FREELLMAPI_BASE_URL ?? 'http://127.0.0.1:3001/v1',
    model: 'auto',
    keyEnv: 'FREELLMAPI_KEY',
  },
  {
    name: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    keyEnv: 'GEMINI_API_KEY',
    // Opt-in only: unpaid Gemini may train on what it receives. Its Additional
    // Terms (effective 2026-03-23) say submitted content is used to improve Google
    // Products and machine learning technologies, that human reviewers may read it,
    // And not to submit confidential or personal information. Read 2026-12-07 at
    // https://ai.google.dev/gemini-api/terms.
    trainsOnPrompts: true,
    optIn: true,
    // Free tier is per-project and per-model.
    // Gemini 3.8 Flash answered 503 for this key on 2026-12-06, so the chain
    // Uses 2.5 Flash, which answered 200.
  },
  {
    name: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-20b',
    keyEnv: 'GROQ_API_KEY',
    requestsPerMinute: 30,
    // No training: OpenRouter's provider table lists Groq as zero retention and
    // "Does not train" (read 2026-12-07), so it serves the default route.
    requestsPerDay: 1_000,
  },
  {
    name: 'openrouter-free',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'baidu/ernie-5.5-flash-preview:free',
    keyEnv: 'OPENROUTER_API_KEY',
    // Opt-in only: OpenRouter's account setting allows routing to providers that
    // May train on prompts, and its own provider table marks some "May train"
    // (https://openrouter.ai/docs/features/privacy-and-logging, read 2026-12-07).
    trainsOnPrompts: true,
    optIn: true,
    requestsPerMinute: 20,
    // Documented for free models without a top-up.
    requestsPerDay: 50,
  },
  {
    name: 'cloudflare-workers-ai',
    // Account id comes from the environment; without it the provider is unconfigured.
    baseUrl: `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID ?? ''}/ai/v1`,
    model: '@cf/ibm-granite/granite-4.0-h-micro',
    keyEnv: 'CLOUDFLARE_API_TOKEN',
    needs: ['CLOUDFLARE_ACCOUNT_ID'],
    // Free allocation is 10,000 neurons per day per account and resets daily.
    // On 2026-12-06 the token authenticated and listed models, but the day's
    // Neurons were already spent, so inference answered 429. Latency unmeasured.
  },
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
  {
    name: 'regolo',
    baseUrl: 'https://api.regolo.ai/v1',
    model: 'gpt-oss-20b',
    keyEnv: 'REGOLO_API_KEY',
    // Trial capacity, not a free tier: 30 days, 1M tokens per day, once per
    // Subscriber, then the account moves to pay-as-you-go. With no key the chain
    // Skips this entry; when the trial ends the entry fails over on its own.
    // Zero data retention and no retraining (regolo.ai/zero-data-retention,
    // Read 2026-12-07). Multiplier x0.5 on the daily allowance for this model.
    tokensPerDay: 1_000_000,
  },
  {
    name: 'pollinations',
    baseUrl: 'https://text.pollinations.ai/openai',
    model: 'openai-fast',
    // Documented anonymous-tier estimate, unverified.
    requestsPerMinute: 20,
    // Keyless, anonymous tier; measured 2026-12-05: 10/10 OK, p50 211 ms.
    // Kept after the keyed providers so a missing or spent key still has a route.
  },
  {
    name: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: process.env.FREE_TIER_OLLAMA_MODEL || 'qwen3:0.6b',
    local: true,
    // Always-on last fallback: no quota, the user's hardware is the limit.
  },
];
