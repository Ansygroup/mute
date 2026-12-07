import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess, serviceEnvironment } from '../src/providers/process.ts';

/**
 * A fork inherits `process.execArgv`, so a parent started with `--input-type=module`
 * passes the flag to a fork that has a file argument, and the fork dies in the module
 * resolver before it runs a line. That is what kept the channel test red: its child was
 * started with the flag and forked inside.
 *
 * The guard: a child started from a file can fork, and the trap is still real.
 */
const directoryOf = () => mkdtemp(join(tmpdir(), 'fork-guard-'));

test('a child started from a file can fork, and the flag is what breaks it', async () => {
  const directory = await directoryOf();
  try {
    const grandchild = join(directory, 'grandchild.mjs');
    await writeFile(grandchild, 'process.send({ argv: process.execArgv });\n');
    const child = join(directory, 'child.mjs');
    await writeFile(
      child,
      `import { fork } from 'node:child_process';
const forked = fork(${JSON.stringify(grandchild)}, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
let errors = '';
forked.stderr.on('data', (chunk) => { errors += String(chunk); });
forked.once('message', (message) => { console.log(JSON.stringify(message.argv)); forked.kill(); });
forked.once('exit', (code) => { if (code) { process.stderr.write(errors); process.exit(code); } });
`,
    );
    const options = { timeoutMs: 20_000, env: serviceEnvironment() };
    const fromFile = await runProcess(process.execPath, [child], options);
    assert.equal(fromFile.exitCode, 0, fromFile.stderr);
    assert.equal(JSON.parse(fromFile.stdout.trim()).includes('--input-type=module'), false);

    // The same child, started the way that broke the channel test: the fork dies.
    const withFlag = await runProcess(
      process.execPath,
      ['--input-type=module', '--eval', await readFile(child, 'utf8')],
      options,
    );
    assert.notEqual(withFlag.exitCode, 0);
    assert.match(withFlag.stderr, /ERR_INPUT_TYPE_NOT_ALLOWED/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
