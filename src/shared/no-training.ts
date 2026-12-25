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
 * NVIDIA is in the layer. Its API Trial Terms, read in full on 2026-12-10 at
 * https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf,
 * collect in 3.3 "User Content and Generated Content to improve NVIDIA products and
 * services, including AI models", and 2.6(a) tells the caller not to include
 * confidential information or personal data at all. 2.3 stops the storage of that
 * content when the session ends, which is a retention promise, not a training one.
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
  'https://integrate.api.nvidia.com/v1',
] as const;

export type ProviderDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * Tools whose results carry the owner's files, projects or machine state.
 *
 * A result counts only when the tool reads the machine or runs something: the file
 * tools, the shell, the browser, the screen and code execution. A memory, search or
 * calendar tool returns text the owner typed into Mute, and stays plain content. A
 * shell command that prints a file is still a shell result, which is why the shell
 * is in this set and a tool's own name is never the only test.
 */
const fileTools = new Set([
  'read',
  'write',
  'edit',
  'workspace_read',
  'bash',
  'share_file',
  'browser',
  'mute_browser',
  'nod_browser',
  'mute_tool_search',
  'codemode',
  'apps',
  'computer',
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

function partHasFile(part: unknown): boolean {
  if (part === null || typeof part !== 'object') return false;
  const record = part as Record<string, unknown>;
  const type = typeof record.type === 'string' ? record.type : '';
  if (type === 'image' || type === 'file' || type === 'document' || type === 'audio') return true;
  if (type !== 'toolResult' && type !== 'tool_result') return false;
  // A tool result carries the machine's state only when the tool reads the machine.
  // A result with no tool name is treated as file content: the gate fails closed.
  const toolName = typeof record.toolName === 'string' ? record.toolName : undefined;
  return toolName === undefined ? true : fileTools.has(toolName);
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
    const role =
      typeof record.role === 'string'
        ? record.role
        : typeof record.type === 'string'
          ? record.type
          : '';
    if (role === 'toolResult' || role === 'tool_result') {
      // The gate fails closed when the tool cannot be named, and stays open for a tool
      // That only returns text the owner already typed into Mute.
      if (toolName === undefined) return true;
      if (fileTools.has(toolName)) return true;
      continue;
    }
    const content = record.content;
    if (Array.isArray(content) && content.some(partHasFile)) return true;
    if (partHasFile(record)) return true;
  }
  return false;
}

/** The one decision for a provider request. */
export function providerDecision(baseUrl: unknown, messages: readonly unknown[]): ProviderDecision {
  if (!trainsOnPrompts(baseUrl)) return { allowed: true };
  if (!hasFileContent(messages)) return { allowed: true };
  return { allowed: false, reason: blockedMessage(baseUrl as string) };
}

/** The words the owner sees when the gate stops a request. */
export function blockedMessage(baseUrl: string): string {
  const host = normalize(baseUrl)?.split('/')[0] ?? baseUrl;
  return `${host} is set to use content you send it to improve its own models, so it was not sent your files. Switch to a provider that does not train on your content (Groq, Cloudflare Workers AI, Pollinations) and ask again.`;
}
