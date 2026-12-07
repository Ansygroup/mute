import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runChildScript } from '../src/providers/child-script.ts';
import { runProcess, serviceEnvironment } from '../src/providers/process.ts';

/*
 * Two bugs of one family cost us a night each: a child that inherits the
 * parent's execArgv, and a child born in a temporary directory that cannot
 * resolve a package. Both are properties of how we start the child, so both are
 * tested here against the one function that starts it.
 */

test('a child born in a temporary directory resolves a package', async () => {
  const result = await runChildScript(
    `import pg from 'pg';
console.log(typeof pg.Pool);`,
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'function');
});

test('the same script without the helper cannot resolve the package', async () => {
  // The evidence that the helper is what makes the first test pass: the same
  // Script, in the same kind of directory, started the old way.
  const directory = await mkdtemp(join(tmpdir(), 'bare-child-'));
  const file = join(directory, 'child.mjs');
  await writeFile(file, `import pg from 'pg';\nconsole.log(typeof pg.Pool);`);
  try {
    const result = await runProcess(process.execPath, ['--import', 'tsx', file], {
      env: serviceEnvironment(),
    });
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr, /ERR_MODULE_NOT_FOUND/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the child runs with the arguments it was given, not the ones the parent carried', async () => {
  const result = await runChildScript(`console.log(JSON.stringify(process.execArgv));`, {
    args: (file) => ['--import', 'tsx', '--no-warnings', file],
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), ['--import', 'tsx', '--no-warnings']);
});

test('a child started by the helper can fork, and the fork inherits no input flag', async () => {
  const result = await runChildScript(
    `import { fork } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const grandchild = join(import.meta.dirname, 'grandchild.mjs');
await writeFile(grandchild, 'process.send({ argv: process.execArgv });');
const forked = fork(grandchild, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
forked.once('message', (message) => { console.log(JSON.stringify(message.argv)); forked.kill(); });`,
  );
  assert.equal(result.exitCode, 0, result.stderr);
  const inherited = JSON.parse(result.stdout.trim()) as string[];
  assert.equal(inherited.includes('--input-type=module'), false);
});

test('the trap the helper avoids is still real for a raw fork', async () => {
  // Negative control: the same forking child, started the way that broke the
  // Channel test. Without this the guard above could be passing for no reason.
  const script = `import { fork } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const grandchild = join(import.meta.dirname, 'grandchild.mjs');
await writeFile(grandchild, 'process.send({ ok: true });');
const forked = fork(grandchild, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
forked.stderr.on('data', (chunk) => process.stderr.write(chunk));
forked.once('exit', (code) => process.exit(code ?? 1));`;
  const result = await runProcess(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '--eval', script],
    { env: serviceEnvironment() },
  );
  assert.notEqual(result.exitCode, 0);
  assert.match(result.stderr, /ERR_INPUT_TYPE_NOT_ALLOWED/);
});
