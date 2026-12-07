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
  // is in `freeTierChain` today (both are out for reasons recorded in
  // `src/server/free-tier/providers.ts`). A free-tier endpoint this list does not
  // recognise misses the compact tool schema and runs into the provider's
  // per-minute token cap, so a provider coming back should not also have to
  // remember this list. The account id is part of the Cloudflare path, so it is
  // built from the environment like the chain entry was.
  'https://api.regolo.ai/v1',
  `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID ?? ''}/ai/v1`,
  'https://generativelanguage.googleapis.com/v1beta',
  'https://generativelanguage.googleapis.com/v1beta/openai',
  'https://openrouter.ai/api/v1',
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
  return freeTierBaseUrls.some((known) => normalize(known) === target);
}
