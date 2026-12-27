// Spawns the Rust kernel once and speaks its line protocol. Queue is FIFO;
// a dead kernel rejects pending plans so the adapter falls back to legacy.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export function createKernelClient(binaryPath) {
  const child = spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = [];
  let dead = false;
  createInterface({ input: child.stdout }).on('line', (line) => {
    const [route, risk, hash, bytes] = line.split('\t');
    pending.shift()?.resolve({ route, risky: risk === '1', hash, normalizedBytes: Number(bytes), refs: [] });
  });
  child.on('exit', () => {
    dead = true;
    while (pending.length) pending.shift().reject(new Error('kernel exited'));
  });
  return {
    plan({ channel, text }) {
      if (dead) return Promise.reject(new Error('kernel dead'));
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
        child.stdin.write(`PLAN\t${channel}\t${String(text).replace(/[\t\n\r]/g, ' ')}\n`);
      });
    },
    close() { child.stdin.end(); child.kill(); },
  };
}
