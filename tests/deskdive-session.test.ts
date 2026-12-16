import assert from 'node:assert/strict';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DeskDiveSession } from '../src/providers/deskdive/session.ts';

// A fake child that speaks the same line-delimited JSON-RPC.
// The supervisor's timeout, crash and shutdown paths are exercised without a display.

const fake = `#!/usr/bin/env node
let buffer = '';
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, i).trim();
    buffer = buffer.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18' } });
    else if (msg.method === 'tools/list') send({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'desktop_observe' }, { name: 'desktop_act' }] } });
    else if (msg.method === 'tools/call') {
      const name = msg.params && msg.params.name;
      if (name === 'desktop_observe') send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'screen' }] } });
      else if (name === 'hang') { /* never answers */ }
      else if (name === 'die') process.exit(3);
      else send({ jsonrpc: '2.0', id: msg.id, error: { message: 'Method not found' } });
    }
  }
});
`;

async function fakeBinary(script = fake): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'deskdive-fake-'));
  const path = join(dir, 'fake.mjs');
  await writeFile(path, script);
  await chmod(path, 0o755);
  return path;
}

test('the supervisor starts the child, lists its tools and calls one', async () => {
  const session = new DeskDiveSession({ binary: await fakeBinary() });
  const tools = await session.start();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['desktop_observe', 'desktop_act'],
  );
  const answer = await session.call('desktop_observe', {});
  assert.deepEqual(answer, { content: [{ type: 'text', text: 'screen' }] });
  await session.stop();
  assert.equal(session.running, false);
});

test('a call that never answers ends at the timeout and the child is killed', async () => {
  const session = new DeskDiveSession({ binary: await fakeBinary(), callTimeoutMs: 300 });
  await session.start();
  const pid = session.pid();
  await assert.rejects(() => session.call('hang', {}), /did not answer hang within 300 ms/);
  assert.equal(session.running, false);
  assert.ok(pid);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.throws(() => process.kill(pid!, 0));
});

test('a child that dies rejects the call in flight instead of hanging', async () => {
  const session = new DeskDiveSession({ binary: await fakeBinary(), callTimeoutMs: 5_000 });
  await session.start();
  await assert.rejects(() => session.call('die', {}), /DeskDive stopped/);
});

test('stopping a session that is not running does nothing', async () => {
  const session = new DeskDiveSession({ binary: await fakeBinary() });
  await session.stop();
  assert.equal(session.running, false);
});
