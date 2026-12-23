import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dispatch, type DispatchOptions, type DispatchResult, type TaskSpec } from './dispatch.ts';
import { orchestratorEnabled } from './flag.ts';
import { workerPaths } from './isolation.ts';

export interface OrchestrateOptions {
  tasks: readonly TaskSpec[];
  /** The directory this run owns; every worker gets a tree under it. */
  runRoot: string;
  slots: DispatchOptions['slots'];
  run: DispatchOptions['run'];
  maxAttempts?: number;
  timeoutMs?: number;
  onReport?: DispatchOptions['onReport'];
  env?: NodeJS.ProcessEnv;
}

export interface OrchestratedRun extends DispatchResult {
  /** Task id to the file holding that worker's result, so a caller hands back a path, not a wall of text. */
  files: Record<string, string>;
}

/**
 * Runs the workers of one task list and leaves each result in a file under the run's own root.
 * Off unless the deployment turns the flag on: a run that is not asked for must not write a file
 * or spend a token.
 */
export async function orchestrate(options: OrchestrateOptions): Promise<OrchestratedRun> {
  if (!orchestratorEnabled(options.env))
    throw new Error('The orchestrator is off: set MUTE_ORCHESTRATOR=on to run workers.');
  const result = await dispatch(options.tasks, {
    slots: options.slots,
    run: options.run,
    ...(options.maxAttempts === undefined ? {} : { maxAttempts: options.maxAttempts }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
  });
  const files: Record<string, string> = {};
  for (const report of result.reports) {
    const paths = workerPaths(options.runRoot, report.workerId);
    await mkdir(paths.files, { recursive: true });
    const file = join(paths.files, 'result.md');
    const body = report.reason
      ? `${report.summary}\n\nWhy it stopped: ${report.reason}\n`
      : `${report.summary}\n`;
    await writeFile(file, body);
    files[report.taskId] = file;
  }
  return { ...result, files };
}
