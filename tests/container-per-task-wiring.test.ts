import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createAgentRuntime } from '../src/runtime/index.ts';
import type { Agent, RuntimeContext } from '../src/ports/agent.ts';
import type { Workspace } from '../src/ports/computer.ts';
import { fakeComputer } from './runtime-fixtures.ts';
import { runWorkspaceCommand } from '../src/providers/docker/command.ts';
import { createDockerWorkspace } from '../src/providers/docker/index.ts';
import {
  startTaskContainerSweep,
  type DockerRun,
  type TaskContainers,
} from '../src/providers/docker/task-containers.ts';
import { containerWorkspace, taskContainerAdapters } from '../src/providers/docker/adapters.ts';
import { containerUser, taskContainerPlan } from '../src/shared/container-per-task.ts';
import { taskLimits } from '../src/shared/task-limits.ts';

const root = '/data/workspaces';
const defaults = {
  image: 'mute-local-workspace',
  toolsVolume: 'mute-local_workspace-tools',
  networkName: 'mute-local_default',
};
const workspacePath = `${root}/thread-1`;

type Reply = { stdout?: string; stderr?: string; code?: number };

function fakeSpawn(reply: (args: string[]) => Reply = () => ({})) {
  const calls: string[][] = [];
  const stdins: string[] = [];
  const spawn = (command: string, args: string[]) => {
    calls.push([command, ...args]);
    const index = calls.length - 1;
    stdins[index] = '';
    const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    child.stdin = stdin;
    child.stdout = stdout;
    child.stderr = stderr;
    child.kill = () => {};
    const answer = reply(args);
    let sent = false;
    stdin.on('data', (chunk) => {
      stdins[index] += chunk;
      if (sent) return;
      sent = true;
      if (answer.stderr) stderr.write(answer.stderr);
      if (answer.stdout) stdout.write(answer.stdout);
      setTimeout(() => child.emit('close', answer.code ?? 0), 5);
    });
    return child;
  };
  return { calls, stdins, spawn };
}

const exited = () => ({
  stdout: `${JSON.stringify({ type: 'exit', code: 0, reason: null })}\n`,
});

function fakeContainers(
  plan = taskContainerPlan({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
    workspaceRoot: root,
    ...defaults,
    now: 1_766_000_000_000,
  }),
) {
  const ensured: (boolean | undefined)[] = [];
  const removed: string[] = [];
  const containers: TaskContainers = {
    async ensure(_input, options) {
      ensured.push(options?.recreate);
      return { plan, action: options?.recreate ? 'recreate' : 'create' };
    },
    async remove(name) {
      removed.push(name);
    },
    has: () => true,
  };
  return { containers, ensured, removed, plan };
}

test('container per task wiring: a task container name is accepted, anything else is not', async () => {
  const spawn = fakeSpawn(exited);
  await runWorkspaceCommand({
    container: 'mute-task-thread-1-task-1-0123abcd',
    threadId: 'thread-1',
    args: ['true'],
    spawn: spawn.spawn as never,
  });
  assert.equal(spawn.calls[0][0], 'docker');
  assert.ok(spawn.calls[0].includes('mute-task-thread-1-task-1-0123abcd'));
  await assert.rejects(
    runWorkspaceCommand({ container: 'nod-other', threadId: 'thread-1', args: ['true'] }),
    /must identify a Mute workspace/,
  );
});

test('container per task wiring: the task workdir reaches the docker exec argv', async () => {
  const spawn = fakeSpawn(exited);
  await runWorkspaceCommand({
    container: 'mute-task-thread-1-task-1-0123abcd',
    threadId: 'thread-1',
    args: ['true'],
    workdir: '/workspace/thread-1/tasks/task-1',
    spawn: spawn.spawn as never,
  });
  const args = spawn.calls[0];
  assert.equal(args[args.indexOf('--workdir') + 1], '/workspace/thread-1/tasks/task-1');
});

test('container per task wiring: a task exec lands in its own container, not the shared one', async () => {
  const spawn = fakeSpawn(exited);
  const fake = fakeContainers();
  const workspace = createDockerWorkspace({
    container: 'mute-workspace',
    workspaceRoot: root,
    containers: fake.containers,
    taskDefaults: defaults,
    spawn: spawn.spawn as never,
  });
  const session = workspace.open({
    threadId: 'thread-1',
    workspacePath,
    signal: new AbortController().signal,
    task: { id: 'task-1', limits: taskLimits([]) },
  });
  assert.equal(session.path, '/workspace/thread-1/tasks/task-1');
  const result = await session.exec('true');
  assert.equal(result.exitCode, 0);
  assert.deepEqual(fake.ensured, [undefined]);
  const args = spawn.calls.at(-1) ?? [];
  assert.ok(args.includes(fake.plan.name));
  assert.ok(!args.includes('mute-workspace'));
  assert.equal(args[args.indexOf('--workdir') + 1], '/workspace/thread-1/tasks/task-1');
  // The exec has to run as the user the container was created as. An exec as a different user
  // cannot write the folders the server made for this task, which is how a green suite of reads
  // hid a sandbox that could not write at all.
  assert.equal(args[args.indexOf('--user') + 1], containerUser());
  assert.equal(fake.plan.user, containerUser());
});

test('container per task wiring: a declared seconds limit travels with the exec request', async () => {
  const spawn = fakeSpawn(exited);
  const fake = fakeContainers();
  const workspace = createDockerWorkspace({
    container: 'mute-workspace',
    workspaceRoot: root,
    containers: fake.containers,
    taskDefaults: defaults,
    spawn: spawn.spawn as never,
  });
  const session = workspace.open({
    threadId: 'thread-1',
    workspacePath,
    signal: new AbortController().signal,
    task: { id: 'task-1', limits: taskLimits([], { seconds: 7 }) },
  });
  const result = await session.exec('true');
  assert.equal(result.exitCode, 0);
  const request = JSON.parse(spawn.stdins.at(-1)?.split('\n')[0] ?? '{}');
  assert.equal(request.sandboxSeconds, 7);
});

test('container per task wiring: the shared container sends no sandbox seconds', async () => {
  const spawn = fakeSpawn(exited);
  const workspace = createDockerWorkspace({
    container: 'mute-workspace',
    workspaceRoot: root,
    spawn: spawn.spawn as never,
  });
  const session = workspace.open({
    threadId: 'thread-1',
    workspacePath,
    signal: new AbortController().signal,
  });
  await session.exec('true');
  const request = JSON.parse(spawn.stdins.at(-1)?.split('\n')[0] ?? '{}');
  assert.ok(!('sandboxSeconds' in request));
});

test('container per task wiring: a container that is gone is created again and the exec retried', async () => {
  let attempt = 0;
  const spawn = fakeSpawn(() => {
    attempt += 1;
    return attempt === 1
      ? { stderr: 'Error: No such container: mute-task-thread-1-task-1-0123abcd', code: 1 }
      : exited();
  });
  const fake = fakeContainers();
  const workspace = createDockerWorkspace({
    container: 'mute-workspace',
    workspaceRoot: root,
    containers: fake.containers,
    taskDefaults: defaults,
    spawn: spawn.spawn as never,
  });
  const session = workspace.open({
    threadId: 'thread-1',
    workspacePath,
    signal: new AbortController().signal,
    task: { id: 'task-1', limits: taskLimits([]) },
  });
  const result = await session.exec('true');
  assert.equal(result.exitCode, 0);
  assert.deepEqual(fake.ensured, [undefined, true]);
  assert.equal(spawn.calls.length, 2);
});

test('container per task wiring: with no task containers the session keeps the shared container', async () => {
  const spawn = fakeSpawn(exited);
  const workspace = createDockerWorkspace({
    container: 'mute-workspace',
    workspaceRoot: root,
    spawn: spawn.spawn as never,
  });
  const session = workspace.open({
    threadId: 'thread-1',
    workspacePath,
    signal: new AbortController().signal,
    task: { id: 'task-1', limits: taskLimits([]) },
  });
  assert.equal(session.path, '/workspace/thread-1');
  assert.equal(session.endTask, undefined);
  await session.exec('true');
  assert.ok(spawn.calls.at(-1)?.includes('mute-workspace'));
  // The shared container runs as the image's user, so its exec does too: taking the host's uid
  // here would leave the owner unable to write the tools volume the image owns.
  const shared = spawn.calls.at(-1) ?? [];
  assert.equal(shared[shared.indexOf('--user') + 1], 'node');
});

test('container per task wiring: ending a task removes its container and refuses more work', async () => {
  const spawn = fakeSpawn(exited);
  const fake = fakeContainers();
  const workspace = createDockerWorkspace({
    container: 'mute-workspace',
    workspaceRoot: root,
    containers: fake.containers,
    taskDefaults: defaults,
    spawn: spawn.spawn as never,
  });
  const session = workspace.open({
    threadId: 'thread-1',
    workspacePath,
    signal: new AbortController().signal,
    task: { id: 'task-1', limits: taskLimits([]) },
  });
  await session.exec('true');
  assert.equal(await session.endTask?.(), 'drained');
  assert.deepEqual(fake.removed, [fake.plan.name]);
  assert.equal(session.available?.(), false);
  await assert.rejects(session.exec('true'), /This task has ended/);
  assert.equal(await session.endTask?.(), 'closed');
});

test('container per task wiring: the boot sweep runs and reports its own failure', async () => {
  const calls: string[][] = [];
  const run: DockerRun = async (args) => {
    calls.push(args);
    return { stdout: '', stderr: 'daemon down', exitCode: 1 };
  };
  const logged: string[] = [];
  startTaskContainerSweep({
    run,
    maxAgeMs: 1000,
    log: (event) => logged.push(event),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls[0][0], 'ps');
  assert.deepEqual(logged, ['task_container_sweep_failed']);
});

test('container per task wiring: MUTE_TASK_CONTAINERS=off falls back to the shared container', () => {
  const calls: string[][] = [];
  const run: DockerRun = async (args) => {
    calls.push(args);
    return { stdout: '', stderr: '', exitCode: 0 };
  };
  assert.deepEqual(taskContainerAdapters({ MUTE_TASK_CONTAINERS: 'off' }, root, run), {});
  assert.deepEqual(calls, []);

  const enabled = taskContainerAdapters({ MUTE_TASK_CONTAINERS: 'on' }, root, run);
  assert.ok(enabled.containers);
  assert.deepEqual(enabled.taskDefaults, {
    image: 'mute-local-workspace',
    toolsVolume: 'mute-local_workspace-tools',
    networkName: 'mute-local_default',
    memory: '1024m',
    cpus: '2',
  });
  assert.equal(calls[0][0], 'ps');

  const custom = taskContainerAdapters(
    { WORKSPACE_IMAGE: 'custom-image', WORKSPACE_TOOLS_VOLUME: 'custom-tools' },
    root,
    run,
  );
  assert.equal(custom.taskDefaults?.image, 'custom-image');
  assert.equal(custom.taskDefaults?.toolsVolume, 'custom-tools');
});
function recordingWorkspace() {
  const opened: Array<Parameters<Workspace['open']>[0]> = [];
  let ended = 0;
  const workspace: Workspace = {
    open: (input) => {
      opened.push(input);
      return {
        path: '/fixture/workspace',
        instructions: 'Fixture workspace only.',
        exec: async () => ({ exitCode: 0 }),
        endTask: async () => {
          ended += 1;
          return 'closed' as const;
        },
      };
    },
    writeArtifact: async () => {},
    readArtifact: async () => new Uint8Array(),
    dispose: () => {},
  };
  return { workspace, opened, ended: () => ended };
}

async function taskTurn(options: { workspace: Workspace; ending?: 'succeeded' | 'failed' }) {
  const directory = await mkdtemp(join(tmpdir(), 'container-per-task-turn-'));
  const task = {
    id: `task-${randomUUID().slice(0, 8)}`,
    title: 'Synthetic task',
    brief: 'Do the synthetic task.',
    doneWhen: 'The synthetic task is done.',
    revision: 1,
    tools: ['files'],
  };
  const agent: Agent = {
    open: async (session) => ({
      resumed: false,
      prompt: async () => {
        session.onEvent({ type: 'message_start' });
        if (options.ending === 'failed') {
          session.onEvent({ type: 'error', message: 'Synthetic failure.' });
          session.onEvent({ type: 'message_end', status: 'failed' });
          return;
        }
        session.onEvent({ type: 'final', text: 'Synthetic answer.' });
        session.onEvent({ type: 'message_end', status: 'succeeded' });
      },
      abort: () => {},
      dispose: () => {},
    }),
    dispose: () => {},
  };
  const context: RuntimeContext = {
    threadId: `thread-${randomUUID().slice(0, 8)}`,
    sessionId: `session-${randomUUID().slice(0, 8)}`,
    turnId: randomUUID(),
    prompt: 'Do the synthetic task.',
    history: [],
    workspacePath: directory,
    signal: new AbortController().signal,
    attachments: [],
    emit: async () => {},
    reply: async () => {},
    delta: () => {},
    publish: async () => {
      throw new Error('Not used');
    },
    requestCredential: async () => ({ handoff: true }),
    integration: async () => ({}),
    manage: async () => ({}),
    taskContext: task,
  };
  const runtime = createAgentRuntime({
    agent,
    computer: fakeComputer(),
    workspace: options.workspace,
  });
  try {
    await runtime.runTurn(context);
    return { task, error: undefined };
  } catch (error) {
    return { task, error };
  } finally {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

test('container per task wiring: the runtime asks for a task workspace with the task id and its limits', async () => {
  const recorded = recordingWorkspace();
  const { task } = await taskTurn({ workspace: recorded.workspace });
  assert.equal(recorded.opened.length, 1);
  assert.deepEqual(recorded.opened[0].task, {
    id: task.id,
    limits: taskLimits(task.tools),
  });
});

test('container per task wiring: the runtime ends the task workspace whether the turn succeeds or fails', async () => {
  for (const ending of ['succeeded', 'failed'] as const) {
    const recorded = recordingWorkspace();
    const { error } = await taskTurn({ workspace: recorded.workspace, ending });
    assert.equal(Boolean(error), ending === 'failed', `${ending} turn reported the wrong outcome`);
    assert.equal(recorded.ended(), 1, `the ${ending} turn left its task container behind`);
  }
});

test('container per task wiring: the adapters build task containers and start the sweep', async () => {
  const calls: string[][] = [];
  const run: DockerRun = async (args) => {
    calls.push(args);
    return { stdout: '', stderr: '', exitCode: 0 };
  };
  const data = await mkdtemp(join(tmpdir(), 'container-per-task-adapters-'));
  const adapters = taskContainerAdapters({ MUTE_TASK_CONTAINERS: 'on' }, data, run);
  assert.ok(adapters.containers, 'no task containers were built');
  assert.deepEqual(adapters.taskDefaults, {
    image: 'mute-local-workspace',
    toolsVolume: 'mute-local_workspace-tools',
    networkName: 'mute-local_default',
    memory: '1024m',
    cpus: '2',
  });
  assert.equal(calls.length, 1, 'the startup sweep did not run');
  assert.deepEqual(calls[0].slice(0, 2), ['ps', '-a']);
  const made = await adapters.containers.ensure({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
  });
  assert.equal(made.action, 'create');
  await rm(data, { recursive: true, force: true });
});

test('container per task wiring: a task gets the workspace budget the deployment declared', async () => {
  const calls: string[][] = [];
  const run: DockerRun = async (args) => {
    calls.push(args);
    return { stdout: '', stderr: '', exitCode: 0 };
  };
  const data = await mkdtemp(join(tmpdir(), 'container-per-task-budget-'));
  const adapters = taskContainerAdapters(
    { MUTE_TASK_CONTAINERS: 'on', MUTE_WORKSPACE_MEMORY: '1536m', MUTE_WORKSPACE_CPUS: '3' },
    data,
    run,
  );
  assert.equal(adapters.taskDefaults?.memory, '1536m');
  assert.equal(adapters.taskDefaults?.cpus, '3');
  const made = await adapters.containers?.ensure({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
  });
  const argv = made?.plan.argv ?? [];
  assert.equal(argv[argv.indexOf('--memory') + 1], '1536m');
  assert.equal(argv[argv.indexOf('--cpus') + 1], '3');
  await rm(data, { recursive: true, force: true });
});

test('container per task wiring: the adapters refuse an empty env', () => {
  const run: DockerRun = async () => ({ stdout: '', stderr: '', exitCode: 0 });
  assert.throws(
    () => taskContainerAdapters({}, '/data', run),
    /need the environment the process started with/,
  );
  assert.throws(
    () =>
      containerWorkspace({
        env: {},
        dataRoot: '/data',
        run,
        spawn: fakeSpawn(exited).spawn as never,
      }),
    /need the environment the process started with/,
  );
});

test('container per task wiring: MUTE_TASK_CONTAINERS=off builds nothing and starts no sweep', () => {
  const calls: string[][] = [];
  const run: DockerRun = async (args) => {
    calls.push(args);
    return { stdout: '', stderr: '', exitCode: 0 };
  };
  assert.deepEqual(taskContainerAdapters({ MUTE_TASK_CONTAINERS: 'off' }, '/data', run), {});
  assert.equal(calls.length, 0);
});

test('container per task wiring: the self-hosted server turns task containers off', async () => {
  // Its runtime proxy allows exec into the two containers it names and refuses
  // POST /containers/create (tests/sandbox.test.ts holds that refusal). A task container would also
  // mount paths that exist only inside the server container, which the host daemon cannot see, so
  // it would start against empty folders. Without this line every self-hosted task that runs a
  // command fails with "Mute could not start this task's container".
  const compose = await readFile(
    new URL('../deployment/self-host/compose.yaml', import.meta.url),
    'utf8',
  );
  assert.match(compose, /^ {6}MUTE_TASK_CONTAINERS: 'off'$/m);
});

test('container per task wiring: the composition factory starts a per-task container from the env', async () => {
  const docker: string[][] = [];
  const run: DockerRun = async (args) => {
    docker.push(args);
    return { stdout: '', stderr: '', exitCode: 0 };
  };
  const spawn = fakeSpawn(exited);
  const dataRoot = await mkdtemp(join(tmpdir(), 'mute-wiring-'));
  try {
    const workspace = containerWorkspace({
      env: { WORKSPACE_IMAGE: 'custom-image', WORKSPACE_CONTAINER: 'mute-workspace-other' },
      dataRoot,
      run,
      spawn: spawn.spawn as never,
    });
    const session = workspace.open({
      threadId: 'thread-1',
      workspacePath: join(dataRoot, 'workspaces', 'thread-1'),
      signal: new AbortController().signal,
      task: { id: 'task-1', limits: taskLimits([]) },
    });
    assert.equal((await session.exec('true')).exitCode, 0);
    const started = docker.find((args) => args.includes('custom-image')) ?? [];
    assert.ok(started.length > 0, 'the env image reaches the container the workspace starts');
    assert.ok(
      started.some((item) => item.startsWith('mute-task-thread-1-task-1-')),
      'the workspace starts a per-task container, not the shared one',
    );
    assert.ok(!started.includes('mute-workspace-other'));
    const exec = spawn.calls.at(-1) ?? [];
    assert.ok(exec.some((item) => item.startsWith('mute-task-thread-1-task-1-')));
    assert.ok(!exec.includes('mute-workspace-other'));
    assert.equal(exec[exec.indexOf('--workdir') + 1], '/workspace/thread-1/tasks/task-1');
    assert.ok(
      docker.some((args) => args[0] === 'ps' && args.includes('label=mute.task')),
      'the boot sweep runs',
    );
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('container per task wiring: two tasks in one thread, and the owner, never share a container', async () => {
  const docker: string[][] = [];
  const run: DockerRun = async (args) => {
    docker.push(args);
    return { stdout: '', stderr: '', exitCode: 0 };
  };
  const spawn = fakeSpawn(exited);
  const dataRoot = await mkdtemp(join(tmpdir(), 'mute-one-thread-'));
  try {
    const workspace = containerWorkspace({
      env: {
        WORKSPACE_IMAGE: 'mute-local-workspace',
        WORKSPACE_CONTAINER: 'mute-workspace-shared',
      },
      dataRoot,
      run,
      spawn: spawn.spawn as never,
    });
    const signal = new AbortController().signal;
    const open = (task?: { id: string }) =>
      workspace.open({
        threadId: 'thread-1',
        workspacePath: join(dataRoot, 'workspaces', 'thread-1'),
        signal,
        ...(task && { task: { id: task.id, limits: taskLimits([]) } }),
      });
    const containerOf = (call: string[]) =>
      call.find((item) => /^mute-(?:workspace|task)-/.test(item));

    await open().exec('true');
    const owner = containerOf(spawn.calls.at(-1) ?? []);
    await open({ id: 'task-1' }).exec('true');
    const first = containerOf(spawn.calls.at(-1) ?? []);
    await open({ id: 'task-2' }).exec('true');
    const second = containerOf(spawn.calls.at(-1) ?? []);

    assert.equal(owner, 'mute-workspace-shared');
    assert.match(first ?? '', /^mute-task-thread-1-task-1-/);
    assert.match(second ?? '', /^mute-task-thread-1-task-2-/);
    assert.notEqual(first, second, 'two tasks in one thread share one container');
    assert.notEqual(first, owner, "a task ran in the owner's container");
    assert.notEqual(second, owner, "a task ran in the owner's container");
    assert.equal(
      docker.filter((args) => args[0] === 'run' && args.includes(first!)).length,
      1,
      'the first task did not start a container of its own',
    );
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('container per task wiring: the composition factory keeps the shared container when the env turns it off', async () => {
  const docker: string[][] = [];
  const run: DockerRun = async (args) => {
    docker.push(args);
    return { stdout: '', stderr: '', exitCode: 0 };
  };
  const spawn = fakeSpawn(exited);
  const workspace = containerWorkspace({
    env: { MUTE_TASK_CONTAINERS: 'off', WORKSPACE_CONTAINER: 'mute-workspace-other' },
    dataRoot: '/data',
    run,
    spawn: spawn.spawn as never,
  });
  const session = workspace.open({
    threadId: 'thread-1',
    workspacePath,
    signal: new AbortController().signal,
    task: { id: 'task-1', limits: taskLimits([]) },
  });
  assert.equal(session.path, '/workspace/thread-1');
  assert.equal(session.endTask, undefined);
  await session.exec('true');
  assert.deepEqual(docker, []);
  assert.ok(spawn.calls.at(-1)?.includes('mute-workspace-other'));
});

test('container per task wiring: the composition factory refuses an empty env', () => {
  assert.throws(
    () =>
      containerWorkspace({
        env: {},
        dataRoot: '/data',
        run: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
        spawn: fakeSpawn(exited).spawn as never,
      }),
    /need the environment the process started with/,
  );
});
