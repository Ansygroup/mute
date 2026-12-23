// A single-image deployment runs the app, Chromium and the bridge in one container, with no Docker
// Daemon to exec into. This runs that path for real: the bridge bundled the way the image bundles
// It, spawned by the launcher that deployment uses, driving a page in this container and answering
// With what the page said. A deployment with no browser cannot answer, so the test declares that
// As its skip reason instead of passing quietly.

import './native-browser-env.ts';
import assert from 'node:assert/strict';
import {
  execFileSync,
  spawn,
  type ChildProcessWithoutNullStreams,
  type SpawnOptionsWithoutStdio,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAgentBrowserComputer } from '../src/providers/agent-browser/index.ts';
import { browserNamespace, localBridgeProcess } from '../src/providers/container-browser/index.ts';
import { startContainerBrowserWorker } from '../src/providers/container-browser/worker.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const executable = process.env.MUTE_TEST_BROWSER_EXECUTABLE;
const noBrowser = executable
  ? false
  : 'no Chrome or Chromium is installed, so there is nothing to drive';
const marker = 'answered inside this container';

/**
 * The bridge as the image builds it: the Dockerfile bundles bridge.ts to a single .mjs with esbuild,
 * and the final image copies that file, not the sources. Building the same bundle here means the
 * test runs the artifact a deployment runs, instead of a TypeScript entry point that never ships.
 */
function bundleBridge(directory: string): string {
  const outfile = join(directory, 'bridge.mjs');
  execFileSync(
    join(root, 'node_modules/.bin/esbuild'),
    [
      'src/providers/container-browser/bridge.ts',
      '--bundle',
      '--platform=node',
      '--format=esm',
      `--outfile=${outfile}`,
    ],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 },
  );
  return outfile;
}

/** One bridge process, read line by line, so a failure can say what the process actually did. */
class BridgeSession {
  readonly answers = new Map<string, Record<string, unknown>>();
  errors = '';
  exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  private buffered = '';
  private readonly waiting = new Map<string, (answer: Record<string, unknown>) => void>();

  constructor(
    readonly process: ChildProcessWithoutNullStreams,
    readonly socketPath: string,
    readonly bundle: string,
  ) {
    process.stdout.setEncoding('utf8');
    process.stdout.on('data', (chunk: string) => this.read(chunk));
    process.stderr.setEncoding('utf8');
    process.stderr.on('data', (chunk: string) => (this.errors += chunk));
    process.on('exit', (code, signal) => (this.exit = { code, signal }));
  }

  /** What a failed call should say: the code, the stderr, the socket and whether it is still up. */
  state(): string {
    const tail = this.errors.trim().slice(-1500) || '(empty)';
    return [
      `bridge ${this.bundle} on socket ${this.socketPath}`,
      `exit ${this.exit ? `${this.exit.code} signal ${this.exit.signal}` : 'still running'}`,
      `stderr tail: ${tail}`,
    ].join('; ');
  }

  send(request: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    const id = String(request.id);
    const answered = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no answer in ${timeoutMs}ms; ${this.state()}`)),
        timeoutMs,
      );
      this.waiting.set(id, (answer) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(answer);
      });
    });
    const known = this.answers.get(id);
    if (known) return Promise.resolve(known);
    this.process.stdin.write(`${JSON.stringify({ type: 'request', request })}\n`);
    return answered;
  }

  private read(chunk: string) {
    this.buffered += chunk;
    for (let newline = this.buffered.indexOf('\n'); newline !== -1;) {
      const line = this.buffered.slice(0, newline);
      this.buffered = this.buffered.slice(newline + 1);
      newline = this.buffered.indexOf('\n');
      if (!line.trim()) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        this.errors += `\nunparsed line: ${line.slice(0, 200)}`;
        continue;
      }
      const id = typeof parsed.id === 'string' ? parsed.id : undefined;
      if (!id) continue;
      this.answers.set(id, parsed);
      this.waiting.get(id)?.(parsed);
    }
  }
}

test(
  'the bridge this container starts drives a page and answers with what it read',
  { skip: noBrowser, timeout: 120_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-bridge-'));
    const socketPath = join(directory, 'control.sock');
    const bundle = bundleBridge(directory);
    const server = createServer((_, response) => {
      response.setHeader('content-type', 'text/html');
      response.end(`<title>local bridge</title><h1>${marker}</h1>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const worker = await startContainerBrowserWorker({
      socketPath,
      dataRoot: directory,
      createComputer: (dataRoot) =>
        createAgentBrowserComputer({
          dataRoot,
          browserExecutable: executable,
          privateNetwork: true,
          headless: true,
          viewport: { width: 1356, height: 900 },
        }),
    });
    const previous = process.env.MUTE_BROWSER_SOCKET;
    process.env.MUTE_BROWSER_SOCKET = socketPath;
    const launched: { command: string; args: string[]; socket: string | undefined }[] = [];
    const launch = (command: string, args: string[], options: SpawnOptionsWithoutStdio) => {
      launched.push({ command, args, socket: options.env?.MUTE_BROWSER_SOCKET });
      // The image builds /app/bridge.mjs and starts it by that path. The bundle built above is the
      // Same file at a path this machine can write, so the argument is the only thing replaced.
      const replaced = args.map((argument) => (argument === '/app/bridge.mjs' ? bundle : argument));
      return spawn(
        command === 'node' ? process.execPath : command,
        replaced,
        options,
      ) as ChildProcessWithoutNullStreams;
    };
    const process_ = localBridgeProcess(launch).launch();
    const session = new BridgeSession(process_, socketPath, bundle);
    const namespace = browserNamespace(directory);
    try {
      const opened = await session.send(
        {
          id: randomUUID(),
          namespace,
          threadId: 'local-bridge-thread',
          method: 'act',
          input: { action: 'open', url: `http://127.0.0.1:${port}/` },
        },
        45_000,
      );
      assert.equal(opened.ok, true, `open failed: ${JSON.stringify(opened).slice(0, 600)}`);
      // One request per bridge process: the launcher starts a bridge for a call, the worker answers
      // It and closes the socket, and the bridge exits. The answer has to carry what the page said,
      // Or the socket opened and nothing behind it answered.
      assert.match(
        JSON.stringify(opened.result),
        new RegExp(marker),
        `the page text did not come back: ${JSON.stringify(opened.result).slice(0, 600)}`,
      );
      assert.equal(launched.length, 1, JSON.stringify(launched));
      assert.equal(launched[0]?.command, 'node', JSON.stringify(launched));
      assert.equal(launched[0]?.args[0], '/app/bridge.mjs', JSON.stringify(launched));
      assert.equal(
        launched[0]?.socket,
        socketPath,
        `the bridge was started without the socket path: ${JSON.stringify(launched)}`,
      );
    } finally {
      process_.kill('SIGKILL');
      if (previous === undefined) delete process.env.MUTE_BROWSER_SOCKET;
      else process.env.MUTE_BROWSER_SOCKET = previous;
      await worker.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  },
);
