export declare function promotedBuildFor(input: {
  runs?: { workflow_runs?: unknown[] } | null;
  commit: string;
}): { ok: true; run: Record<string, unknown> } | { ok: false; reason: string; seen: string[] };
