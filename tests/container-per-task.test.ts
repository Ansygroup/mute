import assert from 'node:assert/strict';
import test from 'node:test';
import {
  containerAction,
  execTarget,
  limitsKey,
  taskContainerName,
  taskContainerPlan,
  type TaskContainerLimits,
  type TaskContainerMount,
} from '../src/shared/container-per-task.ts';
import { taskLimits } from '../src/shared/task-limits.ts';
import {
  createTaskContainers,
  endTask,
  sweepTaskContainers,
} from '../src/providers/docker/task-containers.ts';

const base = {
  workspaceRoot: '/data/workspaces',
  image: 'mute-local-workspace',
  toolsVolume: 'mute-local_workspace-tools',
  networkName: 'mute-local_default',
};

const at = 1_766_000_000_000;
const clock = () => at;
const build = (threadId: string, taskId: string, limits: TaskContainerLimits) =>
  taskContainerPlan({ ...base, threadId, taskId, limits, now: at });

function fakeDocker(
  replies: Record<string, { stdout?: string; stderr?: string; exitCode?: number }> = {},
) {
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    const reply = replies[args[0]] ?? {};
    return {
      stdout: reply.stdout ?? '',
      stderr: reply.stderr ?? '',
      exitCode: reply.exitCode ?? 0,
    };
  };
  return { calls, run };
}

const mountFor = (mounts: TaskContainerMount[], target: string) =>
  mounts.find((mount) => mount.target === target);

test('container per task: each task gets its own container name', () => {
  const first = taskContainerName('thread-1', 'task-1');
  const second = taskContainerName('thread-1', 'task-2');
  assert.notEqual(first, second);
  assert.equal(first, taskContainerName('thread-1', 'task-1'));
  assert.match(first, /^mute-task-[a-z0-9][a-z0-9_-]*$/);
  assert.ok(first.length <= 63, first);
  assert.throws(() => taskContainerName('thread-1', '../escape'), /Invalid task identifier/);
  assert.throws(() => taskContainerName('thread/1', 'task-1'), /Invalid thread identifier/);
});

test('container per task: a task that declares no tools launches with the network off', () => {
  const planned = build('thread-1', 'task-1', taskLimits([]));
  assert.equal(planned.network, 'none');
  assert.equal(planned.networkName, undefined);
  assert.equal(planned.labels['mute.network'], 'none');
  assert.equal(planned.environment.MUTE_SANDBOX_NETWORK, '0');
  const network = planned.argv.indexOf('--network');
  assert.ok(network > 0);
  assert.equal(planned.argv[network + 1], 'none');
  assert.ok(!planned.argv.includes(base.networkName));
});

test('container per task: a task that declares a tool reaching out from the server stays offline', () => {
  // The browser's call leaves from the server, so nothing in this box needs a route out.
  const planned = build('thread-1', 'task-1', taskLimits(['bash', 'browser', 'files']));
  assert.equal(planned.network, 'none');
  assert.equal(planned.networkName, undefined);
  assert.equal(planned.labels['mute.network'], 'none');
  assert.equal(planned.environment.MUTE_SANDBOX_NETWORK, '0');
  const network = planned.argv.indexOf('--network');
  assert.equal(planned.argv[network + 1], 'none');
  assert.ok(!planned.argv.includes(base.networkName));
});

test('container per task: the plan attaches the network when its limits say so', () => {
  // The mechanism, apart from the policy that fills it: a plan whose limits ask for the network
  // joins the configured one. `taskLimits` decides whether any declared list asks today.
  const planned = build('thread-1', 'task-1', { network: true, paths: null });
  assert.equal(planned.network, 'attached');
  assert.equal(planned.networkName, base.networkName);
  assert.equal(planned.environment.MUTE_SANDBOX_NETWORK, '1');
  const network = planned.argv.indexOf('--network');
  assert.equal(planned.argv[network + 1], base.networkName);
});

test('container per task: only the task folder is writable in the workspace', () => {
  const planned = build('thread-1', 'task-1', taskLimits([]));
  assert.equal(planned.readOnlyRoot, true);
  assert.ok(planned.argv.includes('--read-only'));
  assert.equal(planned.argv[planned.argv.indexOf('--cap-drop') + 1], 'ALL');
  assert.equal(mountFor(planned.mounts, '/workspace/thread-1')?.readOnly, true);
  assert.equal(mountFor(planned.mounts, '/workspace/thread-1/tasks/task-1')?.readOnly, false);
  assert.equal(mountFor(planned.mounts, '/workspace/thread-1/shared')?.readOnly, false);
  assert.equal(mountFor(planned.mounts, '/home/node')?.kind, 'volume');
  assert.equal(mountFor(planned.mounts, '/home/node')?.readOnly, true);
  assert.equal(mountFor(planned.mounts, '/home/task')?.readOnly, false);
  assert.equal(planned.environment.HOME, '/home/task');
  assert.equal(mountFor(planned.mounts, '/tmp')?.kind, 'tmpfs');
  assert.equal(planned.workdir, '/workspace/thread-1/tasks/task-1');
  assert.deepEqual(execTarget(planned), {
    container: planned.name,
    workdir: '/workspace/thread-1/tasks/task-1',
  });
  assert.ok(
    planned.argv.includes(
      'type=bind,source=/data/workspaces/thread-1,target=/workspace/thread-1,readonly',
    ),
  );
});

test('container per task: tmpfs mounts use tmpfs-size, the option docker accepts', () => {
  const planned = build('thread-1', 'task-1', taskLimits([]));
  for (const target of ['/tmp', '/run']) {
    const found = planned.argv.filter((arg) => arg.startsWith('type=tmpfs,target=' + target + ','));
    assert.equal(found.length, 1, target);
    assert.match(found[0], /tmpfs-size=[0-9]+/);
    assert.doesNotMatch(found[0], /,size=/);
  }
});

test('container per task: a paths limit leaves the task folder read-only and binds back the listed folders', () => {
  const planned = build(
    'thread-1',
    'task-1',
    taskLimits(['files'], { paths: ['drafts', 'outputs'], seconds: 30 }),
  );
  assert.equal(mountFor(planned.mounts, '/workspace/thread-1/tasks/task-1')?.readOnly, true);
  assert.equal(
    mountFor(planned.mounts, '/workspace/thread-1/tasks/task-1/drafts')?.readOnly,
    false,
  );
  assert.equal(
    mountFor(planned.mounts, '/workspace/thread-1/tasks/task-1/outputs')?.readOnly,
    false,
  );
  assert.equal(planned.environment.MUTE_SANDBOX_PATHS, 'drafts:outputs');
  assert.equal(planned.environment.MUTE_SANDBOX_SECONDS, '30');
});

test('container per task: a sandbox path that leaves the task folder is refused', () => {
  for (const path of ['../escape', '/etc', 'drafts/../../etc', '', 'drafts/./outputs'])
    assert.throws(
      () => build('thread-1', 'task-1', taskLimits(['files'], { paths: [path] })),
      /must stay inside the task workspace/,
      path,
    );
});

test('container per task: a limits change replaces the container instead of widening it', () => {
  const quiet = build('thread-1', 'task-1', taskLimits([]));
  const browsing = build('thread-1', 'task-1', { network: true, paths: null });
  assert.equal(containerAction(undefined, quiet), 'create');
  assert.equal(containerAction(quiet, quiet), 'reuse');
  assert.equal(containerAction(quiet, browsing), 'recreate');
  assert.notEqual(limitsKey(taskLimits([])), limitsKey({ network: true, paths: null }));
  // Two declared lists that both leave the box offline keep the same container.
  assert.equal(limitsKey(taskLimits(['bash'])), limitsKey(taskLimits(['bash', 'browser'])));
});

test('container per task: the same task with the same limits reuses one container', async () => {
  const docker = fakeDocker();
  const containers = createTaskContainers({
    ...base,
    run: docker.run,
    now: clock,
    makeDir: () => {},
  });
  const first = await containers.ensure({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
  });
  const second = await containers.ensure({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
  });
  assert.equal(first.action, 'create');
  assert.equal(second.action, 'reuse');
  assert.equal(docker.calls.length, 1);
  assert.equal(docker.calls[0][0], 'run');
  assert.deepEqual(docker.calls[0], first.plan.argv);
  assert.equal(containers.has(first.plan.name), true);
});

test('container per task: a task whose limits change gets a fresh container', async () => {
  const docker = fakeDocker();
  const containers = createTaskContainers({
    ...base,
    run: docker.run,
    now: clock,
    makeDir: () => {},
  });
  const first = await containers.ensure({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
  });
  const second = await containers.ensure({
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: { network: true, paths: null },
  });
  assert.equal(second.action, 'recreate');
  assert.deepEqual(docker.calls[1], ['rm', '-f', first.plan.name]);
  assert.equal(docker.calls[2][0], 'run');
  assert.equal(second.plan.network, 'attached');
});

test('container per task: a launch docker refuses is reported, not ignored', async () => {
  const docker = fakeDocker({
    run: { exitCode: 125, stderr: 'Unable to find image mute-local-workspace' },
  });
  const containers = createTaskContainers({
    ...base,
    run: docker.run,
    now: clock,
    makeDir: () => {},
  });
  await assert.rejects(
    containers.ensure({ threadId: 'thread-1', taskId: 'task-1', limits: taskLimits([]) }),
    /could not start this task's container: Unable to find image mute-local-workspace/,
  );
  assert.equal(containers.has(taskContainerName('thread-1', 'task-1')), false);
});

test('container per task: ending a task stops its exec before the container goes', async () => {
  const events: string[] = [];
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const result = await endTask({
    abort: () => {
      events.push('abort');
      setTimeout(() => {
        events.push('settled');
        settle();
      }, 5);
    },
    settled,
    remove: async () => {
      events.push('remove');
    },
  });
  assert.equal(result, 'drained');
  assert.deepEqual(events, ['abort', 'settled', 'remove']);
});

test('container per task: a container is still removed when an exec never settles', async () => {
  let removed = false;
  const result = await endTask({
    abort: () => {},
    settled: new Promise<void>(() => {}),
    remove: async () => {
      removed = true;
    },
    drainMs: 20,
  });
  assert.equal(result, 'forced');
  assert.equal(removed, true);
});

test('container per task: the sweep removes stale and unlabelled task containers only', async () => {
  const now = 1_766_000_000_000;
  const docker = fakeDocker({
    ps: {
      stdout: [
        `mute-task-thread-1-task-1-aaaaaaaa\t${now - 1000}`,
        `mute-task-thread-1-task-2-bbbbbbbb\t${now - 10_000_000}`,
        'mute-task-thread-1-task-3-cccccccc\t',
        'mute-workspace\t',
      ].join('\n'),
    },
  });
  const removed = await sweepTaskContainers({
    run: docker.run,
    maxAgeMs: 3_600_000,
    now: () => now,
  });
  assert.deepEqual(removed, [
    'mute-task-thread-1-task-2-bbbbbbbb',
    'mute-task-thread-1-task-3-cccccccc',
  ]);
  assert.deepEqual(
    docker.calls.slice(1).map((call) => call.join(' ')),
    ['rm -f mute-task-thread-1-task-2-bbbbbbbb', 'rm -f mute-task-thread-1-task-3-cccccccc'],
  );
});

test('container per task: the container runs as the host process, not the image user', () => {
  const planned = build('thread-1', 'task-1', taskLimits([]));
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  const expected = uid === undefined || gid === undefined ? '1000:1000' : `${uid}:${gid}`;
  assert.equal(planned.argv[planned.argv.indexOf('--user') + 1], expected);
  assert.equal(planned.user, expected);
  // A caller that knows better passes its own, and it reaches the argv unchanged.
  const given = taskContainerPlan({
    ...base,
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
    user: '4242:4343',
    now: at,
  });
  assert.equal(given.argv[given.argv.indexOf('--user') + 1], '4242:4343');
});

test('container per task: the task container gets the deployment budget, not a number of its own', () => {
  const quiet = build('thread-1', 'task-1', taskLimits([]));
  const value = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1];
  assert.equal(value(quiet.argv, '--memory'), '1024m');
  assert.equal(value(quiet.argv, '--cpus'), '2');
  const declared = taskContainerPlan({
    ...base,
    threadId: 'thread-1',
    taskId: 'task-1',
    limits: taskLimits([]),
    memory: '1536m',
    cpus: '3',
    now: at,
  });
  assert.equal(value(declared.argv, '--memory'), '1536m');
  assert.equal(value(declared.argv, '--cpus'), '3');
  assert.equal(
    declared.limitsKey,
    quiet.limitsKey,
    'a budget change must not replace the container',
  );
});

test('container per task: the limits reach the container as environment flags', () => {
  const flags = (argv: string[], name: string) => {
    const found: string[] = [];
    for (let index = 0; index < argv.length; index += 1)
      if (argv[index] === '-e' && argv[index + 1]?.startsWith(`${name}=`))
        found.push(argv[index + 1]);
    return found;
  };
  const quiet = build('thread-1', 'task-1', taskLimits([]));
  assert.deepEqual(flags(quiet.argv, 'MUTE_SANDBOX_NETWORK'), ['MUTE_SANDBOX_NETWORK=0']);
  assert.deepEqual(flags(quiet.argv, 'MUTE_SANDBOX_PATHS'), []);
  assert.deepEqual(flags(quiet.argv, 'MUTE_SANDBOX_SECONDS'), []);

  const browsing = build('thread-1', 'task-1', {
    network: true,
    paths: ['drafts', 'outputs'],
    seconds: 30,
  });
  assert.deepEqual(flags(browsing.argv, 'MUTE_SANDBOX_NETWORK'), ['MUTE_SANDBOX_NETWORK=1']);
  assert.deepEqual(flags(browsing.argv, 'MUTE_SANDBOX_PATHS'), [
    'MUTE_SANDBOX_PATHS=drafts:outputs',
  ]);
  assert.deepEqual(flags(browsing.argv, 'MUTE_SANDBOX_SECONDS'), ['MUTE_SANDBOX_SECONDS=30']);
});

test('container per task: the task home is writable and the tools volume is not', () => {
  const planned = build('thread-1', 'task-1', taskLimits([]));
  assert.equal(mountFor(planned.mounts, '/home/node')?.readOnly, true);
  assert.equal(mountFor(planned.mounts, '/home/task')?.kind, 'bind');
  assert.equal(
    mountFor(planned.mounts, '/home/task')?.source,
    '/data/workspaces/thread-1/tasks/task-1/.home',
  );
  assert.ok(planned.create.includes('/data/workspaces/thread-1/tasks/task-1/.home'));
  assert.match(planned.environment.PATH ?? '', /^\/home\/task\/\.local\/bin:/);
});
