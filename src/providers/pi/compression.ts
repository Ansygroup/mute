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
