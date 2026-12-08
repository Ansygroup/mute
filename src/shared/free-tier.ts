/**
 * Endpoints of the free tier: the anonymous tier, local models and the keyed free
 * providers of `freeTierChain` (`src/server/free-tier/providers.ts`). Their request
 * budget is small (Groq's free tier rejects a request above 8000 tokens per minute),
 * so the runtime keeps tool declarations compact for them.
 */
export const freeTierBaseUrls = [
  // Keyless anonymous tier.
  'https://text.pollinations.ai/openai',
  // Local models: the user's own hardware, no quota.
  'http://127.0.0.1:11434/v1',
  // Local free-tier gateway.
  'http://127.0.0.1:3001/v1',
  // Keyed free providers.
  'https://api.groq.com/openai/v1',
  // Cloudflare Workers AI and Regolo are free-tier endpoints even though neither
  // Is in `freeTierChain` today (both are out for reasons recorded in
  // `src/server/free-tier/providers.ts`). A free-tier endpoint this list does not
  // Recognise misses the compact tool schema and runs into the provider's
  // Per-minute token cap, so a provider coming back should not also have to
  // Remember this list. Cloudflare's path carries an account id, so it is matched
  // By the pattern below instead of a fixed URL.
  'https://api.regolo.ai/v1',
  'https://generativelanguage.googleapis.com/v1beta',
  'https://generativelanguage.googleapis.com/v1beta/openai',
  'https://openrouter.ai/api/v1',
] as const;

/**
 * Endpoints whose path carries an account id, so no fixed URL can name them. Each
 * pattern still has to match the whole host and the whole path.
 */
const freeTierPatterns = [
  // Cloudflare Workers AI: `/accounts/<id>/ai/v1`.
  { host: 'api.cloudflare.com', path: /^\/client\/v4\/accounts\/[^/]+\/ai\/v1$/ },
  // Mute's own free-tier gateway and the FreeLLMAPI sidecar, on the port the install
  // Happens to use. Measured 2026-12-08: a connection pointed at 127.0.0.1:4310/v1 was
  // Not recognised, so it got the full tool schema - 31,629 characters of tools against a
  // 16,000 cap - and every turn ended 503 with "no provider can serve". A loopback
  // Address serving `/v1` is the local free rail, whatever port it is on.
  { host: '127.0.0.1', path: /^\/v1$/ },
  { host: 'localhost', path: /^\/v1$/ },
] as const;

/**
 * Whether an endpoint is a free-tier endpoint. Compares host and path after
 * normalisation (lowercase host, trailing slashes removed) and requires a full
 * match, so a paid endpoint that merely shares a prefix is never treated as free.
 */
export function isFreeTierBaseUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value) return false;
  const normalize = (url: string): string | undefined => {
    try {
      const parsed = new URL(url);
      return `${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
      return undefined;
    }
  };
  const target = normalize(value);
  if (target === undefined) return false;
  if (freeTierBaseUrls.some((known) => normalize(known) === target)) return true;
  const parsed = new URL(value);
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/\/+$/, '');
  return freeTierPatterns.some((pattern) => pattern.host === host && pattern.path.test(path));
}

/**
 * The model each free tier documents for chat, and whether that tier uses what it
 * receives to train. Kept here rather than in the router so the web client can name
 * the same default the server picks; `tests/free-tier-default.test.ts` fails if this
 * drifts from `freeTierChain`.
 */
export const freeTierDefaults: ReadonlyArray<{
  provider: string;
  model: string;
  fallback?: string;
  trainsOnPrompts: boolean;
  /** The most one request may carry, in tokens, when the tier documents a cap. */
  requestTokens?: number;
}> = [
  {
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    fallback: 'openai/gpt-oss-20b',
    trainsOnPrompts: false,
    // Groq refuses a request above 8,000 tokens per minute and counts the reply in that
    // Number, so the prompt stops at 6,500 and leaves the rest for the answer.
    requestTokens: 6_500,
  },
  {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    fallback: undefined,
    trainsOnPrompts: true,
  },
];

/** Connection providers that serve a tier under another name. */
const freeTierAliases: Record<string, string> = { google: 'gemini', 'google-vertex': 'gemini' };

/**
 * The model to pick by default on a connection, or undefined when the provider must
 * not be a default at all. A tier that trains on prompts is never chosen for the
 * owner: it stays an explicit choice with the warning shown before it is enabled.
 */
export function freeTierDefaultModel(provider: string, available: readonly string[]) {
  const name = freeTierAliases[provider] ?? provider;
  const entry = freeTierDefaults.find((item) => item.provider === name);
  if (!entry || entry.trainsOnPrompts) return undefined;
  return freeTierModelsFor(entry).find((model) => available.includes(model));
}

/** The models a tier offers, strongest first, from the entry that documents them. */
export function freeTierModelsFor(entry: { model: string; fallback?: string }): string[] {
  return [entry.model, entry.fallback].filter(
    (model): model is string => typeof model === 'string',
  );
}

/** Every model a silent fallback may use on a provider, strongest first. */
export function freeTierFallbackModels(provider: string): string[] {
  const name = freeTierAliases[provider] ?? provider;
  const entry = freeTierDefaults.find((item) => item.provider === name);
  return entry && !entry.trainsOnPrompts ? freeTierModelsFor(entry) : [];
}

/** Whether a provider's free tier uses the conversation for training. */
export function freeTierTrainsOnPrompts(provider: string) {
  const name = freeTierAliases[provider] ?? provider;
  return freeTierDefaults.some((item) => item.provider === name && item.trainsOnPrompts);
}

/** Whether a connection provider is one of the free tier's, under any of its names. */
export function isFreeTierProvider(provider: string) {
  const name = freeTierAliases[provider] ?? provider;
  return freeTierDefaults.some((item) => item.provider === name);
}

/** The most one request may carry on this provider's free tier, in tokens, when it caps one. */
export function freeTierPromptTokens(provider: string) {
  const name = freeTierAliases[provider] ?? provider;
  return freeTierDefaults.find((item) => item.provider === name)?.requestTokens;
}
