import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { taskContainerPlan, type TaskContainerLimits } from '../src/shared/container-per-task.ts';
import { taskLimits } from '../src/shared/task-limits.ts';
import {
  createTaskContainers,
  endTask,
  sweepTaskContainers,
} from '../src/providers/docker/task-containers.ts';

const enabled = process.env.MUTE_DOCKER_TESTS === '1';
const skip = !enabled && 'set MUTE_DOCKER_TESTS=1 to run the docker cases';
const image = process.env.MUTE_WORKSPACE_IMAGE ?? 'mute-local-workspace';
const networkName = process.env.MUTE_WORKSPACE_NETWORK ?? 'mute-local_default';

function docker(args: string[]) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', exitCode: result.status ?? 1 };
}

function root() {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'container-per-task-'));
  mkdirSync(join(workspaceRoot, 'thread-1', 'tasks', 'task-1', 'drafts'), { recursive: true });
  mkdirSync(join(workspaceRoot, 'thread-1', 'shared'), { recursive: true });
  writeFileSync(join(workspaceRoot, 'thread-1', 'note.txt'), 'thread');
  return workspaceRoot;
}

const containers = (workspaceRoot: string) =>
  createTaskContainers({
    run: async (args) => docker(args),
    image,
    workspaceRoot,
    toolsVolume: process.env.MUTE_WORKSPACE_TOOLS_VOLUME ?? 'mute-local_workspace-tools',
    networkName,
  });

function inside(user: string, name: string, workdir: string, script: string) {
  return docker(['exec', '--user', user, '--workdir', workdir, name, '/bin/sh', '-c', script]);
}

async function withTask(
  limits: TaskContainerLimits,
  body: (name: string, workdir: string, user: string) => Promise<void>,
) {
  const workspaceRoot = root();
  const tasks = containers(workspaceRoot);
  const started = await tasks.ensure({ threadId: 'thread-1', taskId: 'task-1', limits });
  try {
    await body(started.plan.name, started.plan.workdir, started.plan.user);
  } finally {
    await tasks.remove(started.plan.name);
  }
}

test('container per task (docker): a quiet task has no network at all', { skip }, async () => {
  await withTask(taskLimits([]), async (name, workdir, user) => {
    const connect = inside(
      user,
      name,
      workdir,
      'timeout 5 sh -c "echo > /dev/tcp/1.1.1.1/443" || echo NET-BLOCKED',
    );
    assert.match(connect.stdout, /NET-BLOCKED/);
    const resolve = inside(user, name, workdir, 'getent hosts example.com || echo DNS-BLOCKED');
    assert.match(resolve.stdout, /DNS-BLOCKED/);
  });
});

test(
  'container per task (docker): a task that declared a tool reaching out from the server stays offline',
  { skip },
  async () => {
    // The browser resolves names in the server, so the box has nothing that needs a route out.
    await withTask(taskLimits(['bash', 'browser']), async (name, workdir, user) => {
      const connect = inside(
        user,
        name,
        workdir,
        'timeout 5 sh -c "echo > /dev/tcp/1.1.1.1/443" || echo NET-BLOCKED',
      );
      assert.match(connect.stdout, /NET-BLOCKED/);
      const resolve = inside(user, name, workdir, 'getent hosts example.com || echo DNS-BLOCKED');
      assert.match(resolve.stdout, /DNS-BLOCKED/);
    });
  },
);

test(
  'container per task (docker): a task whose limits attach the network reaches it',
  { skip },
  async () => {
    await withTask({ network: true, paths: null }, async (name, workdir, user) => {
      const resolve = inside(user, name, workdir, 'getent hosts example.com && echo DNS-OK');
      assert.match(resolve.stdout, /DNS-OK/);
    });
  },
);

test(
  'container per task (docker): the task folder is the only writable workspace path',
  { skip },
  async () => {
    await withTask(taskLimits([]), async (name, workdir, user) => {
      assert.match(
        inside(user, name, workdir, 'echo hi > drafts/ok.txt && echo TASK-OK').stdout,
        /TASK-OK/,
      );
      assert.doesNotMatch(inside(user, name, workdir, 'echo no > /etc/mute.txt').stdout, /no/);
      assert.notEqual(inside(user, name, workdir, 'echo no > /etc/mute.txt').exitCode, 0);
      assert.notEqual(
        inside(user, name, workdir, 'echo no > /workspace/thread-1/note.txt').exitCode,
        0,
      );
      assert.match(
        inside(user, name, workdir, 'echo hi > /workspace/thread-1/shared/ok.txt && echo SHARED-OK')
          .stdout,
        /SHARED-OK/,
      );
    });
  },
);

test(
  'container per task (docker): a paths limit keeps the rest of the task folder read-only',
  { skip },
  async () => {
    await withTask(taskLimits(['files'], { paths: ['drafts'] }), async (name, workdir, user) => {
      assert.match(inside(user, name, workdir, 'echo hi > drafts/ok.txt && echo OK').stdout, /OK/);
      assert.notEqual(inside(user, name, workdir, 'echo no > outputs.txt').exitCode, 0);
    });
  },
);

test(
  'container per task (docker): ending a task stops an in-flight exec and removes the container',
  { skip },
  async () => {
    const workspaceRoot = root();
    const tasks = containers(workspaceRoot);
    const started = await tasks.ensure({
      threadId: 'thread-1',
      taskId: 'task-1',
      limits: taskLimits([]),
    });
    const exec = spawn('docker', [
      'exec',
      '--user',
      started.plan.user,
      '--workdir',
      started.plan.workdir,
      started.plan.name,
      '/bin/sh',
      '-c',
      'sleep 300',
    ]);
    const ended = new Promise<void>((resolve) => exec.on('close', () => resolve()));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const outcome = await endTask({
      abort: () => {
        exec.kill('SIGTERM');
      },
      settled: ended,
      remove: () => tasks.remove(started.plan.name),
      drainMs: 10_000,
    });
    assert.ok(['drained', 'forced'].includes(outcome));
    assert.doesNotMatch(
      docker(['ps', '-a', '--format', '{{.Names}}']).stdout,
      new RegExp(started.plan.name),
    );
  },
);

test('container per task (docker): a cold start stays inside its budget', { skip }, async (t) => {
  const workspaceRoot = root();
  const tasks = containers(workspaceRoot);
  const plan = taskContainerPlan({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
    workspaceRoot,
    image,
    toolsVolume: process.env.MUTE_WORKSPACE_TOOLS_VOLUME ?? 'mute-local_workspace-tools',
    networkName,
    now: Date.now(),
  });
  // 5000 ms is the budget on the owner's machine. A shared CI runner boots this container while
  // other jobs compete for the same CPU, and a cold-start assertion that flakes is the red everyone
  // learns to ignore - the failure this suite exists to prevent. CI widens every harness wait by
  // CI_TIMEOUT_MULT (see check.yml), so the budget widens with it.
  const budgetMs = 5000 * Number(process.env.CI_TIMEOUT_MULT ?? 1);
  const started = Date.now();
  await tasks.ensure({ threadId: 'thread-1', taskId: 'task-1', limits: taskLimits([]) });
  inside(plan.user, plan.name, plan.workdir, 'true');
  const coldStartMs = Date.now() - started;
  await tasks.remove(plan.name);
  t.diagnostic(`cold start ${coldStartMs} ms, budget ${budgetMs} ms`);
  assert.ok(
    coldStartMs < budgetMs,
    `cold start took ${coldStartMs} ms, past the ${budgetMs} ms budget`,
  );
});

test(
  'container per task (docker): the sweep clears containers left by a crash',
  { skip },
  async () => {
    const workspaceRoot = root();
    const tasks = containers(workspaceRoot);
    const started = await tasks.ensure({
      threadId: 'thread-1',
      taskId: 'task-1',
      limits: taskLimits([]),
    });
    const removed = await sweepTaskContainers({
      run: async (args) => docker(args),
      maxAgeMs: 0,
      now: () => Date.now() + 1000,
    });
    assert.ok(removed.includes(started.plan.name));
    assert.doesNotMatch(
      docker(['ps', '-a', '--format', '{{.Names}}']).stdout,
      new RegExp(started.plan.name),
    );
  },
);
