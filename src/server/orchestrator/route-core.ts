/**
 * The pure half of the orchestrator route: what a run request may contain, how a
 * worker's evidence is read out of its report, and how a finished turn row becomes
 * an outcome. No database, no queue and no model here, so each rule is testable
 * without a deployment; `route.ts` supplies the machinery.
 *
 * The cap is three tasks, as `docs/orchestrator-glue.md` step 7 states: a route
 * that can start an unbounded run is a spending button, not a caller.
 */

export const maxRunTasks = 3;

export interface RunTaskInput {
  id: string;
  title: string;
  approach: string;
}

export interface RunRequest {
  tasks: RunTaskInput[];
  /** Dollars the whole run may spend. Zero, the default, is free-only. */
  dollarsCeiling: number;
  /** Tokens the whole run may spend, when the request narrows the deployment ceiling. */
  tokensCeiling?: number;
}

export class RunRequestError extends Error {
  readonly statusCode = 400;
}

const taskId = /^[a-z0-9][a-z0-9-]{0,63}$/;

function bounded(value: unknown, field: string, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    throw new RunRequestError(`A run task needs a ${field} of 1 to ${limit} characters.`);
  return value.trim();
}

/** Parses a run request, refusing anything the route would have to guess at. */
export function parseRunRequest(body: unknown): RunRequest {
  if (!body || typeof body !== 'object') throw new RunRequestError('A run needs a task list.');
  const input = body as { tasks?: unknown; dollarsCeiling?: unknown; tokensCeiling?: unknown };
  if (!Array.isArray(input.tasks) || input.tasks.length === 0)
    throw new RunRequestError('A run needs at least one task.');
  if (input.tasks.length > maxRunTasks)
    throw new RunRequestError(
      `A run is capped at ${maxRunTasks} tasks; this request named ${input.tasks.length}.`,
    );
  const seen = new Set<string>();
  const tasks = input.tasks.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new RunRequestError('A run task is an object.');
    const task = entry as { id?: unknown; title?: unknown; approach?: unknown };
    const id = bounded(task.id, 'id', 64);
    if (!taskId.test(id)) throw new RunRequestError(`Task id ${id} is not a short lowercase slug.`);
    if (seen.has(id)) throw new RunRequestError(`Task id ${id} is named twice in one run.`);
    seen.add(id);
    return {
      id,
      title: bounded(task.title, 'title', 200),
      approach: bounded(task.approach, 'approach', 4000),
    };
  });
  const dollarsCeiling = input.dollarsCeiling ?? 0;
  if (typeof dollarsCeiling !== 'number' || !Number.isFinite(dollarsCeiling) || dollarsCeiling < 0)
    throw new RunRequestError(
      'The dollars ceiling is a number of zero or more; zero is free-only.',
    );
  // The route supplies no `dollarsPerToken`, so a positive dollars ceiling would
  // cap nothing and settle every worker at $0: false assurance, refused until a
  // priced route wires a real price in. Zero (free-only) is the honest default.
  if (dollarsCeiling > 0)
    throw new RunRequestError(
      'A priced run is not wired: the dollars ceiling must be zero (free-only) until the route supplies a dollars-per-token price.',
    );
  let tokensCeiling: number | undefined;
  if (input.tokensCeiling !== undefined) {
    if (
      typeof input.tokensCeiling !== 'number' ||
      !Number.isFinite(input.tokensCeiling) ||
      input.tokensCeiling <= 0
    )
      throw new RunRequestError('The tokens ceiling, when named, is a positive number.');
    tokensCeiling = Math.floor(input.tokensCeiling);
    // Each worker reserves at least one token, so a ceiling below the task count
    // (including a sub-1 value that floors to zero) can only refuse every worker
    // at the gate. That is a bad request, answered here instead of at the gate.
    if (tokensCeiling < tasks.length)
      throw new RunRequestError(
        `The tokens ceiling of ${tokensCeiling} cannot start ${tasks.length} task(s); each worker reserves at least one token.`,
      );
  }
  return { tasks, dollarsCeiling, ...(tokensCeiling === undefined ? {} : { tokensCeiling }) };
}

/**
 * Evidence references a worker named in its report, one `Evidence:` line each.
 * A report with no such line has no evidence and counts as unverified; the
 * route never invents a reference the worker did not write.
 */
export function evidenceFromReport(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split('\n')) {
    const match = /^\s*Evidence:\s*(\S.*)$/i.exec(line);
    if (match?.[1]?.trim()) found.push(match[1].trim());
  }
  return found;
}

/** One turn row as the route reads it back, owner-scoped by the query that fetched it. */
export interface TurnRow {
  status: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  text: string | null;
}

export interface TurnOutcomeLike {
  status: string;
  promptTokens: number;
  completionTokens: number;
  text: string;
  unmeasured?: boolean;
}

export const finishedTurnStatuses = ['succeeded', 'failed', 'cancelled', 'waiting'] as const;

/**
 * A finished row as an outcome. Either token column null means the provider
 * reported no complete usage: that is unmeasured, never zero and never priced
 * with the missing side counted as zero, so the cost gate stops the run instead
 * of undercounting the worker. A negative or non-finite count is not a
 * measurement either.
 */
export function outcomeFromRow(row: TurnRow): TurnOutcomeLike {
  const prompt = row.prompt_tokens;
  const completion = row.completion_tokens;
  const measured =
    prompt !== null &&
    completion !== null &&
    Number.isFinite(prompt) &&
    prompt >= 0 &&
    Number.isFinite(completion) &&
    completion >= 0;
  return {
    status: row.status,
    text: row.text ?? '',
    promptTokens: measured ? (prompt ?? 0) : 0,
    completionTokens: measured ? (completion ?? 0) : 0,
    ...(measured ? {} : { unmeasured: true }),
  };
}

export type QueryTurn = (turnId: string, ownerId: string) => Promise<TurnRow | undefined>;

/**
 * Watches one worker turn until it finishes, reading only the owner's row.
 * The query is injected so the owner scope is the caller's one statement,
 * and so this half stays testable without a database.
 */
export async function awaitTurnOutcome(
  query: QueryTurn,
  turnId: string,
  ownerId: string,
  signal: AbortSignal,
  options: { intervalMs?: number; timeoutMs?: number } = {},
): Promise<TurnOutcomeLike> {
  const intervalMs = options.intervalMs ?? 500;
  const deadline = Date.now() + (options.timeoutMs ?? 10 * 60 * 1000);
  for (;;) {
    const row = await query(turnId, ownerId);
    if (!row) throw new Error(`No turn ${turnId} to read for this owner.`);
    if ((finishedTurnStatuses as readonly string[]).includes(row.status))
      return outcomeFromRow(row);
    if (signal.aborted) throw new Error(`The turn ${turnId} was stopped while it was running.`);
    if (Date.now() > deadline) throw new Error(`The turn ${turnId} did not finish in time.`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
