import {
  spawn,
  type ChildProcessWithoutNullStreams,
  type SpawnOptionsWithoutStdio,
} from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { Computer } from '../../ports/computer.ts';
import { bridgeProgramPath } from './protocol.ts';
import { serviceEnvironment } from '../process.ts';
import { createBridgeComputer } from './client.ts';

export type BrowserBridgeLauncher = (
  command: string,
  args: string[],
  options: SpawnOptionsWithoutStdio,
) => ChildProcessWithoutNullStreams;
export function browserNamespace(dataRoot: string) {
  return `sk-${createHash('sha256').update(resolve(dataRoot)).digest('hex').slice(0, 24)}`;
}

/** How the bridge starts for a deployment: the process command and arguments, and nothing else. */
export interface BridgeProcesses {
  launch(): ChildProcessWithoutNullStreams;
  launchPersistent(): ChildProcessWithoutNullStreams;
}

/** The bridge started by Docker exec into the browser container. */
export function containerBridgeProcess(
  launch: BrowserBridgeLauncher,
  container: string,
): BridgeProcesses {
  return {
    launch: () =>
      launch('docker', ['exec', '-i', '--user', 'node', container, 'node', '/app/bridge.mjs'], {
        env: serviceEnvironment(),
        shell: false,
      }),
    launchPersistent: () =>
      launch(
        'docker',
        ['exec', '-i', '--user', 'node', container, 'node', '/app/bridge.mjs', '--multiplex'],
        { env: serviceEnvironment(), shell: false },
      ),
  };
}

/** The bridge started in this process's own container, for a deployment that has no Docker. */
export function localBridgeProcess(launch: BrowserBridgeLauncher): BridgeProcesses {
  const program = bridgeProgramPath();
  return {
    launch: () => launch('node', [program], { env: serviceEnvironment(), shell: false }),
    launchPersistent: () =>
      launch('node', [program, '--multiplex'], { env: serviceEnvironment(), shell: false }),
  };
}

export function createContainerBrowserComputer(options: {
  dataRoot: string;
  container?: string;
  spawn?: BrowserBridgeLauncher;
  timeoutMs?: number;
  drainTimeoutMs?: number;
  projectOf?(threadId: string): string | undefined;
  /** Whether a person is watching this thread's page. A background session may run on Lightpanda. */
  surfaceOf?(threadId: string): 'visible' | 'background' | undefined;
  ready?(signal?: AbortSignal): Promise<void>;
}): Computer {
  const container = options.container ?? 'mute-browser';
  if (!/^mute-browser(?:-[a-zA-Z0-9_-]+)?$/.test(container))
    throw new Error('BROWSER_CONTAINER must identify a Mute browser.');
  const launch = options.spawn ?? spawn;
  return createBridgeComputer({
    namespace: browserNamespace(options.dataRoot),
    timeoutMs: options.timeoutMs,
    drainTimeoutMs: options.drainTimeoutMs,
    projectOf: options.projectOf,
    surfaceOf: options.surfaceOf,
    ready: options.ready,
    ...containerBridgeProcess(launch, container),
  });
}

/**
 * The same browser bridge, launched in this process's own container.
 *
 * A deployment that runs the app and Chromium in one image has no Docker daemon to exec into, so
 * the bridge is started directly. The protocol, the namespace and the readiness gate are the
 * container's; only the way the process starts differs, which is why this shares them instead of
 * carrying a second copy.
 */
export function createLocalBrowserComputer(options: {
  dataRoot: string;
  spawn?: BrowserBridgeLauncher;
  timeoutMs?: number;
  drainTimeoutMs?: number;
  projectOf?(threadId: string): string | undefined;
  /** Whether a person is watching this thread's page. A background session may run on Lightpanda. */
  surfaceOf?(threadId: string): 'visible' | 'background' | undefined;
  ready?(signal?: AbortSignal): Promise<void>;
}): Computer {
  const launch = options.spawn ?? spawn;
  return createBridgeComputer({
    namespace: browserNamespace(options.dataRoot),
    timeoutMs: options.timeoutMs,
    drainTimeoutMs: options.drainTimeoutMs,
    projectOf: options.projectOf,
    surfaceOf: options.surfaceOf,
    ready: options.ready,
    ...localBridgeProcess(launch),
  });
}

/**
 * The browser driver this environment selects: the one it execs into a container, or the one it
 * starts in its own container.
 *
 * The choice lives beside both drivers so it can be tested as a choice. A launcher that works on its
 * own proves nothing about whether composition ever reaches it, which is how a deployment once
 * shipped with the local driver built, tested and never selected.
 */
export function browserComputerFor(options: {
  env: Record<string, string | undefined>;
  dataRoot: string;
  spawn?: BrowserBridgeLauncher;
  projectOf?(threadId: string): string | undefined;
  /** Whether a person is watching this thread's page. A background session may run on Lightpanda. */
  surfaceOf?(threadId: string): 'visible' | 'background' | undefined;
  ready?(signal?: AbortSignal): Promise<void>;
}): Computer {
  const container = options.env.BROWSER_CONTAINER?.trim() || 'mute-browser';
  if (container === 'local')
    return createLocalBrowserComputer({
      dataRoot: options.dataRoot,
      spawn: options.spawn,
      projectOf: options.projectOf,
      surfaceOf: options.surfaceOf,
      ready: options.ready,
    });
  return createContainerBrowserComputer({
    dataRoot: options.dataRoot,
    container,
    spawn: options.spawn,
    projectOf: options.projectOf,
    surfaceOf: options.surfaceOf,
    ready: options.ready,
  });
}
