import { spawn, type ChildProcess } from 'node:child_process';

/**
 * The loopback port the craft-anything bridge listens on. The bridge is started with
 * `--host 127.0.0.1`, so nothing but this machine can reach it.
 */
export const craftBridgePort = 8420;

/** Where the app's own MCP client connects. */
export const craftBridgeEndpoint = `http://127.0.0.1:${craftBridgePort}/mcp`;

/**
 * The only craft-anything tools the model may call.
 *
 * The gate is here: a tool that runs code or writes to disk is not in this list, so the model
 * never sees it, whatever the server exposes. `enable_toolset` is not here either: it accepts
 * the native, runtime, browser and application toolsets and reopens the tools this list leaves
 * out, so offering it would make the list advisory. Measured on 2026-12-11: with the bridge
 * started in restricted mode the model could enable those toolsets and the tool list grew from
 * 29 to 35, bringing back the capture and compare tools.
 */
export const craftBridgeTools = [
  'web_site_open',
  'web_site_capture',
  'web_page_screenshot_take',
  'web_pixels_compare',
  'core_brief_write',
  'list_toolsets',
] as const;

const allowed = new Set<string>(craftBridgeTools);

/** True for a tool this app lets the model call. */
export function craftToolAllowed(name: string): boolean {
  return allowed.has(name);
}

/** True when an endpoint is this app's own bridge. */
export function isCraftBridgeEndpoint(endpoint: string): boolean {
  return endpoint.replace(/\/$/, '') === craftBridgeEndpoint;
}

export interface CraftBridgeStatus {
  up: boolean;
  restarts: number;
  lastError?: string;
  lastCheckAt?: number;
}

export interface CraftBridgeOptions {
  /** The command that runs the bridge, with its arguments. */
  command?: string;
  args?: string[];
  endpoint?: string;
  /** How a failed process is restarted, and how many times in a row it may be. */
  maxRestarts?: number;
  spawnFn?: typeof spawn;
  fetchFn?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
}

export interface CraftBridge {
  readonly endpoint: string;
  status(): CraftBridgeStatus;
  start(): CraftBridgeStatus;
  stop(): void;
  /** Probe the endpoint and restart the process when it is down. */
  check(): Promise<CraftBridgeStatus>;
}

/** The bridge command: a stdio MCP server published on loopback as streamable HTTP. */
export function craftBridgeCommand(cli = 'craft-anything-cli'): {
  command: string;
  args: string[];
} {
  return {
    command: 'npx',
    // The version is pinned: `npx -y supergateway` resolves whatever is latest at run time, so a
    // Release could change how --host is handled without this repository changing.
    args: [
      '-y',
      'supergateway@4.4.0',
      '--stdio',
      // Restricted mode turns off the tools that act on the machine and the web and capture tools;
      // --allow-web turns the web ones back on. No --all-tools and no --allow-run, so the server
      // Itself does not offer a tool that runs code, whatever this app's allowlist says.
      `${cli} mcp --restricted --allow-web`,
      '--outputTransport',
      'streamableHttp',
      '--stateful',
      '--port',
      String(craftBridgePort),
      '--host',
      '127.0.0.1',
    ],
  };
}

/**
 * The supervisor for the bridge: one child process, a health probe against its own
 * endpoint, a bounded restart, and the last line it said when it failed. Nothing here
 * reaches the network: the endpoint is loopback.
 */
export function createCraftBridge(options: CraftBridgeOptions = {}): CraftBridge {
  const command = options.command ?? craftBridgeCommand().command;
  const args = options.args ?? craftBridgeCommand().args;
  const endpoint = options.endpoint ?? craftBridgeEndpoint;
  const maxRestarts = options.maxRestarts ?? 5;
  const spawnFn = options.spawnFn ?? spawn;
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? (() => {});

  let child: ChildProcess | undefined;
  let restarts = 0;
  let lastError: string | undefined;
  let lastCheckAt: number | undefined;

  const remember = (line: string) => {
    const text = line.trim();
    if (!text) return;
    lastError = text.slice(-300);
    log(`[craft-bridge] ${lastError}`);
  };

  const status = (): CraftBridgeStatus => ({
    up: child !== undefined && child.exitCode === null && !child.killed,
    restarts,
    ...(lastError ? { lastError } : {}),
    ...(lastCheckAt ? { lastCheckAt } : {}),
  });

  const start = (): CraftBridgeStatus => {
    if (child && child.exitCode === null && !child.killed) return status();
    const spawned = spawnFn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    child = spawned;
    spawned.stderr?.on('data', (chunk: Buffer | string) => remember(String(chunk)));
    spawned.on('exit', (code, signal) => {
      if (code !== 0 || signal)
        remember(`the bridge exited: code ${code ?? 'none'} signal ${signal ?? 'none'}`);
    });
    spawned.on('error', (cause) => remember(`the bridge could not start: ${cause.message}`));
    log(`[craft-bridge] started on ${endpoint}`);
    return status();
  };

  const stop = () => {
    const running = child;
    child = undefined;
    if (running && running.exitCode === null) running.kill('SIGTERM');
  };

  const check = async (): Promise<CraftBridgeStatus> => {
    lastCheckAt = now();
    let reachable = false;
    try {
      // Any HTTP answer means the bridge is listening; the status code does not matter here.
      await fetchFn(endpoint, {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json' },
      });
      reachable = true;
    } catch {
      reachable = false;
    }
    if (reachable) return status();
    if (restarts < maxRestarts) {
      restarts += 1;
      stop();
      start();
    }
    return status();
  };

  return { endpoint, status, start, stop, check };
}

/** The app's bridge: one supervisor for the whole process, started on first use. */
export const craftBridge = createCraftBridge();
