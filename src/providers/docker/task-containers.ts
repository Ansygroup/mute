import { mkdirSync } from 'node:fs';
import { logFailure } from '../../ports/failure-log.ts';
import {
  containerAction,
  taskContainerPrefix,
  taskContainerPlan,
  type TaskContainerLimits,
  type TaskContainerPlan,
} from '../../shared/container-per-task.ts';

export type DockerRun = (
  args: string[],
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export interface TaskContainerOptions {
  run: DockerRun;
  image: string;
  workspaceRoot: string;
  toolsVolume: string;
  networkName: string;
  /** The deployment's workspace budget, carried to the container the task runs in. */
  memory?: string;
  cpus?: string;
  now?: () => number;
  makeDir?: (path: string) => void;
}

export interface TaskContainer {
  plan: TaskContainerPlan;
  action: 'create' | 'reuse' | 'recreate';
}

export interface TaskContainers {
  ensure(
    input: { threadId: string; taskId: string; limits: TaskContainerLimits },
    options?: { recreate?: boolean },
  ): Promise<TaskContainer>;
  remove(name: string): Promise<void>;
  has(name: string): boolean;
}

export function createTaskContainers(options: TaskContainerOptions): TaskContainers {
  const live = new Map<string, TaskContainerPlan>();
  const now = options.now ?? (() => Date.now());
  const makeDir =
    options.makeDir ?? ((path: string) => mkdirSync(path, { recursive: true, mode: 0o700 }));
  return {
    async ensure(input, settings = {}) {
      const plan = taskContainerPlan({
        ...input,
        workspaceRoot: options.workspaceRoot,
        image: options.image,
        toolsVolume: options.toolsVolume,
        networkName: options.networkName,
        ...(options.memory ? { memory: options.memory } : {}),
        ...(options.cpus ? { cpus: options.cpus } : {}),
        now: now(),
      });
      const action = settings.recreate
        ? live.has(plan.name)
          ? 'recreate'
          : 'create'
        : containerAction(live.get(plan.name), plan);
      if (action !== 'reuse') {
        for (const path of plan.create) makeDir(path);
        if (action === 'recreate') await options.run(['rm', '-f', plan.name]);
        const started = await options.run(plan.argv);
        if (started.exitCode)
          throw new Error(
            `Mute could not start this task's container: ${
              started.stderr.trim() || `docker exited with code ${started.exitCode}`
            }.`,
          );
      }
      live.set(plan.name, plan);
      return { plan, action };
    },
    async remove(name) {
      live.delete(name);
      const removed = await options.run(['rm', '-f', name]);
      if (removed.exitCode && !/no such container/i.test(removed.stderr))
        throw new Error(
          `Mute could not remove the task container: ${
            removed.stderr.trim() || `docker exited with code ${removed.exitCode}`
          }.`,
        );
    },
    has(name) {
      return live.has(name);
    },
  };
}

export async function endTask(options: {
  abort(): void;
  settled: Promise<unknown>;
  remove(): Promise<void>;
  drainMs?: number;
}): Promise<'drained' | 'forced'> {
  const drainMs = options.drainMs ?? 8000;
  options.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drained = await Promise.race([
    options.settled.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), drainMs);
    }),
  ]);
  if (timer) clearTimeout(timer);
  await options.remove();
  return drained ? 'drained' : 'forced';
}

export async function sweepTaskContainers(options: {
  run: DockerRun;
  maxAgeMs: number;
  now?: () => number;
}): Promise<string[]> {
  const now = options.now?.() ?? Date.now();
  const listed = await options.run([
    'ps',
    '-a',
    '--filter',
    'label=mute.task',
    '--format',
    '{{.Names}}\t{{.Label "mute.created"}}',
  ]);
  if (listed.exitCode)
    throw new Error(`Mute could not list task containers: ${listed.stderr.trim()}.`);
  const stale: string[] = [];
  for (const line of listed.stdout.split('\n')) {
    if (!line.trim()) continue;
    const [name, created] = line.split('\t');
    if (!name || !name.startsWith(taskContainerPrefix)) continue;
    const started = Number(created);
    if (!Number.isFinite(started) || now - started > options.maxAgeMs) stale.push(name);
  }
  const removed: string[] = [];
  for (const name of stale) {
    const result = await options.run(['rm', '-f', name]);
    if (!result.exitCode || /no such container/i.test(result.stderr)) removed.push(name);
  }
  return removed;
}

export function startTaskContainerSweep(options: {
  run: DockerRun;
  maxAgeMs: number;
  now?: () => number;
  log?: (event: string, error: unknown) => void;
}): void {
  const log = options.log ?? ((event, error) => logFailure(event, error));
  void sweepTaskContainers(options).catch((error) => {
    log('task_container_sweep_failed', error);
  });
}
