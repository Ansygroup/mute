import type { CodingCliImplementer } from '../../ports/coding-cli.ts';

export interface ImplementerSpec {
  implementer: CodingCliImplementer;
  label: string;
  command: string;
  /** Arguments for one non-interactive run. The brief arrives on stdin. */
  args(input: { readOnly: boolean }): string[];
  /** A cheap check that the CLI is installed. */
  probe: string[];
}

// The file surface is fixed: an implementer cannot reach MCP servers, slash commands or another agent's tools. Claude needs its own tool names, and a tool the CLI does not know is a hard failure, so the list stays small.
const claudeTools = 'Read,Grep,Glob,Edit,Write';

export const implementers: Record<CodingCliImplementer, ImplementerSpec> = {
  claude: {
    implementer: 'claude',
    label: 'Claude Code',
    command: 'claude',
    args: ({ readOnly }) => [
      '-p',
      '--output-format',
      'json',
      '--tools',
      claudeTools,
      '--strict-mcp-config',
      '--disallowedTools',
      'mcp__*',
      '--disable-slash-commands',
      '--permission-mode',
      readOnly ? 'plan' : 'acceptEdits',
    ],
    probe: ['--version'],
  },
  codex: {
    implementer: 'codex',
    label: 'Codex CLI',
    command: 'codex',
    args: ({ readOnly }) => [
      'exec',
      '--sandbox',
      readOnly ? 'read-only' : 'workspace-write',
    ],
    probe: ['--version'],
  },
};

export function implementerSpec(implementer: CodingCliImplementer): ImplementerSpec {
  const spec = implementers[implementer];
  if (!spec) throw new Error(`Unknown coding CLI: ${String(implementer)}`);
  return spec;
}
