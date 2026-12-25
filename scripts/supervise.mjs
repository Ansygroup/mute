// Keeps one long-running server process alive.
// A process that exits is started again; a process that stops answering its health check is
// Stopped and started again. Restarts are bounded, so a broken start cannot loop forever.
// Used by `scripts/start.mjs` and by the self-host image, whose CMD is this file.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const quoteWindowsArg = (value) =>
  /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(value)
    ? value
    : `"${String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;

const defaults = {
  restartLimit: 5,
  windowMs: 10 * 60_000,
  backoffMs: [500, 1_000, 2_000, 5_000, 10_000],
  killGraceMs: 10_000,
  healthIntervalMs: 30_000,
  healthTimeoutMs: 10_000,
  healthFailures: 3,
  healthStartupMs: 120_000,
};

export function supervise(options) {
  const {
    command,
    args = [],
    env = process.env,
    health,
    log = () => {},
    restartLimit = defaults.restartLimit,
    windowMs = defaults.windowMs,
    backoffMs = defaults.backoffMs,
    killGraceMs = defaults.killGraceMs,
    healthIntervalMs = defaults.healthIntervalMs,
    healthTimeoutMs = defaults.healthTimeoutMs,
    healthFailures = defaults.healthFailures,
    healthStartupMs = defaults.healthStartupMs,
    spawnChild = spawn,
  } = options;
  let child;
  let exited = true;
  let stopping = false;
  let givingUp = false;
  let checking = false;
  let failures = 0;
  let startedAt = Date.now();
  let restartTimer;
  let healthTimer;
  const restarts = [];
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const finish = (reason) => {
    if (restartTimer) clearTimeout(restartTimer);
    if (healthTimer) clearInterval(healthTimer);
    restartTimer = undefined;
    healthTimer = undefined;
    resolveDone({ reason, restarts: restarts.length });
  };

  const stopChild = () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const kill = setTimeout(() => child?.kill('SIGKILL'), killGraceMs);
    kill.unref();
  };

  const onExit = (code, signal) => {
    if (exited) return;
    exited = true;
    if (stopping) return finish('stopped');
    if (givingUp) return finish('gave-up');
    const at = Date.now();
    while (restarts.length && at - restarts[0] > windowMs) restarts.shift();
    restarts.push(at);
    if (restarts.length > restartLimit) {
      givingUp = true;
      const minutes = Math.max(1, Math.round(windowMs / 60_000));
      log(
        `The server stopped ${restarts.length} times in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, so it is not started again.`,
      );
      return finish('gave-up');
    }
    const delay = backoffMs[Math.min(restarts.length - 1, backoffMs.length - 1)];
    log(`The server stopped (${signal ?? `code ${code}`}). Starting it again in ${delay} ms.`);
    restartTimer = setTimeout(start, delay);
  };

  const probe = () =>
    new Promise((resolve) => {
      const request = http.get(
        {
          hostname: health.hostname ?? '127.0.0.1',
          port: health.port,
          path: health.path ?? '/api/health',
          headers: health.headers ?? {},
          timeout: healthTimeoutMs,
        },
        (response) => {
          response.resume();
          resolve(response.statusCode === 200);
        },
      );
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve(false));
    });

  const check = async () => {
    if (checking || stopping || givingUp || exited) return;
    checking = true;
    try {
      if (await probe()) {
        failures = 0;
        return;
      }
      // A server that is still starting has not had a chance to answer yet.
      if (Date.now() - startedAt < healthStartupMs) return;
      failures += 1;
      if (failures < healthFailures) return;
      failures = 0;
      log(`The server did not answer its health check ${healthFailures} times; restarting it.`);
      stopChild();
    } finally {
      checking = false;
    }
  };

  function start() {
    restartTimer = undefined;
    startedAt = Date.now();
    exited = false;
    child =
      process.platform === 'win32'
        ? spawnChild([command, ...args].map(quoteWindowsArg).join(' '), {
            env,
            stdio: 'inherit',
            shell: true,
          })
        : spawnChild(command, args, { env, stdio: 'inherit', shell: false });
    child.on('exit', onExit);
    child.on('error', (error) => {
      log(`The server could not be started: ${error.message}`);
      if (child?.pid === undefined) onExit(null, null);
    });
    if (health && !healthTimer) healthTimer = setInterval(() => void check(), healthIntervalMs);
  }

  start();

  return {
    done,
    get restarts() {
      return restarts.length;
    },
    stop: () =>
      new Promise((resolve) => {
        if (stopping) return resolve();
        stopping = true;
        if (exited || !child) {
          finish('stopped');
          return resolve();
        }
        child.once('exit', () => resolve());
        stopChild();
      }),
  };
}

export function healthFromEnvironment(environment) {
  if (!environment.MUTE_AUTH_TOKEN) return undefined;
  const port = Number(environment.PORT ?? 4310);
  const origin = new URL(environment.MUTE_PUBLIC_URL ?? `http://localhost:${port}`);
  return {
    port,
    headers: { host: origin.host, authorization: `Bearer ${environment.MUTE_AUTH_TOKEN}` },
  };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error('Usage: node supervise.mjs <command> [args...]');
    process.exitCode = 2;
    return;
  }
  const supervisor = supervise({
    command,
    args,
    health: healthFromEnvironment(process.env),
    log: (line) => console.error(line),
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void supervisor.stop());
  const outcome = await supervisor.done;
  process.exitCode = outcome.reason === 'stopped' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
