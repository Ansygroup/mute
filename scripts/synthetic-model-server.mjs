#!/usr/bin/env node
// A synthetic OpenAI-compatible model, for checking the first run without leaving the machine.
//
// It answers the two requests a compatible connection makes: a model list, and a chat completion.
// The reply is fixed text, so a screenshot of a chat thread proves the app reached a model and
// Rendered its answer, and proves nothing about any real model's quality. Nothing leaves the
// Runner: no key, no outbound call, no account.
//
// SYNTHETIC_TOOL_CALLS=1 additionally answers with scripted tool calls before the text, so a turn
// can be driven through steps without a model key, a network, or a provider account. It is OFF
// unless that variable is set to exactly '1': a canned reply is a test fixture, and the only thing
// between a person and one is an environment variable nobody sets on a shipped build. Every request
// logs the tool declarations it received, which is also a free check on the prompt floor - the
// nineteen names the app sends are the same nineteen the performance lane measures.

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
// Off by default, and only the exact string '1' turns it on.
const scripted = process.env.SYNTHETIC_TOOL_CALLS === '1';
// How long each server-sent chunk waits. A scripted turn that finishes in 200 ms gives the interface
// no moment to draw a step, and a screenshot of it is a screenshot of nothing.
const stepMs = Number(process.env.SYNTHETIC_STEP_MS ?? '0');
// The tools a scripted turn calls, in order, then the text. `skills` and `memory` are named because
// they answer inside the app: a workspace command needs a container, and a machine without one can
// only ever produce a failed step.
const scriptedCalls = (process.env.SYNTHETIC_TOOL_NAMES ?? 'skills,memory')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean)
  .map((name) => ({ name, arguments: name === 'memory' ? '{"query":"price"}' : '{}' }));

/** The tool call this conversation is owed, if any: one per tool result already present. */
function scriptedCall(messages) {
  if (!scripted) return null;
  const results = (messages ?? []).filter((message) => message.role === 'tool').length;
  const next = scriptedCalls[results];
  return next ? { id: `synthetic-call-${results + 1}`, ...next } : null;
}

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

function completion(stream, messages) {
  const created = Math.floor(Date.now() / 1000);
  const call = scriptedCall(messages);
  const message = call
    ? {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          },
        ],
      }
    : { role: 'assistant', content: reply };
  if (!stream) {
    return JSON.stringify({
      id: 'synthetic-completion',
      object: 'chat.completion',
      created,
      model,
      choices: [{ index: 0, message, finish_reason: call ? 'tool_calls' : 'stop' }],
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
  if (call)
    return [
      chunk({ role: 'assistant', content: '' }, null),
      chunk(
        {
          tool_calls: [
            {
              index: 0,
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: call.arguments },
            },
          ],
        },
        null,
      ),
      chunk({}, 'tool_calls'),
      'data: [DONE]\n\n',
    ].join('');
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
      let messages;
      try {
        const parsed = JSON.parse(body || '{}');
        stream = Boolean(parsed.stream);
        messages = parsed.messages;
        // The declarations, in the log: the count is a floor the performance lane measures, and a
        // request that changes it should be visible in the run that changed it.
        const tools = (parsed.tools ?? []).map((tool) => tool?.function?.name ?? tool?.name);
        console.log(
          `${new Date().toISOString()} completion ${served.completions} tools=${tools.length} ${tools.join(',')}`,
        );
      } catch {
        stream = false;
      }
      response.writeHead(200, {
        'content-type': stream ? 'text/event-stream' : 'application/json',
        'cache-control': 'no-cache',
      });
      if (!stream || stepMs <= 0) {
        response.end(completion(stream, messages));
        return;
      }
      const parts = completion(true, messages).split('\n\n').filter(Boolean);
      void (async () => {
        for (const part of parts) {
          response.write(`${part}\n\n`);
          await new Promise((done) => setTimeout(done, stepMs));
        }
        response.end();
      })();
    });
    return;
  }
  response.writeHead(404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: { message: `no route for ${url.pathname}` } }));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`synthetic model listening on http://127.0.0.1:${port}/v1 as ${model}`);
});
