import type { FreeProvider } from './router.ts';

// The free-tier provider chain, in the order the project owner asked for:
// Groq, Google AI Studio (Gemini), then OpenRouter's free models.
// Quota numbers are documented estimates (labeled in docs/free-tier-measurements.md);
// the router learns the real ceilings from observed 429 responses at runtime.
// Keys are read from the named environment variables only.
// Model ids were checked against each provider's live /models list on 2026-12-06.
// GitHub Models is not in the chain: GitHub retired its inference API on
// 2026-07-30, so no key can serve requests there.
export const freeTierChain: readonly FreeProvider[] = [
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
    // Free tier is per-project and per-model; 3.8 Flash answered 503 for this key
    // on 2026-12-06, so the chain uses 2.5 Flash, which answered 200.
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
