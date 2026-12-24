import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createAgentSession } from '@earendil-works/pi-coding-agent';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { ExecutionEvent } from '../src/shared/execution.ts';
import { createPiAgent } from '../src/providers/pi/index.ts';
import { createAgentRuntime } from '../src/runtime/index.ts';
import { spawn } from 'node:child_process';
import type { Workspace, WorkspaceExecOptions } from '../src/ports/computer.ts';
import { fakeComputer } from './runtime-fixtures.ts';

function realWorkspace(root: string): Workspace {
  return {
    open: () => ({
      path: root,
      instructions: 'Fixture workspace.',
      exec: (command: string, options: WorkspaceExecOptions = {}) =>
        new Promise((resolve) => {
          const child = spawn('bash', ['-c', command], { cwd: root });
          child.stdout.on('data', (chunk: Buffer) => options.onData?.(chunk));
          child.stderr.on('data', (chunk: Buffer) => options.onData?.(chunk));
          child.stdin.on('error', () => {});
          child.stdin.end(options.input ?? '');
          child.on('error', () => resolve({ exitCode: 127 }));
          child.on('close', (code) => resolve({ exitCode: code ?? 1 }));
        }),
    }),
    writeArtifact: async () => {},
    readArtifact: async () => new Uint8Array(),
    dispose: () => {},
  };
}

type Round = {
  tool?: { name: string; arguments: Record<string, unknown> };
  text?: string;
  /** Make the provider refuse the request with this sentence instead of answering. */
  reject?: string;
  /** What the provider says this answer cost, so a task budget can be driven without a real bill. */
  usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
};

function context(directory: string, prompt: string): RuntimeContext {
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
    publish: async (path) => ({
      id: 'fixture',
      name: path,
      mimeType: 'text/plain',
      size: 1,
      url: '/api/artifacts/fixture',
    }),
    requestCredential: async () => ({ filled: true }),
    integration: async () => ({}),
    manage: async () => ({}),
  };
}

async function runScripted(
  t: TestContext,
  prompt: string,
  rounds: Round[],
  extra: Partial<RuntimeContext> = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'nod-loop-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests: string[] = [];
  let index = 0;
  const runtime = createAgentRuntime({
    agent: createPiAgent({
      provider: 'openai',
      apiKey: 'fixture-key',
      sessionRoot: join(directory, 'sessions'),
      createSession: async (options) => {
        const result = await createAgentSession(options);
        result.session.agent.streamFunction = (_model, request) => {
          requests.push(JSON.stringify(request.messages));
          const round = rounds[Math.min(index++, rounds.length - 1)]!;
          if (round.reject) throw new Error(round.reject);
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
          if (round.usage) {
            const input = round.usage.input ?? 0;
            const output = round.usage.output ?? 0;
            const cacheRead = round.usage.cacheRead ?? 0;
            const cacheWrite = round.usage.cacheWrite ?? 0;
            (message as { usage?: unknown }).usage = {
              input,
              output,
              cacheRead,
              cacheWrite,
              totalTokens: input + output + cacheRead + cacheWrite,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            };
          }
          const stream = createAssistantMessageEventStream();
          stream.push({ type: 'start', partial: message });
          stream.push({ type: 'done', reason: stop, message });
          return stream;
        };
        return result;
      },
    }),
    computer: fakeComputer(),
    workspace: realWorkspace(directory),
  });
  t.after(() => runtime.dispose());
  let result: Awaited<ReturnType<typeof runtime.runTurn>> | undefined;
  let thrown: unknown;
  try {
    result = await runtime.runTurn({
      ...context(directory, prompt),
      ...extra,
      turnId: randomUUID(),
      prompt,
    });
  } catch (error) {
    thrown = error;
  }
  const toolResults = () =>
    requests.map((raw) =>
      (JSON.parse(raw) as { role: string; content?: { type: string; text?: string }[] }[])
        .filter((message) => message.role === 'toolResult')
        .flatMap((message) =>
          (message.content ?? [])
            .filter((part) => part.type === 'text')
            .map((part) => part.text ?? ''),
        )
        .join('\n'),
    );
  // A test that expects a refused turn reads `thrown`; every other test reads `result`.
  return { result: result!, thrown, requests, toolResults, directory };
}

test('a scripted model calls one tool, reads its result, and replies', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-loop-file-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const note = join(directory, 'notes.txt');
  await writeFile(note, 'hello world\n', 'utf8');
  const { result, requests, toolResults } = await runScripted(t, 'Read the notes file.', [
    {
      tool: {
        name: 'edit',
        arguments: { path: note, edits: [{ oldText: 'hello', newText: 'goodbye' }] },
      },
    },
    { text: 'The notes file says hello world.' },
  ]);
  assert.equal(result.status, 'succeeded');
  assert.equal(requests.length, 2, 'the loop must run exactly one tool round then reply');
  assert.match(toolResults()[1]!, /Successfully replaced 1 block/);
  assert.equal(await readFile(note, 'utf8'), 'goodbye world\n');
});

test('a tool error reaches the model, which corrects and tries again', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-loop-retry-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const note = join(directory, 'notes.txt');
  await writeFile(note, 'hello world\n', 'utf8');
  const { result, requests, toolResults } = await runScripted(t, 'Read the notes file.', [
    {
      tool: {
        name: 'edit',
        arguments: { path: note, edits: [{ oldText: 'absent text', newText: 'x' }] },
      },
    },
    {
      tool: {
        name: 'edit',
        arguments: { path: note, edits: [{ oldText: 'hello', newText: 'goodbye' }] },
      },
    },
    { text: 'The notes file says hello world.' },
  ]);
  assert.equal(result.status, 'succeeded');
  assert.equal(requests.length, 3, 'the loop must run a failed round, a retry, then the reply');
  const afterFailure = toolResults()[1]!;
  assert.match(afterFailure, /Could not find the exact text/);
  assert.equal(
    await readFile(note, 'utf8'),
    'goodbye world\n',
    'the corrected retry must change the file',
  );
});

test('a file call without the desktop app answers instead of vanishing', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-loop-files-off-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { result, requests, toolResults } = await runScripted(t, 'List my notes.', [
    { tool: { name: 'files', arguments: { action: 'list', path: directory } } },
    { text: 'I cannot reach your files right now.' },
  ]);
  assert.equal(result.status, 'succeeded');
  assert.equal(requests.length, 2);
  const answered = toolResults()[1]!;
  assert.doesNotMatch(answered, /not found/i);
  assert.match(answered, /desktop app/);
});

test('the real file tool replaces the answer when local files are available', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-loop-files-on-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { result, toolResults } = await runScripted(
    t,
    'List my notes.',
    [
      { tool: { name: 'mute_tool_search', arguments: { query: 'files' } } },
      { tool: { name: 'files', arguments: { action: 'list', path: directory } } },
      { text: 'Done.' },
    ],
    { localFiles: true },
  );
  assert.equal(result.status, 'succeeded');
  assert.doesNotMatch(toolResults()[2]!, /desktop app|not found/i);
});

test('a refusal over a tool the request did not offer gets one more ask', async (t) => {
  const { result, requests } = await runScripted(t, 'Read the notes file.', [
    {
      reject:
        "Tool call validation failed: attempted to call tool 'read' which was not in request.tools (HTTP 400)",
    },
    { text: 'Answered on the second ask.' },
  ]);
  assert.equal(result.status, 'succeeded');
  assert.equal(requests.length, 2, 'the refused turn must be asked exactly once more');
});

test('a refusal that names a tool the loadout does not have is not retried', async (t) => {
  const { thrown, requests } = await runScripted(t, 'Read the notes file.', [
    {
      reject:
        "Tool call validation failed: attempted to call tool 'not_a_tool' which was not in request.tools (HTTP 400)",
    },
  ]);
  assert.match(String((thrown as Error).message), /not in request\.tools/);
  assert.equal(requests.length, 1, 'an unknown tool must not buy a second request');
});

test('a task is charged for the cache reads its calls report', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-loop-cache-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const note = join(directory, 'notes.txt');
  await writeFile(note, 'hello world\n', 'utf8');
  const { toolResults } = await runScripted(
    t,
    'Read the notes file.',
    [
      {
        tool: {
          name: 'edit',
          arguments: { path: note, edits: [{ oldText: 'hello', newText: 'goodbye' }] },
        },
        usage: { input: 10, output: 5, cacheRead: 130_000 },
      },
      { text: 'The notes file says hello world.' },
    ],
    {
      taskContext: {
        id: 'task-fixture',
        title: 'Read the notes',
        brief: 'Read notes.txt and fix the greeting.',
        doneWhen: 'The greeting is fixed.',
        revision: 1,
      },
    },
  );
  assert.match(
    toolResults()[1]!,
    /This task has used 130,015 of its 250,000 tokens/,
    'the ceiling must count the cache reads the call reported, not only input and output',
  );
});

test('a browser visit is never published as the app a call ran in', async (t) => {
  /*
   * The browser is exposed to the model as `nod_browser`, so a call to `browser` would be refused
   * as unknown and this test would pass while running nothing. The two opens below are asserted to
   * have reached the browser for that reason.
   *
   * A visit is where the browser last was, not where the call happened, so it must not reach the
   * app field: the field names an app the call ran in, and a reader who finds a host there is being
   * told the page. Two calls, because the second one's event is where a visit recorded by the first
   * would surface.
   */
  const directory = await mkdtemp(join(tmpdir(), 'nod-visit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const acted: string[] = [];
  const carried: ExecutionEvent[] = [];
  const pages: string[] = [];
  const rounds: Round[] = [
    // The browser is a heavy tool, so the model loads it first: without this round the calls
    // Below are refused as unknown and the test passes without running anything.
    { tool: { name: 'mute_tool_search', arguments: { query: 'browser' } } },
    {
      tool: {
        name: 'nod_browser',
        arguments: { action: 'open', url: 'https://www.example.com/first' },
      },
    },
    {
      tool: {
        name: 'nod_browser',
        arguments: { action: 'open', url: 'https://www.example.com/second' },
      },
    },
    { text: 'Both pages are open.' },
  ];
  let index = 0;
  const runtime = createAgentRuntime({
    agent: createPiAgent({
      provider: 'openai',
      apiKey: 'fixture-key',
      sessionRoot: join(directory, 'sessions'),
      createSession: async (options) => {
        const result = await createAgentSession(options);
        result.session.agent.streamFunction = () => {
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
            : [];
          const message = fauxAssistantMessage(content as never, { stopReason: stop });
          const stream = createAssistantMessageEventStream();
          stream.push({ type: 'start', partial: message });
          stream.push({ type: 'done', reason: stop, message });
          return stream;
        };
        return result;
      },
    }),
    computer: fakeComputer({
      act: async (_id, action) => {
        acted.push(String((action as { url?: unknown }).url ?? ''));
        return { text: 'Fixture page', url: String((action as { url?: unknown }).url ?? '') };
      },
    }),
    workspace: realWorkspace(directory),
  });
  t.after(() => runtime.dispose());
  const result = await runtime.runTurn({
    ...context(directory, 'Open the first page, then the second.'),
    turnId: randomUUID(),
    emit: async (_type, _summary, event) => {
      if (event && ('site' in event || 'app' in event)) carried.push(event);
      const detail = event && 'detail' in event && 'callId' in event ? event.detail : undefined;
      if (typeof detail === 'string') pages.push(detail);
    },
  });
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(acted, ['https://www.example.com/first', 'https://www.example.com/second']);
  assert.deepEqual(
    carried,
    [],
    'a browser call names no app, so no emitted event may carry one or a site',
  );
  assert.ok(
    pages.length > 0,
    'the page the browser was on must still reach the event, as a detail',
  );
  assert.deepEqual(
    [...new Set(pages)],
    ['www.example.com'],
    'the page belongs in the detail, which is where a reader looks for where the call went',
  );
});
