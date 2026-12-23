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
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

// The weld between deferral and approval.
// A deferred tool stays hidden until the tool search loads it, so the load is the one moment where
// A fast path could appear. What comes back from the search must still be the tool that stops for
// The owner. The payment tool is the sharpest case: asking the owner is the whole of what it does.

type Round = {
  tool?: { name: string; arguments: Record<string, unknown> };
  text?: string;
};

type Request = { messages: { role: string; content?: { type: string; text?: string }[] }[] };

const toolText = (request: Request) =>
  request.messages
    .filter((message) => message.role === 'toolResult')
    .flatMap((message) => (message.content ?? []).filter((part) => part.type === 'text'))
    .map((part) => part.text ?? '')
    .join('\n');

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
  extra: Partial<RuntimeContext> = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-deferred-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests: Request[] = [];
  const events: string[] = [];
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
          const stop = round.tool ? 'toolUse' : 'stop';
          const content = round.tool
            ? [
                {
                  type: 'toolCall' as const,
                  id: `call-${index}`,
                  name: round.tool.name,
                  arguments: round.tool.arguments,
                },
              ]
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
  });
  t.after(() => runtime.dispose());
  const result = await runtime.runTurn({
    ...context(directory, prompt, extra),
    turnId: randomUUID(),
    prompt,
    emit: async (kind: string) => {
      events.push(kind);
    },
  });
  return { result, requests, events };
}

const payment = {
  amount: '42.00',
  currency: 'USD',
  submitSelector: '#submit',
  fields: { number: '#card-number', securityCode: '#cvc', expiry: '#expiry' },
};

const paymentUrl = '/payments/123e4567-e89b-12d3-a456-426614174000';

const requestPayment =
  (
    asked: unknown[],
    url: string | null = paymentUrl,
    question = 'Approve the payment?',
    action = 'Submit the checkout',
  ) =>
  async (request: unknown) => {
    asked.push(request);
    return { url: url ?? undefined, question, action };
  };

const loading = [
  { tool: { name: 'mute_tool_search', arguments: { query: 'pay' } } },
  { tool: { name: 'pay', arguments: payment } },
  { text: 'Waiting for the owner.' },
];

const stopped = (result: { status: string }) =>
  result as unknown as { status: string; message?: string };

test('a deferred tool cannot run until the search loads it', async (t) => {
  const asked: unknown[] = [];
  const { requests, result } = await runScripted(
    t,
    'Buy the one item in the cart.',
    [{ tool: { name: 'pay', arguments: payment } }, { text: 'I could not do it.' }],
    { requestPayment: requestPayment(asked) },
  );

  // Called before any load, the tool is not there: the payment never reached the owner.
  assert.equal(requests.length, 2, 'the model is asked again after the call that could not run');
  assert.match(toolText(requests[1]!), /Tool pay not found/);
  assert.equal(asked.length, 0, 'nothing was prepared for approval');
  assert.equal(result.status, 'succeeded');
});

test('a deferred payment tool still stops for the owner after the search loads it', async (t) => {
  const asked: unknown[] = [];
  const { requests, events, result } = await runScripted(
    t,
    'Buy the one item in the cart.',
    loading,
    { requestPayment: requestPayment(asked) },
  );

  // The search is what puts the tool in front of the model, and the load is what it names.
  assert.match(toolText(requests[1]!), /Loaded 1 tool[\s\S]*- pay:/);

  // Loading it changed what the model may call, never what the owner must approve.
  // The call prepared the payment and stopped, with the owner's answer still outstanding.
  assert.deepEqual(asked, [payment], 'the payment was prepared once, with the visible total');
  assert.equal(
    result.status,
    'waiting_credentials',
    'the turn waits for the owner instead of submitting',
  );
  assert.match(stopped(result).message ?? '', /Approve the payment\?/, 'the owner is asked');
  assert.match(
    stopped(result).message ?? '',
    /\/payments\/[a-f0-9-]{36}/,
    'the question carries the private approval link, not a card form',
  );
  assert.ok(
    events.includes('agent_waiting'),
    'the turn ends waiting for the owner instead of finishing',
  );
});

test('a payment stops for the owner before its approval link is judged', async (t) => {
  for (const item of [
    {
      url: 'https://pay.example/approve',
      question: undefined,
      action: undefined,
      reported: 'is malformed',
    },
    { url: null, question: undefined, action: undefined, reported: 'is missing' },
    { url: paymentUrl, question: '', action: undefined, reported: undefined },
    { url: paymentUrl, question: undefined, action: '', reported: 'cannot be shown' },
  ] as const) {
    const asked: unknown[] = [];
    const { result } = await runScripted(t, 'Buy the one item in the cart.', loading, {
      requestPayment: requestPayment(asked, item.url, item.question, item.action),
    });
    const label = `${item.url}/${item.question === '' ? 'no question' : 'question'}/${item.action === '' ? 'no action' : 'action'}`;
    const waiting = stopped(result);

    // The stop is on the payment intent, so nothing about the link can be what skips it.
    assert.equal(asked.length, 1, `${label}: the payment was prepared`);
    assert.equal(waiting.status, 'waiting_credentials', `${label}: the owner is asked first`);
    if (item.reported) {
      assert.match(
        waiting.message ?? '',
        new RegExp(`Approve the payment\\?[\\s\\S]*approval link ${item.reported}`),
        `${label}: the question comes first and the problem is reported after it`,
      );
      assert.doesNotMatch(waiting.message ?? '', /\/payments\//, `${label}: no unusable link`);
    } else {
      // A question Mute cannot render still stops, and the usable link is still shown.
      assert.match(
        waiting.message ?? '',
        /A payment is waiting for your approval\.[\s\S]*\/payments\/[a-f0-9-]{36}/,
        `${label}: the stop survives an empty question`,
      );
    }
  }
});
