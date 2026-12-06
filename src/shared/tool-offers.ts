export interface ToolOffer {
  name: string;
  /** What the tool can do, as the caller declares it. A tool with no needs is always shown. */
  needs: readonly string[];
}

/**
 * Queue item K9: show only the tools a task needs. A tool is shown when every need it declares is
 * one the task asked for. Order follows the offer list, so the caller decides it.
 */
export function toolsForTask(tools: readonly ToolOffer[], needs: readonly string[]): string[] {
  const wanted = new Set(needs);
  return tools
    .filter((tool) => tool.needs.every((need) => wanted.has(need)))
    .map((tool) => tool.name);
}

/** The needs no offered tool covers, so a task never runs missing an ability it asked for. */
export function uncoveredNeeds(tools: readonly ToolOffer[], needs: readonly string[]): string[] {
  const covered = new Set(tools.flatMap((tool) => tool.needs));
  return needs.filter((need) => !covered.has(need));
}
