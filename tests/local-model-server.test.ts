// The server is a process Mute starts on someone else's computer, so the test runs a real process
// That answers the way the real one does: readiness, a machine that cannot load the model, a port
// Another program holds, and a server that never answers.

import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { localModelId } from '../src/providers/local-model/registry.ts';
import {
  LocalServerError,
  serverArguments,
  startLocalServer,
} from '../src/providers/local-model/server.ts';

const fake = `import { createServer } from 'node:http';
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
};
const port = Number(arg('--port', '0'));
const alias = arg('--alias', '${localModelId}');
const mode = process.env.FAKE_MODE ?? 'serve';
if (mode === 'crash') {
  console.error('llama_model_load: illegal instruction');
  process.exit(1);
}
if (mode === 'hang') {
  setInterval(() => {}, 1000);
} else {
  createServer((request, response) => {
    if (request.url?.endsWith('/models')) {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ data: [{ id: mode === 'foreign' ? 'somebody-else' : alias }] }));
      return;
    }
    // The probe: a server that lists its model and cannot run it is the state that hid the way in
    // on 0.10.30, so the fake can be either kind.
    if (request.url?.endsWith('/chat/completions') && mode === 'serve') {
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }),
      );
      return;
    }
    // A reasoning model: it thought, the one token ran out, and content is empty. The 200 is real
    // and the body says it never answered.
    if (request.url?.endsWith('/chat/completions') && mode === 'reasoning') {
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          choices: [
            {
              message: { role: 'assistant', content: '', reasoning_content: 'The user asks' },
              finish_reason: 'length',
            },
          ],
        }),
      );
      return;
    }
    // A 200 with nothing in it at all.
    if (request.url?.endsWith('/chat/completions') && mode === 'empty') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '' } }] }));
      return;
    }
    response.statusCode = 404;
    response.end();
  }).listen(port, '127.0.0.1');
}
`;

async function fakeServer(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'local-model-server-'));
  const path = join(directory, 'fake-server.mjs');
  await writeFile(path, fake);
  return path;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

async function start(mode: string, options: { readyTimeoutMs?: number } = {}) {
  const path = await fakeServer();
  const port = await freePort();
  const directory = await mkdtemp(join(tmpdir(), 'local-model-log-'));
  process.env.FAKE_MODE = mode;
  const started = startLocalServer({
    binary: process.execPath,
    modelPath: join(directory, 'model.gguf'),
    logPath: join(directory, 'server.log'),
    port,
    readyTimeoutMs: options.readyTimeoutMs ?? 10_000,
    command: {
      binary: process.execPath,
      args: [
        path,
        ...serverArguments({
          modelPath: join(directory, 'model.gguf'),
          port,
          contextTokens: 1024,
          threads: 1,
          modelId: localModelId,
        }),
      ],
    },
  });
  return { started, port, log: join(directory, 'server.log') };
}

test('the server is ready when it lists the model, and stopping it ends the process', async () => {
  const { started, port } = await start('serve');
  const server = await started;
  assert.equal(server.baseUrl, `http://127.0.0.1:${port}/v1`);
  assert.ok(server.pid);
  const listed = await fetch(`${server.baseUrl}/models`).then((response) => response.json());
  assert.equal(listed.data[0].id, localModelId);
  await server.stop();
  await assert.rejects(() => fetch(`${server.baseUrl}/models`), 'the port is closed');
  delete process.env.FAKE_MODE;
});

test('a machine whose processor cannot load the model is told so, in its own words', async () => {
  const { started } = await start('crash');
  await assert.rejects(started, (error: Error) => {
    assert.ok(error instanceof LocalServerError);
    assert.equal(error.code, 'processor');
    assert.match(error.message, /processor or system/);
    assert.match(error.message, /Add a key in Models/);
    // The owner is not shown the server's name or its own log line.
    assert.equal(error.message.toLowerCase().includes('llama'), false, error.message);
    return true;
  });
  delete process.env.FAKE_MODE;
});

test('a port another program holds is refused rather than used', async () => {
  const { started } = await start('foreign');
  await assert.rejects(started, (error: Error) => {
    assert.ok(error instanceof LocalServerError);
    assert.equal(error.code, 'port-in-use');
    assert.match(error.message, /Another program is using the port/);
    return true;
  });
  delete process.env.FAKE_MODE;
});

test('a server that never answers is stopped and reported as a timeout', async () => {
  const { started } = await start('hang', { readyTimeoutMs: 800 });
  await assert.rejects(started, (error: Error) => {
    assert.ok(error instanceof LocalServerError);
    assert.equal(error.code, 'timeout');
    assert.match(error.message, /did not answer in time/);
    return true;
  });
  delete process.env.FAKE_MODE;
});

test('a server that lists its model and cannot answer is not ready, and the probe says so', async () => {
  // The 0.10.30 state: the model list answered, the app said ready, and the first completion was
  // where the machine said no. The probe is the only thing that turns "listed" into "answering".
  const serving = await start('serve');
  const server = await serving.started;
  assert.equal(await server.probe(5_000), 'answered', 'words are the only thing that is ready');
  await server.stop();
  delete process.env.FAKE_MODE;

  const muted = await start('muted');
  const listed = await muted.started;
  const models = await fetch(`${listed.baseUrl}/models`).then((response) => response.json());
  assert.equal(models.data[0].id, localModelId, 'it does list the model it was started with');
  await assert.rejects(listed.probe(5_000), (error: Error) => {
    assert.ok(error instanceof LocalServerError);
    assert.match(error.message, /did not answer/);
    assert.match(error.message, /Add a key in Models/);
    return true;
  });
  await listed.stop();
  delete process.env.FAKE_MODE;
});

test('a model that thinks and says nothing is neither ready nor broken, and the probe names it', async () => {
  // The state one level in from 0.10.30: the server answered 200, so a probe that reads only the
  // status calls the model ready, and the first turn is where the person finds out. Reasoning with
  // no content is its own answer, so it is reported as its own state rather than as failure.
  const thinking = await start('reasoning');
  const server = await thinking.started;
  assert.equal(await server.probe(5_000), 'reasoning-only');
  await server.stop();
  delete process.env.FAKE_MODE;
});

test('a 200 with an empty body does not pass the probe either', async () => {
  const blank = await start('empty');
  const server = await blank.started;
  await assert.rejects(server.probe(5_000), (error: Error) => {
    assert.ok(error instanceof LocalServerError);
    assert.match(error.message, /did not answer/);
    assert.match(error.message, /Add a key in Models/);
    return true;
  });
  await server.stop();
  delete process.env.FAKE_MODE;
});
