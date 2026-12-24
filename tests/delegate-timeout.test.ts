import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAgentSession } from '@earendil-works/pi-coding-agent';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Workspace, WorkspaceExecOptions } from '../src/ports/computer.ts';
import { createPiAgent } from '../src/providers/pi/index.ts';
import { createAgentRuntime } from '../src/runtime/index.ts';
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

/*
 * A subagent that runs out of time is one unfinished part, not a failed job: the parent goes on and
 * reports the other parts. What it must not do is hand the owner the subagent's draft as if it were
 * a conclusion, which is what a partial answer looks like once the parent quotes it. The deadline is
 * injected so the test does not wait the real 45 seconds.
 */
test('a subagent stopped at its deadline says so, and its draft is labelled', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-delegate-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests: string[] = [];
  let sessions = 0;
  const runtime = createAgentRuntime({
    childTimeoutMs: 50,
    agent: createPiAgent({
      provider: 'openai',
      apiKey: 'fixture-key',
      sessionRoot: join(directory, 'sessions'),
      createSession: async (options) => {
        const result = await createAgentSession(options);
        const which = sessions++;
        result.session.agent.streamFunction = (_model, request) => {
          requests.push(JSON.stringify(request.messages));
          const stream = createAssistantMessageEventStream();
          if (which === 0) {
            /* The parent asks for one part, then finishes on its own. */
            const asking = requests.length === 1;
            const message = asking
              ? fauxAssistantMessage(
                  [
                    {
                      type: 'toolCall' as const,
                      id: 'call-1',
                      name: 'delegate',
                      arguments: {
                        title: 'Read the second record',
                        instruction: 'Read record two and report what it says.',
                      },
                    },
                  ] as never,
                  { stopReason: 'toolUse' },
                )
              : fauxAssistantMessage('The first record is read.' as never, { stopReason: 'stop' });
            stream.push({ type: 'start', partial: message });
            stream.push({
              type: 'done',
              reason: asking ? 'toolUse' : 'stop',
              message,
            } as never);
            return stream;
          }
          /*
           * The subagent writes half an answer and then keeps working past its deadline: the
           * stream ends only after the injected deadline has passed, which is what the real
           * provider looks like when a slow model is still going.
           */
          const message = fauxAssistantMessage('Half of the second record.' as never, {
            stopReason: 'stop',
          });
          stream.push({ type: 'start', partial: message });
          stream.push({ type: 'text_delta', delta: 'Half of the second record.' } as never);
          setTimeout(() => {
            stream.push({ type: 'done', reason: 'stop', message } as never);
          }, 400);
          return stream;
        };
        return result;
      },
    }),
    computer: fakeComputer({
      act: async () => ({ text: 'Fixture page', url: 'https://example.com/' }),
    }),
    workspace: realWorkspace(directory),
  });
  t.after(() => runtime.dispose());
  const result = await runtime.runTurn({
    ...context(directory, 'Read both records.'),
    turnId: randomUUID(),
  });
  assert.equal(result.status, 'succeeded', 'the parent finishes with the part it has');
  const handedBack = requests.at(-1) ?? '';
  assert.match(
    handedBack,
    /Stopped after \d+s with this part unfinished/,
    'the parent must be told the part stopped, not handed a finished-looking answer',
  );
  assert.match(
    handedBack,
    /What it had so far, not a conclusion/,
    'the draft must be labelled where it appears, so quoting it does not read as a conclusion',
  );
  assert.match(handedBack, /Half of the second record/, 'and the draft itself must still arrive');
});
