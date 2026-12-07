export function earlierResultCharacters(contextWindow: number) {
  return Math.min(8000, Math.max(512, Math.floor(contextWindow * 0.02) * 4));
}

export interface OverheadTool {
  name: string;
  description?: string;
  parameters?: unknown;
}

export interface ContextBudget {
  budget: number;
  before: number;
  after: number;
  kept: string[];
  dropped: string[];
  fits: boolean;
}

const tokens = (characters: number) => Math.ceil(characters / 4);

const toolCharacters = (tool: OverheadTool) =>
  tool.name.length + (tool.description?.length ?? 0) + JSON.stringify(tool.parameters ?? {}).length;

export function fitFixedOverhead(
  contextWindow: number,
  compaction: { reserveTokens: number; keepRecentTokens: number },
  systemPrompt: string,
  tools: readonly OverheadTool[],
  required: readonly string[],
): ContextBudget {
  const budget = contextWindow - compaction.reserveTokens - compaction.keepRecentTokens;
  const system = tokens(systemPrompt.length);
  const total = (list: readonly OverheadTool[]) =>
    list.reduce((sum, tool) => sum + tokens(toolCharacters(tool)), system);
  const before = total(tools);
  let kept = [...tools];
  const dropped: string[] = [];
  if (before > budget) {
    const optional = tools
      .map((tool, index) => ({ tool, index }))
      .filter(({ tool }) => !required.includes(tool.name))
      .sort((a, b) => toolCharacters(b.tool) - toolCharacters(a.tool) || a.index - b.index);
    for (const { tool } of optional) {
      if (total(kept) <= budget) break;
      dropped.push(tool.name);
      kept = kept.filter((item) => item.name !== tool.name);
    }
  }
  const after = total(kept);
  return {
    budget,
    before,
    after,
    kept: kept.map((tool) => tool.name),
    dropped,
    fits: after <= budget,
  };
}

/**
 * What one message costs, in tokens. The installed estimator priced a conversation Groq
 * counted as 11,626 tokens under 6,500. Arabic measured 2.57 characters to the token on
 * that request, and this counts 2.3 so the estimate stays ahead of the provider on text
 * that turns over worse than the sample.
 */
export function estimateConversationTokens(message: unknown) {
  return Math.ceil(JSON.stringify(message).length / 2.3);
}

export interface ConversationFit<T> {
  messages: T[];
  dropped: number;
  before: number;
  after: number;
  tools: number;
  total: number;
  fits: boolean;
}

/**
 * What one tool definition costs, in tokens. Tool schemas are JSON, not prose, and Groq
 * counted the seven tools Mute sends as 770 prompt tokens for 4,540 characters: 5.9
 * characters to the token. Counting them at the message rate of 2.3 would charge 1,974
 * and drop messages the provider never asked to drop, so they get their own rate with
 * room to spare on the safe side.
 */
export function estimateToolTokens(tool: unknown) {
  return Math.ceil(JSON.stringify(tool).length / 5);
}

/**
 * Keep the newest messages that fit one request. The oldest go first and the last
 * message always stays, because it carries the request being answered. A free tier
 * that counts a request against a per-minute cap needs this before the call, not
 * after the refusal. The tool definitions travel in the same request, so they are
 * part of what the ceiling covers: a request whose messages fit can still be refused
 * because of them, and a fit that ignored them would keep messages the provider
 * counts against the limit.
 */
export function fitConversation<T extends { role: string }>(
  messages: readonly T[],
  limit: number,
  estimate: (message: T) => number,
  tools: readonly unknown[] = [],
): ConversationFit<T> {
  const size = (message: T) => estimate(message);
  const toolCost = tools.reduce((sum, tool) => sum + estimateToolTokens(tool), 0);
  const ceiling = Math.max(0, limit - toolCost);
  const before = messages.reduce((sum, message) => sum + size(message), 0);
  if (before <= ceiling)
    return {
      messages: [...messages],
      dropped: 0,
      before,
      after: before,
      tools: toolCost,
      total: before + toolCost,
      fits: true,
    };
  const leading: T[] = [];
  let start = 0;
  while (start < messages.length && messages[start].role === 'system') {
    leading.push(messages[start]);
    start += 1;
  }
  const fixed = leading.reduce((sum, message) => sum + size(message), 0);
  const kept: T[] = [];
  let after = fixed;
  for (let index = messages.length - 1; index >= start; index -= 1) {
    const tokens = size(messages[index]);
    if (kept.length && after + tokens > ceiling) break;
    kept.unshift(messages[index]);
    after += tokens;
  }
  return {
    messages: [...leading, ...kept],
    dropped: messages.length - leading.length - kept.length,
    before,
    after,
    tools: toolCost,
    total: after + toolCost,
    fits: after + toolCost <= limit,
  };
}
