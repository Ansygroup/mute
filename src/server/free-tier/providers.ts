import type { FreeProvider } from './router.ts';

// The free-tier provider chain, in the order the project owner asked for:
// Groq, Google AI Studio (Gemini), then OpenRouter's free models.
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
    name: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-20b',
    keyEnv: 'GROQ_API_KEY',
    requestsPerMinute: 30,
    // Documented for some models; varies by model.
    requestsPerDay: 1_000,
  },
  {
    name: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    keyEnv: 'GEMINI_API_KEY',
    // Free tier is per-project and per-model.
    // Gemini 3.8 Flash answered 503 for this key on 2026-12-06, so the chain
    // Uses 2.5 Flash, which answered 200.
  },
  {
    name: 'openrouter-free',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'baidu/ernie-5.5-flash-preview:free',
    keyEnv: 'OPENROUTER_API_KEY',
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
  // Mistral is deliberately absent: the key works (its /v1/models answers 200)
  // But every chat completion returns 402 billing_no_api_budget_configured,
  // "You need a subscription to access this API". Its API is paid for this
  // Account, and this project takes no paid key. Measured 2026-12-06.
  // Cerebras is deliberately absent: its signup asks for a card, and this
  // Project takes no paid key. See docs/free-tier-measurements.md.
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
