// Starts the craft bridge and reads what the machine says is listening on its port.
//
// A Script rather than a test: the bridge needs npx to fetch the pinned supergateway and the
// Craft-anything CLI on PATH, and CI has neither, so a test would have to skip there and add a
// Skipped test to a suite whose skip ceiling is twenty.
//
// Run it with `node scripts/check-craft-bridge.mjs` on the machine that runs the bridge.
//
// It exits non-zero when anything but 127.0.0.1 is listening, and when the port answers from an
// Address other than loopback.
import { execFileSync, spawn } from 'node:child_process';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';

// The command comes from the app, not from a second copy here.
// This script proves that the bridge the app starts listens on loopback only, so a copy that
// Drifted from the app would prove it about a command nobody runs.
const { craftBridgeCommand, craftBridgePort } = await import('../src/server/craft-bridge.ts');

const port = craftBridgePort;
const { command, args } = craftBridgeCommand();
const host = args[args.indexOf('--host') + 1];

function listeners() {
  const table = execFileSync('ss', ['-ltn'], { encoding: 'utf8' });
  return table
    .split('\n')
    .filter((line) => line.includes(`:${port}`))
    .map((line) => line.trim().split(/\s+/)[3] ?? '');
}

function reachable(address, timeoutMs = 2_000) {
  return new Promise((resolve) => {
    const probe = request({ host: address, port, path: '/mcp', method: 'GET', timeout: timeoutMs });
    probe.on('response', () => resolve(true));
    probe.on('timeout', () => {
      probe.destroy();
      resolve(false);
    });
    probe.on('error', () => resolve(false));
    probe.end();
  });
}

const child = spawn(command, args, { stdio: 'ignore' });
const deadline = Date.now() + 90_000;
let listening = [];
while (Date.now() < deadline) {
  listening = listeners();
  if (listening.length > 0) break;
  await new Promise((resolve) => setTimeout(resolve, 500));
}
let failed = false;
try {
  if (listening.length !== 1 || listening[0] !== `${host}:${port}`) {
    console.error(`The bridge is listening on: ${listening.join(', ') || 'nothing'}`);
    failed = true;
  }
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      if (await reachable(address.address)) {
        console.error(`The bridge answered on ${address.address}:${port}, which is not loopback.`);
        failed = true;
      }
    }
  }
  if (!failed) console.log(`The bridge listens on ${host}:${port} only.`);
} finally {
  child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
