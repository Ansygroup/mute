import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Lanes } from '../lanes.ts';
import { runGatedOrchestration, type GatedRun } from './caller.ts';
import { orchestratorEnabled } from './flag.ts';
import { tokenCeiling } from './limits.ts';
import {
  awaitTurnOutcome,
  evidenceFromReport,
  parseRunRequest,
  RunRequestError,
  type TurnRow,
} from './route-core.ts';
import { enqueueWorkerTurn, workerPrompt, type EnqueueWorker } from './turns.ts';

/**
 * The route that starts an orchestrated run, capped at three tasks and behind
 * the flag (`docs/orchestrator-glue.md` step 7). This is the caller the gated
 * caller in `caller.ts` was built for: each worker is an ordinary background
 * turn in a session of its own, its spend is read back from the turn's
 * `prompt_tokens`/`completion_tokens` columns, and a worker whose provider
 * reported no usage is unmeasured, which stops the run rather than pricing
 * it as free.
 *
 * A run outlives one request, so starting answers 202 with the run id and the
 * result is read back by id. The registry is in memory: a restart forgets the
 * result, never the turns, whose rows keep the `orchestrator:<runId>:` source
 * prefix. Stopping aborts the run and, when the composition supplies it,
 * cancels the run's turns by that prefix, so Stop reaches the workers and
 * not only the waiting.
 */

export interface OrchestratorRouteDeps {
  pool: Pool;
  ownerId: string;
  lanes: Lanes;
  /** Directory runs own; each run gets a folder under it. */
  runRoot: string;
  /** Enqueues a worker turn, as `enqueueTurn` in `thread.ts` does. */
  enqueue: EnqueueWorker;
  /**
   * Cancels every turn of a run by its source prefix, owner-scoped, as
   * `cancelTurns` with a `sourcePrefix` scope does. Without it, stopping a
   * run stops the gate and the waiting, and a queued worker turn can still
   * run; the composition is expected to supply it.
   */
  cancelRun?: (sourcePrefix: string) => Promise<void>;
  env?: NodeJS.ProcessEnv;
}

type RunState =
  | { status: 'running'; tasks: string[] }
  | { status: 'finished'; tasks: string[]; result: GatedRun }
  | { status: 'failed'; tasks: string[]; error: string };

export function createOrchestratorRoute(deps: OrchestratorRouteDeps) {
  const runs = new Map<string, { state: RunState; stop: AbortController }>();

  async function startRun(body: unknown): Promise<{ runId: string; tasks: string[] }> {
    if (!orchestratorEnabled(deps.env)) {
      const error = new Error(
        'The orchestrator is off: set MUTE_ORCHESTRATOR=on to run workers.',
      ) as Error & { statusCode: number };
      error.statusCode = 403;
      throw error;
    }
    const request = parseRunRequest(body);
    const runId = randomUUID();
    const tokens = Math.min(
      request.tokensCeiling ?? tokenCeiling(deps.env),
      tokenCeiling(deps.env),
    );
    // The request ceiling is validated against the task count in
    // `parseRunRequest`; the deployment ceiling can still be the smaller one.
    // Refuse before anything is enqueued rather than letting the gate refuse
    // every worker for a ceiling that cannot start them.
    if (tokens < request.tasks.length) {
      const error = new Error(
        `The tokens ceiling of ${tokens} cannot start ${request.tasks.length} task(s); each worker reserves at least one token.`,
      ) as Error & { statusCode: number };
      error.statusCode = 400;
      throw error;
    }
    // One session per task, kept across attempts, so a retry continues where
    // its first attempt wrote instead of queueing behind the owner's chat.
    const sessions = new Map(request.tasks.map((task) => [task.id, randomUUID()]));
    const stop = new AbortController();
    const entry: { state: RunState; stop: AbortController } = {
      state: { status: 'running', tasks: request.tasks.map((task) => task.id) },
      stop,
    };
    runs.set(runId, entry);
    const work = runGatedOrchestration({
      runId,
      tasks: request.tasks,
      runRoot: join(deps.runRoot, runId),
      lanes: deps.lanes,
      env: deps.env,
      signal: stop.signal,
      // Free-only: `parseRunRequest` refuses a positive dollars ceiling until a
      // priced route supplies `dollarsPerToken`, so dollars here is always zero
      // and no worker is priced at $0 under a ceiling that caps nothing.
      ceilings: { dollars: request.dollarsCeiling, calls: request.tasks.length, tokens },
      estimatePerWorker: {
        dollars: 0,
        calls: 1,
        // Floor, not ceil: estimates must sum within the ceiling (10 tokens over
        // 3 tasks estimates 3+3+3, not 4+4+4 with the third worker refused).
        // The ceiling is at least the task count, so this is at least one.
        tokens: Math.floor(tokens / request.tasks.length),
      },
      evidenceOf: (_task, outcome) => evidenceFromReport(outcome.text),
      enqueue: (task, attempt, sourceId) =>
        enqueueWorkerTurn(
          workerPrompt(task, attempt),
          sourceId,
          sessions.get(task.id) ?? randomUUID(),
          deps.enqueue,
        ),
      awaitTurn: (turnId, signal) =>
        awaitTurnOutcome(
          async (id, ownerId) =>
            (
              await deps.pool.query<TurnRow>(
                `SELECT t.status, t.prompt_tokens, t.completion_tokens,
                        (SELECT m.text FROM messages m
                          WHERE m.turn_id = t.id AND m.owner_id = t.owner_id
                            AND m.role = 'assistant'
                          ORDER BY m.created_at DESC LIMIT 1) AS text
                   FROM turns t WHERE t.id = $1 AND t.owner_id = $2`,
                [id, ownerId],
              )
            ).rows[0],
          turnId,
          deps.ownerId,
          signal,
        ),
    });
    void work.then(
      (result) => {
        entry.state = { status: 'finished', tasks: entry.state.tasks, result };
      },
      (error: unknown) => {
        entry.state = {
          status: 'failed',
          tasks: entry.state.tasks,
          error: error instanceof Error ? error.message : String(error),
        };
      },
    );
    return { runId, tasks: entry.state.tasks };
  }

  async function stopRun(runId: string): Promise<boolean> {
    const entry = runs.get(runId);
    if (!entry || entry.state.status !== 'running') return false;
    entry.stop.abort();
    await deps.cancelRun?.(`orchestrator:${runId}:`);
    return true;
  }

  function registerRoutes(app: FastifyInstance) {
    app.post('/api/orchestrator/runs', async (request, reply) => {
      try {
        const started = await startRun(request.body);
        return reply.code(202).send(started);
      } catch (error) {
        const statusCode =
          error instanceof RunRequestError
            ? error.statusCode
            : ((error as { statusCode?: number }).statusCode ?? 500);
        return reply
          .code(statusCode)
          .send({ error: error instanceof Error ? error.message : String(error) });
      }
    });
    app.get('/api/orchestrator/runs/:runId', async (request, reply) => {
      const { runId } = request.params as { runId: string };
      const entry = runs.get(runId);
      if (!entry) return reply.code(404).send({ error: `No run ${runId} in this process.` });
      return reply.send({ runId, ...entry.state });
    });
    app.post('/api/orchestrator/runs/:runId/stop', async (request, reply) => {
      const { runId } = request.params as { runId: string };
      const stopped = await stopRun(runId);
      return reply.code(stopped ? 202 : 404).send({ runId, stopped });
    });
  }

  return { startRun, stopRun, registerRoutes };
}
