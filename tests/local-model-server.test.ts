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
    // A server that takes the request and answers with nothing in it: 200, and an empty content.
    if (request.url?.endsWith('/chat/completions') && mode === 'empty') {
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({ choices: [{ message: { role: 'assistant', content: '' } }] }),
      );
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
  await server.probe(5_000);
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

test('a server that answers 200 with nothing in it is not ready, and the probe says so', async () => {
  // The readiness lie one level below the status code: the request succeeded, so the probe called it
  // ready and drained the body without reading it. A model that spends its one token thinking
  // returns 200 with content "", which is an answer in the HTTP sense and in no other, and the app
  // then said the model was ready and hid the one control that adds a key.
  const silent = await start('empty');
  const listed = await silent.started;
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
