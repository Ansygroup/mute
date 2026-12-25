export interface ExecutionScope {
  threadId: string;
  sessionId: string;
  turnId: string;
  runId: string;
  parentRunId?: string;
  browserId: string;
}

export interface WorkspaceCommandRecord {
  command?: string;
  exitCode?: number;
  output?: string;
}

export interface ExecutionEvent {
  execution: ExecutionScope;
  callId?: string;
  /*
   * The app a call names, and nothing else: a connected app, an MCP server, a desktop app, or local
   * files. Not a page. A browser's last visit is where it last was, not where the call happened,
   * and a fetched URL's host is already the call's own detail, so neither is published here.
   */
  app?: string;
  detail?: string;
  outcome?: string;
  command?: WorkspaceCommandRecord;
}

export interface UsageDetails {
  provider: string;
  category: 'agent' | 'memory' | 'review' | 'tasks' | 'task_classification';
  operation: string;
  attempt?: number;
  model?: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd?: number | null;
  estimateUsd?: number | null;
  pricing?: 'reported' | 'sdk_estimate' | 'unavailable';
}
