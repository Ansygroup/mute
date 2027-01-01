import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createServer, connect } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serviceEnvironment } from '../process.ts';

/**
 * Which engine a session that nobody is watching runs on.
 *
 * A page the owner watches has to look like the real page, so it stays on Chromium. A session
 * working in the background is read by the agent and never looked at, so it can run on Lightpanda,
 * which has no rendering and costs a fraction of the memory. The two are separate browsers, so the
 * choice is made per session and never moves a watched page off its engine.
 */
export type BackgroundEngine = 'chromium' | 'lightpanda';

export function backgroundEngineSetting(env: NodeJS.ProcessEnv = process.env): BackgroundEngine {
  return /^lightpanda$/i.test(env.MUTE_BROWSER_BACKGROUND_ENGINE?.trim() ?? '')
    ? 'lightpanda'
    : 'chromium';
}

/** The scope name a background session runs under, so it never shares a browser with a watched one. */
export function backgroundScope(scope: string): string {
  return `${scope}@lightpanda`;
}

export function isBackgroundScope(scope: string): boolean {
  return scope.endsWith('@lightpanda');
}

async function freePort(): Promise<number> {
  return await new Promise((accept, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port > 0 ? accept(port) : reject(new Error('No free port.'))));
    });
  });
}

async function listening(port: number, signal?: AbortSignal): Promise<boolean> {
  return await new Promise((accept) => {
    const socket = connect({ port, host: '127.0.0.1' });
    const done = (value: boolean) => {
      socket.destroy();
      accept(value);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    signal?.addEventListener('abort', () => done(false), { once: true });
  });
}

export interface LightpandaServer {
  readonly url: string;
  stop(): Promise<void>;
}

/**
 * One Lightpanda CDP server for one scope.
 *
 * agent-browser drives it the way it drives Chromium: it attaches to the CDP endpoint instead of
 * launching a browser. The scope's profile folder holds its cookies, so a project's background
 * sessions stay signed in across restarts the same way its Chromium profile does.
 */
export async function startLightpandaServer(options: {
  executable: string;
  profileDir: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<LightpandaServer> {
  const port = await freePort();
  const profileDir = options.profileDir;
  const cookies = resolve(profileDir, 'cookies.json');
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  const child = spawn(
    options.executable,
    [
      'serve',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--log-level',
      'error',
      // Read on start and written on exit, so the scope keeps the sites it signed in to.
      '--cookie',
      cookies,
      '--cookie-jar',
      cookies,
    ],
    {
      env: { ...serviceEnvironment(), LIGHTPANDA_DISABLE_TELEMETRY: 'true' },
      stdio: ['ignore', 'ignore', 'pipe'],
      shell: false,
    },
  );
  let exited = false;
  child.once('exit', () => {
    exited = true;
  });
  const stop = async () => {
    if (exited) return;
    child.kill('SIGTERM');
    for (let waited = 0; waited < 5_000; waited += 100) {
      if (exited) return;
      await delay(100);
    }
    child.kill('SIGKILL');
  };
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  while (Date.now() < deadline) {
    options.signal?.throwIfAborted();
    if (exited) throw new Error('The background browser stopped before it answered.');
    if (await listening(port)) return { url: `ws://127.0.0.1:${port}`, stop };
    await delay(100);
  }
  await stop();
  throw new Error('The background browser did not answer in time.');
}
