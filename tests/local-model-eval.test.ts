// The eval's own check: the stub answers like a model, including the ways a model gets it wrong, and
// The report has to name each of them rather than count a pass.

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import test from 'node:test';
import {
  evalBody,
  judge,
  runEval,
  type EvalCase,
  type EvalTool,
} from '../scripts/lib/local-model-eval.mts';

const tools: EvalTool[] = [
  {
    name: 'send_message',
    description: 'Send a message to someone.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'memory',
    description: 'Save or read what Mute remembers.',
    parameters: {
      type: 'object',
      properties: { action: { type: 'string' } },
      required: ['action'],
    },
  },
];

const call = (name: string, args: unknown) => ({
  choices: [
    {
      message: {
        content: null,
        tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }],
      },
    },
  ],
});

test('a call with the right name and every required argument passes', () => {
  const testCase: EvalCase = { ask: 'tell Sara', tool: 'send_message' };
  assert.deepEqual(judge(testCase, call('send_message', { text: 'late' }), tools), {
    ok: true,
    returned: 'send_message',
  });
});

test('the wrong tool fails, and the report says which two it saw', () => {
  const testCase: EvalCase = { ask: 'remember this', tool: 'memory' };
  const judged = judge(testCase, call('send_message', { text: 'x' }), tools);
  assert.equal(judged.ok, false);
  assert.equal(judged.returned, 'send_message');
  assert.match(judged.problem ?? '', /called send_message instead of memory/);
});

test('a call missing a required argument fails', () => {
  const testCase: EvalCase = { ask: 'tell Sara', tool: 'send_message' };
  const judged = judge(testCase, call('send_message', {}), tools);
  assert.equal(judged.ok, false);
  assert.match(judged.problem ?? '', /missing text/);
});

test('arguments that are not JSON fail', () => {
  const testCase: EvalCase = { ask: 'tell Sara', tool: 'send_message' };
  const judged = judge(
    testCase,
    {
      choices: [
        {
          message: { tool_calls: [{ function: { name: 'send_message', arguments: 'text: hi' } }] },
        },
      ],
    },
    tools,
  );
  assert.equal(judged.ok, false);
  assert.match(judged.problem ?? '', /not JSON/);
});

test('words where a tool was needed fail, and the words are kept', () => {
  const testCase: EvalCase = { ask: 'tell Sara', tool: 'send_message' };
  const judged = judge(
    testCase,
    { choices: [{ message: { content: 'Sure, I will tell her.' } }] },
    tools,
  );
  assert.equal(judged.ok, false);
  assert.match(judged.problem ?? '', /answered in words/);
  assert.match(judged.said ?? '', /tell her/);
});

test('a question that needs no tool passes when none is called', () => {
  assert.deepEqual(
    judge({ ask: '17 times 24', tool: '' }, { choices: [{ message: { content: '408' } }] }, tools),
    {
      ok: true,
      said: '408',
    },
  );
  const judged = judge({ ask: '17 times 24', tool: '' }, call('memory', { action: 'read' }), tools);
  assert.equal(judged.ok, false);
  assert.match(judged.problem ?? '', /where no tool was needed/);
});

test('the request carries the tools and the instruction, and the run reports its size', async () => {
  const seen: Array<Record<string, unknown>> = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      seen.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      const asked = (seen.at(-1)!.messages as Array<{ content: string }>)[1].content;
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify(
          asked.includes('Sara')
            ? call('send_message', { text: 'ten minutes late' })
            : call('memory', {}),
        ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const report = await runEval({
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'mute-local-4b',
      tools,
      system: 'You are Mute.',
      cases: [
        { ask: 'Send Sara a message.', tool: 'send_message' },
        { ask: 'Remember this.', tool: 'memory' },
      ],
    });
    assert.equal(seen.length, 2);
    assert.equal((seen[0].tools as unknown[]).length, 2);
    assert.equal(seen[0].model, 'mute-local-4b');
    assert.equal(report.total, 2);
    // The first call is complete, the second is missing its required argument.
    assert.equal(report.passed, 1);
    assert.match(report.results[1].problem ?? '', /missing action/);
    assert.equal(
      report.promptChars,
      JSON.stringify(
        evalBody({ model: 'mute-local-4b', tools, system: 'You are Mute.', ask: 'Remember this.' }),
      ).length,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
