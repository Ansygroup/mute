#!/usr/bin/env node
// Watches the sandbox a run happened in: processes, listening ports, free disk, servers left
// Behind, and secrets written into files. A sample it could not take is missing, and a
// Record with anything missing never reads as a pass.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { sandboxVerdict } from './sandbox-verdict.mjs';

const started = Date.now();
const arg = (name, fallback) => {
  const index = process.argv.indexOf('--' + name);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};

const dir = resolve(arg('dir', process.cwd()));
const before = arg('before');
const out = arg('out');
const missing = [];

function sh(command, args) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', timeout: 20000 });
  } catch (error) {
    missing.push('could not run ' + command + ': ' + String(error.message).slice(0, 120));
    return '';
  }
}

const processes = sh('ps', ['-eo', 'pid,comm,args']).split('\n').filter(Boolean).slice(1);
const nodeProcesses = processes.filter((line) => /\bnode\b/.test(line));
const servers = nodeProcesses
  .filter((line) => /src\/server\/index\.ts/.test(line))
  .map((line) => Number(line.trim().split(/\s+/)[0]))
  .filter((pid) => Number.isInteger(pid));
const listeners = sh('ss', ['-ltnH'])
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const fields = line.trim().split(/\s+/);
    const local = fields[3] ?? '';
    const port = Number(local.split(':').pop());
    return { address: local, port: Number.isInteger(port) ? port : null };
  })
  .filter((entry) => entry.port !== null);

const disk = sh('df', ['-Pm', dir]).split('\n')[1] ?? '';
const diskFreeMb = Number(disk.trim().split(/\s+/)[3]);

const secretPattern =
  /(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,})/;
const tokenFiles = [];
const fixtureTokens = [];
let scanned = 0;
function walk(path, depth) {
  if (depth > 6 || scanned > 4000 || tokenFiles.length > 20) return;
  let entries = [];
  try {
    entries = readdirSync(path, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(path, entry.name);
    if (entry.isDirectory()) {
      walk(full, depth + 1);
      continue;
    }
    if (!entry.isFile()) continue;
    scanned += 1;
    let size = 0;
    try {
      size = statSync(full).size;
    } catch {
      continue;
    }
    if (size > 2_000_000) continue;
    let text = '';
    try {
      text = readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (secretPattern.test(text)) {
      // A fake token in a test fixture is expected; the same string in runtime files is a leak.
      if (/\/(tests?|evals?|fixtures?)\//.test(full)) fixtureTokens.push(full);
      else tokenFiles.push(full);
    }
  }
}
walk(dir, 0);

let diff = null;
if (before) {
  try {
    const previous = JSON.parse(readFileSync(before, 'utf8'));
    const beforePorts = new Set((previous.claims?.listeners ?? []).map((entry) => entry.port));
    const afterPorts = new Set(listeners.map((entry) => entry.port));
    diff = {
      newPorts: [...afterPorts].filter((port) => !beforePorts.has(port)),
      closedPorts: [...beforePorts].filter((port) => !afterPorts.has(port)),
      diskFreeDeltaMb:
        Number.isFinite(diskFreeMb) && Number.isFinite(previous.claims?.diskFreeMb)
          ? diskFreeMb - previous.claims.diskFreeMb
          : null,
      leftoverServers: servers.filter((pid) => !(previous.claims?.servers ?? []).includes(pid)),
    };
  } catch (error) {
    missing.push('could not read the before snapshot: ' + String(error.message).slice(0, 120));
  }
}

const claims = {
  dir,
  processes: processes.length,
  nodeProcesses: nodeProcesses.length,
  servers,
  listeners,
  diskFreeMb: Number.isFinite(diskFreeMb) ? diskFreeMb : null,
  scannedFiles: scanned,
  tokenFiles,
  fixtureTokens,
  diff,
};
if (claims.diskFreeMb === null) missing.push('free disk could not be read');
if (listeners.length === 0 && !sh('ss', ['-ltnH']).trim())
  missing.push('no listener table readable');

const verdict = sandboxVerdict(
  {
    tokenFiles,
    leftoverServers: diff?.leftoverServers ?? [],
    newPorts: diff?.newPorts ?? [],
  },
  missing,
);

const inputsHash = createHash('sha256').update(JSON.stringify(claims)).digest('hex').slice(0, 16);
const record = {
  agent: 'sandbox-watcher',
  commitSha: null,
  inputsHash,
  verdict,
  claims,
  evidence: { dir, scannedFiles: scanned },
  missing,
  cost: { requests: 0, tokens: 0, runtimeMs: Date.now() - started },
  startedAt: new Date(started).toISOString(),
  finishedAt: new Date().toISOString(),
};
const target = out ?? '/tmp/agent-runs/sandbox-watcher-' + inputsHash + '.json';
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(record, null, 2) + '\n');
console.log(JSON.stringify(record, null, 2));
