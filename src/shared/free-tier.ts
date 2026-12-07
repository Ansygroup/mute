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
  const host = parsed.host.toLowerCase();
  const path = parsed.pathname.replace(/\/+$/, '');
  return freeTierPatterns.some((pattern) => pattern.host === host && pattern.path.test(path));
}
