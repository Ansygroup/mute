import { createHash } from 'node:crypto';

export interface TaskContainerLimits {
  network: boolean;
  paths: string[] | null;
  seconds?: number;
}

export interface TaskContainerInput {
  threadId: string;
  taskId: string;
  limits: TaskContainerLimits;
  workspaceRoot: string;
  image: string;
  toolsVolume: string;
  networkName: string;
  /** The deployment's workspace budget; a task container replaces the shared workspace. */
  memory?: string;
  cpus?: string;
  /** The uid:gid to run as; the host process's own unless a caller says otherwise. */
  user?: string;
  now: number;
}

export interface TaskContainerMount {
  kind: 'bind' | 'volume' | 'tmpfs';
  source: string;
  target: string;
  readOnly: boolean;
  options?: string;
}

export interface TaskContainerPlan {
  name: string;
  labels: Record<string, string>;
  image: string;
  network: 'none' | 'attached';
  networkName?: string;
  workdir: string;
  readOnlyRoot: true;
  user: string;
  mounts: TaskContainerMount[];
  create: string[];
  environment: Record<string, string>;
  limitsKey: string;
  argv: string[];
}

const identifier = /^[a-zA-Z0-9_-]{1,100}$/;
// A task container replaces the shared workspace for the work it runs, so it gets the deployment's
// workspace budget instead of a number of its own. Both values come from the environment compose
// reads. A deployment that declares nothing gets the smallest documented workspace budget (the
// desktop runtime on an 8 GB machine), because over-reserving is the failure that hurts.
export const defaultTaskMemory = '1024m';
export const defaultTaskCpus = '2';

// The image's node user, for the platforms where the host has no uid to give (Windows).
const fallbackContainerUser = '1000:1000';
const taskHome = '/home/task';
const toolsHome = '/home/node';
const taskPath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/**
 * The uid and gid a task container runs as: the host process's own.
 *
 * The task folder and the task home are host folders bind-mounted in, created by this process with
 * mode 0700. A fixed image user only lines up with them when the host process happens to be uid
 * 1000; on any other host the container cannot enter the folder it was given, and every command a
 * task runs fails. Running as the host uid is what makes the mount writable wherever Mute runs.
 */
export function containerUser(): string {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid === undefined || gid === undefined ? fallbackContainerUser : `${uid}:${gid}`;
}

export function taskContainerName(threadId: string, taskId: string): string {
  if (!identifier.test(threadId)) throw new Error('Invalid thread identifier.');
  if (!identifier.test(taskId)) throw new Error('Invalid task identifier.');
  const slug = `${threadId}-${taskId}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const digest = createHash('sha256')
    .update(`${threadId}\u0000${taskId}`)
    .digest('hex')
    .slice(0, 8);
  return `${taskContainerPrefix}${slug}-${digest}`;
}

export const sharedContainerName = 'mute-workspace';
export const taskContainerPrefix = 'mute-task-';

export function isWorkspaceContainerName(name: string): boolean {
  return (
    name === sharedContainerName ||
    (name.startsWith(`${sharedContainerName}-`) &&
      /^[a-zA-Z0-9_-]+$/.test(name.slice(sharedContainerName.length + 1))) ||
    /^mute-task-[a-z0-9][a-z0-9_-]*$/.test(name)
  );
}

export function taskPaths(input: { workspaceRoot: string; threadId: string; taskId: string }): {
  threadRoot: string;
  taskRoot: string;
  sharedRoot: string;
  homeRoot: string;
} {
  const threadRoot = `${input.workspaceRoot.replace(/\/+$/, '')}/${input.threadId}`;
  const taskRoot = `${threadRoot}/tasks/${input.taskId}`;
  return {
    threadRoot,
    taskRoot,
    sharedRoot: `${threadRoot}/shared`,
    homeRoot: `${taskRoot}/.home`,
  };
}

export function limitsKey(limits: TaskContainerLimits): string {
  return JSON.stringify({
    network: limits.network,
    paths: limits.paths === null ? null : [...limits.paths].sort(),
    seconds: limits.seconds ?? null,
  });
}

function sandboxPath(path: string): string {
  if (
    !path ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error(`A sandbox path must stay inside the task workspace: ${path}`);
  return path;
}

function mountArguments(mount: TaskContainerMount): string[] {
  if (mount.kind === 'tmpfs')
    return [
      '--mount',
      `type=tmpfs,target=${mount.target}${mount.options ? `,${mount.options}` : ''}`,
    ];
  return [
    '--mount',
    `type=${mount.kind},source=${mount.source},target=${mount.target}${mount.readOnly ? ',readonly' : ''}`,
  ];
}

export function taskContainerPlan(input: TaskContainerInput): TaskContainerPlan {
  const name = taskContainerName(input.threadId, input.taskId);
  const paths = taskPaths(input);
  const inside = `/workspace/${input.threadId}`;
  const taskInside = `${inside}/tasks/${input.taskId}`;
  const listed = input.limits.paths === null ? null : input.limits.paths.map(sandboxPath);
  const mounts: TaskContainerMount[] = [
    { kind: 'bind', source: paths.threadRoot, target: inside, readOnly: true },
    { kind: 'bind', source: paths.sharedRoot, target: `${inside}/shared`, readOnly: false },
    { kind: 'bind', source: paths.taskRoot, target: taskInside, readOnly: listed !== null },
  ];
  for (const path of listed ?? [])
    mounts.push({
      kind: 'bind',
      source: `${paths.taskRoot}/${path}`,
      target: `${taskInside}/${path}`,
      readOnly: false,
    });
  mounts.push({ kind: 'volume', source: input.toolsVolume, target: toolsHome, readOnly: true });
  mounts.push({ kind: 'bind', source: paths.homeRoot, target: taskHome, readOnly: false });
  mounts.push({
    kind: 'tmpfs',
    source: 'tmpfs',
    target: '/tmp',
    readOnly: false,
    options: 'tmpfs-size=536870912',
  });
  mounts.push({
    kind: 'tmpfs',
    source: 'tmpfs',
    target: '/run',
    readOnly: false,
    options: 'tmpfs-size=16777216',
  });

  const user = input.user ?? containerUser();
  const key = limitsKey(input.limits);
  const labels: Record<string, string> = {
    'mute.task': input.taskId,
    'mute.thread': input.threadId,
    'mute.limits': key,
    'mute.network': input.limits.network ? 'attached' : 'none',
    'mute.created': String(input.now),
  };
  const environment: Record<string, string> = {
    // Documentation, not the boundary: the boundary is the --network flag further down. Kept
    // because a reader inside the task container benefits from seeing the limit it runs under.
    MUTE_SANDBOX_NETWORK: input.limits.network ? '1' : '0',
    HOME: taskHome,
    XDG_CONFIG_HOME: `${taskHome}/.config`,
    XDG_CACHE_HOME: `${taskHome}/.cache`,
    NPM_CONFIG_PREFIX: `${taskHome}/.local`,
    PIPX_HOME: `${taskHome}/.local/pipx`,
    PIPX_BIN_DIR: `${taskHome}/.local/bin`,
    PATH: `${taskHome}/.local/bin:${toolsHome}/.local/bin:/opt/mute-artifacts/bin:${taskPath}`,
  };
  if (listed) environment.MUTE_SANDBOX_PATHS = listed.join(':');
  if (input.limits.seconds !== undefined)
    environment.MUTE_SANDBOX_SECONDS = String(input.limits.seconds);

  const argv = [
    'run',
    '-d',
    '--name',
    name,
    ...Object.entries(labels).flatMap(([label, value]) => ['--label', `${label}=${value}`]),
    ...Object.entries(environment).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    '--init',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--pids-limit',
    '4096',
    '--memory',
    input.memory ?? defaultTaskMemory,
    '--cpus',
    input.cpus ?? defaultTaskCpus,
    '--user',
    user,
    '--network',
    input.limits.network ? input.networkName : 'none',
    ...mounts.flatMap(mountArguments),
    input.image,
    'sleep',
    'infinity',
  ];

  return {
    name,
    labels,
    image: input.image,
    network: input.limits.network ? 'attached' : 'none',
    ...(input.limits.network && { networkName: input.networkName }),
    workdir: taskInside,
    readOnlyRoot: true,
    user,
    mounts,
    create: [
      paths.sharedRoot,
      paths.taskRoot,
      paths.homeRoot,
      ...(listed ?? []).map((path) => `${paths.taskRoot}/${path}`),
    ],
    environment,
    limitsKey: key,
    argv,
  };
}

export function containerAction(
  previous: { limitsKey: string } | undefined,
  plan: TaskContainerPlan,
): 'create' | 'reuse' | 'recreate' {
  if (!previous) return 'create';
  return previous.limitsKey === plan.limitsKey ? 'reuse' : 'recreate';
}

export function execTarget(plan: TaskContainerPlan): { container: string; workdir: string } {
  return { container: plan.name, workdir: plan.workdir };
}
