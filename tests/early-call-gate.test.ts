import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createAgentSession } from '@earendil-works/pi-coding-agent';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import type { RuntimeContext } from '../src/ports/agent.ts';
import { createPiAgent } from '../src/providers/pi/index.ts';
import { createAgentRuntime } from '../src/runtime/index.ts';
import type { ApprovalPort } from '../src/shared/autonomy.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

/*
 * One assistant message can ask for several tools at once, and the provider starts `send_message`
 * and `react_to_message` before the message finishes streaming. That fast path calls the tool's own
 * execute, so a call started early never passes through the runtime's gate. In a turn with nobody
 * in it that is a mutating call with no approval.
 *
 * These cases drive the provider's own loop with a fake model that returns two calls in one message,
 * so they fail while the fast path skips the gate.
 */

type Round = { tools?: { name: string; arguments: Record<string, unknown> }[]; text?: string };

type Request = { messages: { role: string; content?: { type: string; text?: string }[] }[] };

const toolText = (request: Request) =>
  request.messages
    .filter((message) => message.role === 'toolResult')
    .flatMap((message) => (message.content ?? []).filter((part) => part.type === 'text'))
    .map((part) => part.text ?? '')
    .join('\n');

function store() {
  const raised: string[] = [];
  const port: ApprovalPort = {
    grant: async () => null,
    raise: async (request) => {
      raised.push(`${request.action} ${request.target}`);
      return true;
    },
    outstanding: async () => false,
  };
  return { port, raised };
}

function context(directory: string, prompt: string, extra: Partial<RuntimeContext>) {
  return {
    threadId: 'fixture',
    sessionId: 'fixture',
    turnId: 'fixture',
    workspacePath: directory,
    prompt,
    history: [],
    attachments: [],
    signal: new AbortController().signal,
    emit: async () => {},
    delta: () => {},
    reply: async () => {},
    publish: async (path: string) => ({
      id: 'fixture',
      name: path,
      mimeType: 'text/plain',
      size: 1,
      url: '/api/artifacts/fixture',
    }),
    requestCredential: async () => ({ filled: true }),
    integration: async () => ({}),
    manage: async () => ({}),
    ...extra,
  } as RuntimeContext;
}

/** Runs a scripted model through the real provider and runtime, keeping every request it sent. */
async function runScripted(
  t: TestContext,
  prompt: string,
  rounds: Round[],
  approvals: ApprovalPort,
  extra: Partial<RuntimeContext> = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-early-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests: Request[] = [];
  const events: string[] = [];
  const sent: string[] = [];
  let index = 0;
  const runtime = createAgentRuntime({
    agent: createPiAgent({
      provider: 'openai',
      apiKey: 'fixture-key',
      sessionRoot: join(directory, 'sessions'),
      createSession: async (options) => {
        const result = await createAgentSession(options);
        result.session.agent.streamFunction = (_model, request) => {
          requests.push(JSON.parse(JSON.stringify(request)) as Request);
          const round = rounds[Math.min(index++, rounds.length - 1)]!;
          const stop = round.tools?.length ? 'toolUse' : 'stop';
          const content = round.tools?.length
            ? round.tools.map((tool, position) => ({
                type: 'toolCall' as const,
                id: `call-${index}-${position}`,
                name: tool.name,
                arguments: tool.arguments,
              }))
            : (round.text ?? 'Done.');
          const message = fauxAssistantMessage(content as never, { stopReason: stop });
          const stream = createAssistantMessageEventStream();
          stream.push({ type: 'start', partial: message });
          stream.push({ type: 'done', reason: stop, message });
          return stream;
        };
        return result;
      },
    }),
    computer: fakeComputer(),
    workspace: fakeWorkspace(),
    approvals,
  });
  t.after(() => runtime.dispose());
  const result = await runtime.runTurn({
    ...context(directory, prompt, extra),
    turnId: randomUUID(),
    prompt,
    reply: async (text: string) => {
      sent.push(text);
    },
    emit: async (kind: string) => {
      events.push(kind);
    },
  });
  return { result, requests, events, sent };
}

const send = { name: 'send_message', arguments: { to: 'telegram:owner', text: 'Ready.' } };
const share = { name: 'share_file', arguments: { path: '/fixture/report.txt' } };
const read = { name: 'read_source', arguments: { url: 'https://example.com/a' } };

test('a mutating call first in the step does not run before the question', async (t) => {
  const { port, raised } = store();
  const { requests, sent } = await runScripted(
    t,
    'Check the fixture and tell me.',
    [{ tools: [send, share] }, { text: 'Waiting for the owner.' }],
    port,
    { automatic: true },
  );
  assert.ok(!sent.includes('Ready.'), 'the message was not delivered');
  assert.match(toolText(requests[1]!), /reaches outside the turn|asks the owner/);
  assert.deepEqual(raised, ['send_message to=telegram:owner']);
});

test('a step of two calls is decided before the first one runs', async (t) => {
  const { port, raised } = store();
  const { requests, events } = await runScripted(
    t,
    'Check the fixture and tell me.',
    [{ tools: [read, share] }, { text: 'Waiting for the owner.' }],
    port,
    { automatic: true },
  );
  console.log('EVENTS', JSON.stringify(events));
  console.log('RESULTS', JSON.stringify(toolText(requests[1]!)));
  assert.deepEqual(
    events.filter((kind) => kind === 'tool_start'),
    [],
    'no call in the step started',
  );
  assert.match(toolText(requests[1]!), /asks the owner about "share_file"/);
  assert.deepEqual(raised, ['share_file path=/fixture/report.txt']);
});

test('the same step runs when the owner is in the turn', async (t) => {
  const { port, raised } = store();
  const { events } = await runScripted(
    t,
    'Check the fixture and tell me.',
    [{ tools: [read, share] }, { text: 'Done.' }],
    port,
  );
  assert.ok(
    events.some((kind) => kind === 'tool_start'),
    'the calls ran in a turn the owner is in',
  );
  assert.deepEqual(raised, []);
});

// Every family the autonomy map says must stop for the owner, driven through the provider's own
// loop rather than through options.runTool: a fake agent calling runTool directly proves nothing
// about a mute tool, which the provider never sends that way.
const families: { family: string; tool: string; arguments: Record<string, unknown> }[] = [
  {
    family: 'send to a person',
    tool: 'send_message',
    arguments: { to: 'telegram:owner', text: 'x' },
  },
  {
    family: 'send to a person',
    tool: 'react_to_message',
    arguments: { messageId: '3f1c2a44-0d2e-4b8a-9a11-2f6f7c8d9e01', reaction: 'like' },
  },
  {
    family: 'delete or overwrite owner data',
    tool: 'files',
    arguments: { action: 'list', path: '/a' },
  },
  { family: 'credential or account change', tool: 'manage_apps', arguments: { action: 'list' } },
  {
    family: 'external write a third party sees',
    tool: 'share_file',
    arguments: { path: '/a.txt' },
  },
];

for (const { family, tool, arguments: args } of families)
  test(`an initiative turn stops ${tool} (${family})`, async (t) => {
    const { port, raised } = store();
    const { requests, events } = await runScripted(
      t,
      'Do the fixture thing.',
      [{ tools: [{ name: tool, arguments: args }] }, { text: 'Waiting for the owner.' }],
      port,
      { automatic: true },
    );
    assert.deepEqual(
      events.filter((kind) => kind === 'tool_start'),
      [],
      `${tool} did not run`,
    );
    assert.match(toolText(requests[1]!), new RegExp(tool));
    // The refusal is the gate's, not a schema error: a call the gate stopped says so.
    assert.match(
      toolText(requests[1]!),
      /reaches outside the turn|names no target|never run by an initiative turn|asks the owner/,
    );
    assert.ok(raised.length <= 1, 'at most one card for one call');
  });

/*
 * ask_user is the one call in the "send to a person" family that reaches the owner rather than a
 * third party: it raises the question and pauses, and the answer arrives as a new turn. A turn with
 * nobody in it is exactly where a task needs to ask one, so the gate allows it there - and the
 * guarantee it keeps is that asking costs nothing and carries nothing else: no approval card is
 * raised, and the step ends on the question.
 */
test('an initiative turn may ask its owner with ask_user, and the step stops on the question', async (t) => {
  const { port, raised } = store();
  const { requests, events, sent, result } = await runScripted(
    t,
    'Do the fixture thing.',
    [
      { tools: [{ name: 'ask_user', arguments: { question: 'Which one?' } }] },
      { text: 'Waiting for the owner.' },
    ],
    port,
    { automatic: true },
  );
  const waited = JSON.parse(JSON.stringify(result)) as {
    status?: string;
    waitingFor?: string;
    message?: string;
    toolsRan?: number;
  };
  assert.ok(events.includes('tool_start'), 'ask_user ran');
  assert.equal(waited.status, 'waiting_user');
  assert.equal(waited.waitingFor, 'question');
  assert.equal(waited.message, 'Which one?');
  assert.equal(waited.toolsRan, 1, 'the step ran nothing else');
  assert.equal(requests.length, 1, 'the turn paused instead of calling the model again');
  assert.deepEqual(raised, [], 'asking the owner raised no approval card');
  assert.deepEqual(sent, [], 'the question is the turn, not a message beside it');
});

// The families behind a deferred tool cannot even be loaded in a turn with nobody in it: the
// search that would load them is itself the owner's.
test('an initiative turn cannot load a deferred tool to reach pay, sign_in or delegate_land', async (t) => {
  const { port } = store();
  const { requests, events } = await runScripted(
    t,
    'Do the fixture thing.',
    [{ tools: [{ name: 'mute_tool_search', arguments: { query: 'pay' } }] }, { text: 'Waiting.' }],
    port,
    { automatic: true },
  );
  assert.deepEqual(
    events.filter((kind) => kind === 'tool_start'),
    [],
    'the search did not run',
  );
  assert.match(toolText(requests[1]!), /mute_tool_search/);
});

/*
 * A card the gate raises is a wait, not a finish. The call is refused and the card is stored, so the
 * turn has to say it is waiting for the owner: a turn that ends 'succeeded' with a card outstanding
 * leaves the person holding an approval that nothing is waiting for, and the record calls it done.
 */
test('a card raised for a step leaves the turn waiting on the owner', async (t) => {
  const { port, raised } = store();
  const { result } = await runScripted(
    t,
    'Check the fixture and tell me.',
    [{ tools: [send] }, { text: 'Waiting for the owner.' }],
    port,
    { automatic: true },
  );
  assert.deepEqual(raised, ['send_message to=telegram:owner']);
  assert.equal(
    result.status,
    'waiting_user',
    'the turn reported a finished run while a card was waiting for the owner',
  );
  assert.equal(result.waitingFor, 'approval');
});
