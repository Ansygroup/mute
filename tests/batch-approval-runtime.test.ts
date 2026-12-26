import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type {
  Agent,
  AgentEvent,
  AgentSessionOptions,
  AgentTool,
  RuntimeContext,
} from '../src/ports/agent.ts';
import { createAgentRuntime } from '../src/runtime/index.ts';
import type { ApprovalPort } from '../src/shared/autonomy.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

// The call site, not only the rule: the runtime decides a whole step before its first call runs.
// The provider hands the assistant message's calls in as `step`; here the fake agent does the same,
// so removing the call in src/runtime/index.ts makes these fail.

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

async function fixture(
  run: (options: AgentSessionOptions, tools: Map<string, AgentTool>) => Promise<void>,
  context: Partial<RuntimeContext>,
  approvals: ApprovalPort,
) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-batch-'));
  const agent: Agent = {
    open: async (options) => ({
      resumed: false,
      prompt: async () => {
        await run(options, new Map(options.tools.map((tool) => [tool.name, tool])));
      },
      abort: () => {},
      dispose: () => {},
    }),
    dispose: () => {},
  };
  const runtime = createAgentRuntime({
    agent,
    computer: fakeComputer(),
    workspace: fakeWorkspace(),
    approvals,
  });
  try {
    return await runtime.runTurn({
      threadId: 'batch-' + randomUUID(),
      sessionId: 'batch-' + randomUUID(),
      turnId: randomUUID(),
      prompt: 'Check the fixture and send the summary',
      history: [],
      workspacePath: directory,
      signal: new AbortController().signal,
      attachments: [],
      emit: async (_event: AgentEvent) => {},
      reply: async () => {},
      delta: () => {},
      publish: async () => {
        throw new Error('Not used');
      },
      requestCredential: async () => ({ handoff: true }),
      integration: async () => ({}),
      manage: async () => ({}),
      ...context,
    } as RuntimeContext);
  } finally {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

const read = { action: 'read_source', args: { url: 'https://example.com/a' } };
const send = {
  action: 'send_message',
  args: { to: 'telegram:owner', text: 'the report is ready' },
};

test('a step with one mutating call runs nothing and asks once', async () => {
  const { port, raised } = store();
  const ran: string[] = [];
  const refused: string[] = [];
  await fixture(
    async (options) => {
      const step = [read, send];
      for (const call of step)
        try {
          await options.runTool(
            call.action,
            call.args,
            async () => {
              ran.push(call.action);
              return { content: [] };
            },
            { step },
          );
        } catch (error) {
          refused.push((error as Error).message);
        }
    },
    { automatic: true },
    port,
  );
  assert.deepEqual(ran, [], 'the read before the question did not run');
  assert.equal(refused.length, 2, 'every call in the step carries the refusal');
  for (const message of refused) assert.match(message, /send_message/);
  assert.deepEqual(raised, ['send_message to=telegram:owner']);
});

test('a step of reads runs without asking', async () => {
  const { port, raised } = store();
  const ran: string[] = [];
  await fixture(
    async (options) => {
      const step = [read, { action: 'site_read', args: { url: 'https://example.com/b' } }];
      for (const call of step)
        await options.runTool(
          call.action,
          call.args,
          async () => {
            ran.push(call.action);
            return { content: [] };
          },
          { step },
        );
    },
    { automatic: true },
    port,
  );
  assert.deepEqual(ran, ['read_source', 'site_read']);
  assert.deepEqual(raised, []);
});

test('a mutating call last in the step is found before the first one runs', async () => {
  const { port, raised } = store();
  const ran: string[] = [];
  const refused: string[] = [];
  await fixture(
    async (options) => {
      const step = [read, { action: 'site_read', args: { url: 'https://example.com/b' } }, send];
      for (const call of step)
        try {
          await options.runTool(
            call.action,
            call.args,
            async () => {
              ran.push(call.action);
              return { content: [] };
            },
            { step },
          );
        } catch (error) {
          refused.push((error as Error).message);
        }
    },
    { automatic: true },
    port,
  );
  assert.deepEqual(ran, []);
  assert.equal(refused.length, 3);
  assert.deepEqual(raised, ['send_message to=telegram:owner']);
});

test('a tool nobody classified asks before the step starts', async () => {
  const { port, raised } = store();
  const ran: string[] = [];
  const refused: string[] = [];
  await fixture(
    async (options) => {
      const step = [read, { action: 'a_tool_added_tomorrow', args: { path: '/a' } }];
      for (const call of step)
        try {
          await options.runTool(
            call.action,
            call.args,
            async () => {
              ran.push(call.action);
              return { content: [] };
            },
            { step },
          );
        } catch (error) {
          refused.push((error as Error).message);
        }
    },
    { automatic: true },
    port,
  );
  assert.deepEqual(ran, []);
  assert.equal(refused.length, 2);
  assert.deepEqual(raised, ['a_tool_added_tomorrow path=/a']);
});

test('a step in the owner’s own turn runs whole without asking', async () => {
  const { port, raised } = store();
  const ran: string[] = [];
  await fixture(
    async (options) => {
      const step = [read, send];
      for (const call of step)
        await options.runTool(
          call.action,
          call.args,
          async () => {
            ran.push(call.action);
            return { content: [] };
          },
          { step },
        );
    },
    {},
    port,
  );
  assert.deepEqual(ran, ['read_source', 'send_message']);
  assert.deepEqual(raised, []);
});
