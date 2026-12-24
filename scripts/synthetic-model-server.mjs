#!/usr/bin/env node
// A synthetic OpenAI-compatible model, for checking the first run without leaving the machine.
//
// It answers the two requests a compatible connection makes: a model list, and a chat completion.
// The reply is fixed text, so a screenshot of a chat thread proves the app reached a model and
// Rendered its answer, and proves nothing about any real model's quality. Nothing leaves the
// Runner: no key, no outbound call, no account.

import { createServer } from 'node:http';

const port = Number(process.env.SYNTHETIC_MODEL_PORT ?? 4315);
const reply = process.env.SYNTHETIC_MODEL_REPLY ?? 'Synthetic local reply: the first run works.';
const model = process.env.SYNTHETIC_MODEL_ID ?? 'synthetic-local';
const contextWindow = Number(process.env.SYNTHETIC_MODEL_CONTEXT ?? 65_536);
// Counted, not assumed: the first-run-chat job's log once said "model live:false" and nobody could
// tell whether the app had ever called this server. /health now answers with the counts, so the
// acceptance records what the app actually did, and this file keeps a bounded line per request for
// the evidence upload.
const served = { models: 0, completions: 0 };

function models() {
  return {
    object: 'list',
    data: [
      {
        id: model,
        object: 'model',
        created: 1_765_000_000,
        owned_by: 'synthetic',
        context_length: contextWindow,
        top_provider: { context_length: contextWindow, max_completion_tokens: 4096 },
        supported_parameters: ['tools'],
      },
    ],
  };
}

function completion(stream) {
  const created = Math.floor(Date.now() / 1000);
  const message = { role: 'assistant', content: reply };
  if (!stream) {
    return JSON.stringify({
      id: 'synthetic-completion',
      object: 'chat.completion',
      created,
      model,
      choices: [{ index: 0, message, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    });
  }
  const chunk = (delta, finish) =>
    `data: ${JSON.stringify({
      id: 'synthetic-completion',
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  return [
    chunk({ role: 'assistant', content: '' }, null),
    chunk({ content: reply }, null),
    chunk({}, 'stop'),
    'data: [DONE]\n\n',
  ].join('');
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ ok: true, model, served }));
    return;
  }
  if (url.pathname.endsWith('/models')) {
    served.models += 1;
    console.log(`${new Date().toISOString()} models ${served.models}`);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(models()));
    return;
  }
  if (url.pathname.endsWith('/chat/completions')) {
    served.completions += 1;
    console.log(`${new Date().toISOString()} completions ${served.completions}`);
    let body = '';
    request.on('data', (chunk) => (body += String(chunk)));
    request.on('end', () => {
      let stream = false;
      try {
        stream = Boolean(JSON.parse(body || '{}').stream);
      } catch {
        stream = false;
      }
      response.writeHead(200, {
        'content-type': stream ? 'text/event-stream' : 'application/json',
        'cache-control': 'no-cache',
      });
      response.end(completion(stream));
    });
    return;
  }
  response.writeHead(404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: { message: `no route for ${url.pathname}` } }));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`synthetic model listening on http://127.0.0.1:${port}/v1 as ${model}`);
});
