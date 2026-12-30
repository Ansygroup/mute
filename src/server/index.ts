import './env-namespace.mjs';
import { pool } from './db.ts';
import {
  authToken,
  dataRoot,
  desktopMode,
  developmentMode,
  host,
  port,
  publicOrigin,
  webRoot,
} from './config.ts';
import { DEV_BUNDLER_IGNORED, devBundlerEnabled } from './dev-bundler.ts';
import { accessKey } from './access.ts';
import { createApplication, createDefaultAdapters } from './composition.ts';
import { reachesApp } from './dev-passthrough.ts';
import { createComputerReadiness } from './computer-readiness.ts';
import { instrumentFetch } from './request-log.ts';
import { enforceRequestBudget } from '../shared/request-budget.ts';

// Request size is a product property on the free tier, which rejects a request over
// A fixed character budget. Sizes and failures are measured and logged in every mode; this
// Switch only turns on the full per-request breakdown, which is for reading one request.
instrumentFetch(
  (process.env.MUTE_REQUEST_LOG ?? (process.env.NODE_ENV === 'production' ? 'off' : 'on')) === 'on',
);
// The character budget sits in the request path, not behind a provider's refusal.
// An oversized turn is trimmed here, deliberately and with a record, before it is sent.
enforceRequestBudget((line) => console.error(line));

let stopping = false;
let closeApplication: (() => Promise<void>) | undefined;
const parent = (
  process as NodeJS.Process & {
    parentPort?: {
      on(event: 'message', listener: (event: { data: unknown }) => void): void;
      postMessage(message: unknown): void;
    };
  }
).parentPort;
const computerEnvironment = [
  'PATH',
  'DOCKER_HOST',
  'DOCKER_CONFIG',
  'DOCKER_CONTEXT',
  'MUTE_WSL_DISTRIBUTION',
  'TEMP',
  'TMP',
];
const computer =
  desktopMode && parent
    ? createComputerReadiness({
        // A tool that reaches for the computer before it is ready: the app prepares it then, not at
        // launch and not while a turn is being answered (desktop/main/startup-gate.mjs).
        onNeeded: () => parent.postMessage({ type: 'mute-computer-needed' }),
      })
    : undefined;
if (computer && parent) {
  parent.on('message', (event) => {
    const message = event.data as {
      type?: string;
      environment?: Record<string, unknown>;
      error?: { code?: unknown; message?: unknown };
      pending?: { message?: unknown };
    } | null;
    if (message?.type !== 'nod-runtime') return;
    if (message.error)
      return computer.update({
        error: {
          code: typeof message.error.code === 'string' ? message.error.code : undefined,
          message:
            typeof message.error.message === 'string'
              ? message.error.message
              : 'It could not start.',
        },
      });
    for (const key of computerEnvironment) {
      const value = message.environment?.[key];
      if (typeof value === 'string') process.env[key] = value;
    }
    // Still arriving is neither ready nor broken: the environment is set so the computer works
    // the moment it lands, and a request made meanwhile is answered with the sentence.
    if (message.pending)
      return computer.update({
        pending: {
          message:
            typeof message.pending.message === 'string'
              ? message.pending.message
              : 'Your private computer is still arriving.',
        },
      });
    computer.update({ ready: true });
  });
}
const starting = (step: string) => {
  if (desktopMode)
    (
      process as NodeJS.Process & { parentPort?: { postMessage(message: unknown): void } }
    ).parentPort?.postMessage({ type: 'nod-starting', step });
};
starting('loaded');
const { app } = await createApplication(createDefaultAdapters(process.env, computer), {
  starting,
});
closeApplication = () => app.close();
if (devBundlerEnabled({ developmentMode, desktopMode })) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: {
      middlewareMode: true,
      ws: { server: app.server },
      watch: { ignored: DEV_BUNDLER_IGNORED },
      fs: {
        deny: [
          '.env',
          '.env.*',
          '**/.git/**',
          '**/.local/**',
          '**/src/server/**',
          '**/src/runtime/**',
          '**/src/providers/**',
          '**/src/ports/**',
          '**/*.pem',
        ],
      },
    },
    appType: 'spa',
  });
  await app.register((await import('@fastify/middie')).default);
  app.use((request, response, next) =>
    reachesApp(request.url) ? next() : vite.middlewares(request, response, next),
  );
  app.addHook('preClose', async () => {
    await vite.close();
  });
} else {
  await app.register((await import('@fastify/static')).default, {
    root: webRoot,
    index: 'index.html',
    wildcard: false,
  });
  app.setNotFoundHandler((request, reply) =>
    reachesApp(request.url)
      ? reply.code(404).send({ error: 'Route not found.' })
      : reply.sendFile('index.html'),
  );
}
async function shutdown(fenced = false) {
  if (stopping) return;
  stopping = true;
  let failed = fenced;
  for (const close of [() => closeApplication?.(), () => pool.end()]) {
    try {
      await close();
    } catch {
      failed = true;
    }
  }
  if (failed) console.error('Some application resources could not close.');
  process.exit(failed ? 1 : 0);
}
process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
if (desktopMode)
  process.on('disconnect', () => {
    void shutdown(true);
  });
starting('listening');
await app.listen({
  port,
  host,
});
const address = app.server?.address();
const listeningPort = address && typeof address === 'object' ? address.port : port;
if (desktopMode)
  (
    process as NodeJS.Process & { parentPort?: { postMessage(message: unknown): void } }
  ).parentPort?.postMessage({
    type: 'mute-ready',
    port: listeningPort,
  });
else if (authToken) console.log(`Mute is ready at ${publicOrigin}`);
else console.log(`Mute is ready at ${publicOrigin}/#access=${await accessKey(dataRoot)}`);
