// The tool-count run's own checks. A table from a set that hides tools means nothing unless the set
// is what it says it is, and unless a pass is only counted when the call actually happened - so the
// set's shape and the search path are both asserted here, against a stub rather than a model.

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import test from 'node:test';
import {
  runEval,
  searchCatalogue,
  searchTool,
  searchToolName,
  type EvalTool,
} from '../scripts/lib/local-model-eval.mts';
import { declarationSets } from '../scripts/lib/local-model-sets.mts';

const memoryTool: EvalTool = {
  name: 'memory',
  description: 'Remember, save, find or forget what the owner told you.',
  parameters: { type: 'object', properties: { action: { type: 'string' } }, required: ['action'] },
};
const browserTool: EvalTool = {
  name: 'browser',
  description: 'Open a page in the browser and read it.',
  parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
};

const toolCall = (name: string, args: unknown, id = 'call_1') => ({
  choices: [
    {
      message: {
        content: null,
        tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
      },
    },
  ],
});

/** A stub that answers like a model, one canned body per request, and records what it was sent. */
async function stub(answers: unknown[]): Promise<{
  url: string;
  seen: Array<Record<string, unknown>>;
  close: () => Promise<void>;
}> {
  const seen: Array<Record<string, unknown>> = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      seen.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(answers[seen.length - 1] ?? answers.at(-1)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    seen,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('the product set declares the search, and every tool it hides is still reachable', () => {
  const [product] = declarationSets('product');
  const declared = product.tools.map((tool) => tool.name);
  const behind = (product.behind ?? []).map((tool) => tool.name);
  assert.ok(declared.includes(searchToolName), 'the way back to a hidden tool is declared');
  assert.ok(behind.length > 0, 'a set that hides nothing is not a tool-count set');
  assert.equal(
    new Set([...declared, ...behind]).size,
    declared.length + behind.length,
    'no tool is both declared and behind the search',
  );
  // Six is the product's own cap; the search tool is added on top of it.
  assert.ok(product.tools.length <= 7, `product declared ${product.tools.length} tools`);
});

test('the eight set declares eight, and it is the search plus seven tools', () => {
  const [first8] = declarationSets('first8');
  assert.equal(first8.tools.length, 8);
  assert.equal(first8.tools[0].name, searchToolName);
  assert.ok((first8.behind ?? []).length > 0);
});

test('every counted set keeps the required parameters the brief set gives a tool', () => {
  const [brief, product, first8] = declarationSets('brief,product,first8');
  const byName = new Map(brief.tools.map((tool) => [tool.name, tool]));
  for (const set of [product, first8]) {
    for (const tool of set.tools) {
      const reference = byName.get(tool.name);
      if (!reference) continue;
      const requiredOf = (value: EvalTool) =>
        ((value.parameters as { required?: string[] } | undefined)?.required ?? []).slice().sort();
      assert.deepEqual(requiredOf(tool), requiredOf(reference), `${set.kind}.${tool.name}`);
    }
  }
});

test('the search finds a tool by the words a person uses for the act', () => {
  const found = searchCatalogue('remember that my passport expires', [memoryTool, browserTool]);
  assert.deepEqual(
    found.map((tool) => tool.name),
    ['memory'],
  );
  const page = searchCatalogue('open a page and read it', [memoryTool, browserTool]);
  assert.deepEqual(
    page.map((tool) => tool.name),
    ['browser'],
  );
});

test('a case that searches first passes, and the table says it cost a second turn', async () => {
  const server = await stub([
    toolCall(searchToolName, { query: 'remember something for me' }, 'call_1'),
    toolCall('memory', { action: 'save' }, 'call_2'),
  ]);
  try {
    const report = await runEval({
      baseUrl: server.url,
      model: 'mute-local-4b',
      system: 'You are Mute.',
      tools: [searchTool],
      behind: [memoryTool, browserTool],
      cases: [{ ask: 'Remember that my passport expires in March 2028.', tool: 'memory' }],
    });
    const result = report.results[0];
    assert.equal(result.ok, true);
    assert.equal(result.route, 'searched');
    assert.equal(result.turns, 2);
    // The second request carries what the search returned, as a tool message and as a declaration.
    const second = server.seen[1] as {
      messages: Array<{ role: string }>;
      tools: Array<{ function: { name: string } }>;
    };
    assert.equal(second.messages.at(-1)?.role, 'tool');
    assert.ok(second.tools.some((tool) => tool.function.name === 'memory'));
    assert.equal(report.promptChars > 0, true);
  } finally {
    await server.close();
  }
});

test('a case that searches and then answers in words is a failure, and it is named as one', async () => {
  const server = await stub([
    toolCall(searchToolName, { query: 'remember something for me' }, 'call_1'),
    {
      choices: [
        {
          message: {
            content:
              'Remembered: Your passport expires in March 2028. This fact is now stored in your personal memory.',
          },
        },
      ],
    },
  ]);
  try {
    const report = await runEval({
      baseUrl: server.url,
      model: 'mute-local-4b',
      system: 'You are Mute.',
      tools: [searchTool],
      behind: [memoryTool],
      cases: [{ ask: 'Remember that my passport expires in March 2028.', tool: 'memory' }],
    });
    const result = report.results[0];
    assert.equal(result.ok, false);
    assert.equal(result.route, 'searched');
    assert.match(result.problem ?? '', /answered in words instead of calling memory/);
    assert.match(result.said ?? '', /Remembered/);
  } finally {
    await server.close();
  }
});

test('a reply that only claims the action never counts as a call', async () => {
  const server = await stub([
    {
      choices: [
        {
          message: {
            content:
              'Remembered: Your passport expires in March 2028. This fact is now stored in your personal memory.',
          },
        },
      ],
    },
  ]);
  try {
    const report = await runEval({
      baseUrl: server.url,
      model: 'mute-local-4b',
      system: 'You are Mute.',
      tools: [searchTool],
      behind: [memoryTool],
      cases: [{ ask: 'Remember that my passport expires in March 2028.', tool: 'memory' }],
    });
    assert.equal(report.results[0].ok, false);
    assert.equal(report.results[0].route, 'none');
    assert.equal(report.passed, 0);
  } finally {
    await server.close();
  }
});

test('the no-tool case is the one row where not calling is the pass', async () => {
  const server = await stub([{ choices: [{ message: { content: '408' } }] }]);
  try {
    const report = await runEval({
      baseUrl: server.url,
      model: 'mute-local-4b',
      system: 'You are Mute.',
      tools: [searchTool],
      behind: [memoryTool],
      cases: [{ ask: 'What is 17 times 24?', tool: '' }],
    });
    assert.equal(report.results[0].ok, true);
    assert.equal(report.results[0].expected, '(no tool)');
    assert.equal(report.results[0].turns, 1);
  } finally {
    await server.close();
  }
});

test('a set that declares everything never pays for a search turn', async () => {
  const server = await stub([toolCall('memory', { action: 'save' })]);
  try {
    const report = await runEval({
      baseUrl: server.url,
      model: 'mute-local-4b',
      system: 'You are Mute.',
      tools: [memoryTool],
      cases: [{ ask: 'Remember that my passport expires in March 2028.', tool: 'memory' }],
    });
    assert.equal(report.results[0].ok, true);
    assert.equal(report.results[0].route, 'direct');
    assert.equal(report.results[0].turns, 1);
  } finally {
    await server.close();
  }
});

test('a set that hides tools carries the product’s own instruction to use the search', async () => {
  const hidden = await stub([{ choices: [{ message: { content: '408' } }] }]);
  try {
    await runEval({
      baseUrl: hidden.url,
      model: 'mute-local-4b',
      system: 'You are Mute.',
      tools: [searchTool],
      behind: [memoryTool],
      cases: [{ ask: 'What is 17 times 24?', tool: '' }],
    });
    const systemMessage = (hidden.seen[0] as { messages: Array<{ content: string }> }).messages[0];
    assert.match(systemMessage.content, /Use mute_tool_search to load deferred tools\./);
  } finally {
    await hidden.close();
  }
  const whole = await stub([{ choices: [{ message: { content: '408' } }] }]);
  try {
    await runEval({
      baseUrl: whole.url,
      model: 'mute-local-4b',
      system: 'You are Mute.',
      tools: [memoryTool],
      cases: [{ ask: 'What is 17 times 24?', tool: '' }],
    });
    const systemMessage = (whole.seen[0] as { messages: Array<{ content: string }> }).messages[0];
    assert.doesNotMatch(systemMessage.content, /mute_tool_search/);
  } finally {
    await whole.close();
  }
});
