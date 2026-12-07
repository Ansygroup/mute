/**
 * Which providers may see the owner's own content.
 *
 * The owner's rule: project data does not leave to a third party without a
 * Per-action agreement. Two kinds of provider break that rule silently:
 *
 * - Google Gemini on unpaid quota. Its additional terms (effective 2026-03-23,
 *   https://ai.google.dev/gemini-api/terms, "Unpaid Services") say Google uses
 *   submitted content and responses to "improve, and develop Google products and
 *   services and machine learning technologies", that "human reviewers may read,
 *   annotate, and process your API input and output", and "Do not submit
 *   sensitive, confidential, or personal information to the Unpaid Services".
 * - OpenRouter free routing. Its privacy settings carry a switch for providers
 *   that may train on prompts (https://openrouter.ai/docs/features/privacy-and-logging),
 *   and its own provider table lists providers marked "May train".
 *
 * NVIDIA is deliberately not in the no-training layer: the API Trial Terms say
 * NVIDIA will not store or use User Content once a session ends, but the trial
 * license covers use of that content during the session, so the question is open
 * until the terms are read in full from the source. Measured 2026-12-07.
 *
 * The gate runs where the request actually leaves the process. Ordering a chain
 * of providers does not gate anything: the client calls a keyed provider straight
 * through its own adapter, without consulting the free-tier chain.
 */

/** Endpoints whose terms allow the provider to train on what is sent to it. */
export const trainingBaseUrls = [
  'https://generativelanguage.googleapis.com/v1beta',
  'https://generativelanguage.googleapis.com/v1beta/openai',
  'https://openrouter.ai/api/v1',
] as const;

/** Endpoints with no key and no account: nobody can say who reads a request there. */
export const keylessBaseUrls = ['https://text.pollinations.ai/openai'] as const;

export type ProviderDecision = { allowed: true } | { allowed: false; reason: string };

/** Tools whose results carry the owner's files, projects or machine state. */
const fileTools = new Set([
  'read',
  'write',
  'edit',
  'bash',
  'share_file',
  'browser',
  'nod_browser',
  'mute_tool_search',
]);

function normalize(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    return `${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return undefined;
  }
}

/** Whether this endpoint's provider may train on the content it receives. */
export function trainsOnPrompts(baseUrl: unknown): boolean {
  if (typeof baseUrl !== 'string' || !baseUrl) return false;
  const target = normalize(baseUrl);
  if (target === undefined) return false;
  return trainingBaseUrls.some((known) => normalize(known) === target);
}

/** Whether this endpoint has no key and no account behind it. */
export function keylessEndpoint(baseUrl: unknown): boolean {
  if (typeof baseUrl !== 'string' || !baseUrl) return false;
  const target = normalize(baseUrl);
  if (target === undefined) return false;
  return keylessBaseUrls.some((known) => normalize(known) === target);
}

function partHasFile(part: unknown): boolean {
  if (part === null || typeof part !== 'object') return false;
  const record = part as Record<string, unknown>;
  const type = typeof record.type === 'string' ? record.type : '';
  if (type === 'image' || type === 'file' || type === 'document' || type === 'audio') return true;
  if (type === 'toolResult' || type === 'tool_result') return true;
  return false;
}

/**
 * Whether a request carries content that belongs to the owner's work: a file the
 * turn attached, or a result that came back from a file, shell or browser tool.
 * A plain typed message is not file content, and stays allowed.
 */
export function hasFileContent(messages: readonly unknown[]): boolean {
  for (const message of messages) {
    if (message === null || typeof message !== 'object') continue;
    const record = message as Record<string, unknown>;
    const toolName = typeof record.toolName === 'string' ? record.toolName : undefined;
    if (toolName !== undefined && fileTools.has(toolName)) return true;
    const content = record.content;
    if (Array.isArray(content) && content.some(partHasFile)) return true;
    if (partHasFile(record)) return true;
  }
  return false;
}

/** The one decision for a provider request. */
export function providerDecision(baseUrl: unknown, messages: readonly unknown[]): ProviderDecision {
  const training = trainsOnPrompts(baseUrl);
  const keyless = keylessEndpoint(baseUrl);
  if (!training && !keyless) return { allowed: true };
  if (!hasFileContent(messages)) return { allowed: true };
  return {
    allowed: false,
    reason: training
      ? blockedMessage(baseUrl as string)
      : `${normalize(baseUrl as string)?.split('/')[0] ?? String(baseUrl)} has no key and no account, so nobody can say who reads what is sent there. It was not sent your files. Switch to a provider with an account (Groq, Cloudflare Workers AI) and ask again.`,
  };
}

/** The words the owner sees when the gate stops a request. */
export function blockedMessage(baseUrl: string): string {
  const host = normalize(baseUrl)?.split('/')[0] ?? baseUrl;
  return `${host} is set to use content you send it to improve its own models, so it was not sent your files. Switch to a provider that does not train on your content (Groq, Cloudflare Workers AI, Pollinations) and ask again.`;
}
