/**
 * Endpoints that serve without any key: the anonymous tier and local models. Their
 * context budget is small, so the runtime keeps tool declarations compact for them.
 *
 * Keyed providers in `freeTierChain` (`src/server/free-tier/providers.ts`) are
 * deliberately absent: a user's own Groq, Gemini, OpenRouter or Cloudflare key is
 * not a free endpoint, and compacting it would change a paid connection's behaviour.
 */
export const freeTierBaseUrls = [
  // Keyless anonymous tier.
  'https://text.pollinations.ai/openai',
  // Local models: the user's own hardware, no quota.
  'http://127.0.0.1:11434/v1',
  // Local free-tier gateway.
  'http://127.0.0.1:3001/v1',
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
