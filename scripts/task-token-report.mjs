#!/usr/bin/env node
// Task token report: what one task turn's requests are made of, on the real runtime and the real
// tool declarations. Measurement only; changes no behaviour.
//
// Ruler: chars/4, the same estimate scripts/token-baseline.mjs uses, so a before-and-after on the
// same machine is honest. Absolute values stay estimates; against a live model use the provider's
// usage field and label it measured.
//
// The run uses a scripted model, so it needs no key and no network. Every step is one edit call on
// a file in a temporary workspace: the history growth here is a fixture's, not a real task's, and
// the report says so.
//
// Usage: npx tsx scripts/task-token-report.mjs [--steps 8] [--json out.json]

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createAgentSession } from '@earendil-works/pi-coding-agent';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import { createPiAgent } from '../src/providers/pi/index.ts';
import { createAgentRuntime } from '../src/runtime/index.ts';

const CHARS_PER_TOKEN = 4;
const tokens = (characters) => Math.ceil(characters / CHARS_PER_TOKEN);

const flag = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};

const steps = Number(flag('steps', 8));

/** A browser that never opens: this run only needs a runtime, not a page. */
const computer = {
  act: async () => ({ text: 'Fixture page', url: 'https://example.com' }),
  download: async () => ({
    bytes: Buffer.from('fixture'),
    name: 'fixture.txt',
    mimeType: 'text/plain',
  }),
  upload: async () => ({ text: 'Fixture page', url: 'https://example.com' }),
  control: async () => {},
  view: async function* () {},
  screenStatus: () => ({ state: 'unavailable' }),
  clear: async () => {},
  discard: async () => {},
  screenshot: async () => null,
  injectCredentials: async () => {},
  currentPage: async () => ({ origin: 'https://example.com', url: 'https://example.com' }),
  hold: async () => {},
  close: async () => {},
  fillCard: async () => {},
  cardDestinations: async () => ({ document: 'fixture', destinations: {} }),
  checkoutImage: async () => new Uint8Array(),
  dispose: async () => {},
};

function workspaceAt(directory) {
  return {
    open: () => ({
      path: directory,
      instructions: 'Fixture workspace.',
      exec: (command, options = {}) =>
        new Promise((resolve) => {
          const child = spawn('bash', ['-c', command], { cwd: directory });
          child.stdout.on('data', (chunk) => options.onData?.(chunk));
          child.stderr.on('data', (chunk) => options.onData?.(chunk));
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

const directory = await mkdtemp(join(tmpdir(), 'mute-task-tokens-'));
const note = join(directory, 'notes.txt');
await writeFile(note, 'hello world\n', 'utf8');

const requests = [];
let round = 0;
const runtime = createAgentRuntime({
  agent: createPiAgent({
    provider: 'openai',
    apiKey: 'fixture-key',
    sessionRoot: join(directory, 'sessions'),
    createSession: async (options) => {
      const result = await createAgentSession(options);
      result.session.agent.streamFunction = (_model, request) => {
        requests.push(JSON.parse(JSON.stringify(request.messages ?? [])));
        round += 1;
        const done = round >= steps;
        const message = fauxAssistantMessage(
          done
            ? 'Done.'
            : [
                {
                  type: 'toolCall',
                  id: `call-${round}`,
                  name: 'edit',
                  arguments: {
                    path: note,
                    edits: [{ oldText: 'hello', newText: `hello${round}` }],
                  },
                },
              ],
          { stopReason: done ? 'stop' : 'toolUse' },
        );
        const stream = createAssistantMessageEventStream();
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: done ? 'stop' : 'toolUse', message });
        return stream;
      };
      return result;
    },
  }),
  computer,
  workspace: workspaceAt(directory),
});

const context = {
  threadId: 'fixture',
  sessionId: 'fixture',
  turnId: 'fixture',
  workspacePath: directory,
  prompt: 'Read the notes file and fix the greeting.',
  history: [],
  attachments: [],
  signal: new AbortController().signal,
  emit: async () => {},
  delta: () => {},
  reply: async () => {},
  publish: async () => ({
    id: 'fixture',
    name: 'fixture',
    mimeType: 'text/plain',
    size: 1,
    url: '/f',
  }),
  requestCredential: async () => ({ filled: true }),
  integration: async () => ({}),
  manage: async () => ({}),
  taskContext: {
    id: 'task-fixture',
    title: 'Read the notes',
    brief: 'Read notes.txt and fix the greeting.',
    doneWhen: 'The greeting is fixed.',
    revision: 1,
  },
};

await runtime.runTurn({ ...context, turnId: 'fixture-turn', prompt: context.prompt });
runtime.dispose();
await rm(directory, { recursive: true, force: true });

const system = requests[0]?.[0] ?? { sections: {}, toolsAdded: [] };
const preambleCharacters = Object.values(system.sections ?? {}).reduce(
  (sum, section) =>
    sum + (typeof section === 'string' ? section.length : JSON.stringify(section).length),
  0,
);
const declarations = system.toolsAdded ?? [];
const declarationCharacters = JSON.stringify(declarations).length;

const rows = requests.map((messages, index) => {
  const historyCharacters = JSON.stringify(messages.slice(1)).length;
  return {
    request: index + 1,
    preamble: tokens(preambleCharacters),
    declarations: tokens(declarationCharacters),
    history: tokens(historyCharacters),
    total: tokens(preambleCharacters + declarationCharacters + historyCharacters),
  };
});

const fixed = tokens(preambleCharacters + declarationCharacters);
const total = rows.reduce((sum, row) => sum + row.total, 0);
const byTool = declarations
  .map((tool) => ({ tool: tool.name, tokens: tokens(JSON.stringify(tool).length) }))
  .toSorted((a, b) => b.tokens - a.tokens);

const report = {
  ruler: `chars/${CHARS_PER_TOKEN} (estimate; use provider usage fields for measured runs)`,
  steps,
  declarations: { count: declarations.length, tokens: tokens(declarationCharacters), byTool },
  preamble: tokens(preambleCharacters),
  fixedPerRequest: fixed,
  perRequest: rows,
  totalTokens: total,
  fixedShareOfTotal: total === 0 ? null : +((fixed * steps) / total).toFixed(3),
  omissions: [
    'memory, skills and connected apps are empty in this fixture, so the preamble is a floor',
    'tool results are one short edit confirmation each, so the fixed share is a best case',
  ],
};

const jsonFlag = process.argv.indexOf('--json');
if (jsonFlag >= 0) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(process.argv[jsonFlag + 1], JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
