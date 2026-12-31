import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateContext } from '../src/shared/context-budget.ts';
import {
  eagerCharacters,
  schemaCharacters,
  selectToolSchemas,
  toolIndex,
  type ToolSchemaEntry,
} from '../src/shared/lazy-tool-schemas.ts';
import { CostGate, evidenceGate } from '../src/server/orchestrator/cost-gate.ts';
import { parallelWorkers } from '../src/server/orchestrator/limits.ts';

// The measured turn that motivated this: tools 9,948 + system 6,114 over a 16,000 ceiling.
test('allocation refuses instead of trimming safety constraints', () => {
  const refused = allocateContext({
    ceiling: 16_000,
    safety: 15_000,
    system: 0,
    tools: 0,
    message: 500,
  });
  assert.equal(refused.ok, false);
  assert.match(refused.reason ?? '', /refusing rather than trimming a constraint/);
});

test('allocation gives history a real budget once tools ship as an index', () => {
  const allocation = allocateContext({
    ceiling: 16_000,
    safety: 1_200,
    system: 4_900,
    tools: 1_400,
    memory: 1_500,
    message: 300,
    workerSlice: 1_000,
    minHistory: 2_000,
  });
  assert.equal(allocation.ok, true);
  assert.ok(allocation.history >= 2_000, `history ${allocation.history}`);
  assert.equal(allocation.safety, 1_200);
});

test('allocation shrinks memory, then tools, then system, never safety or message', () => {
  const allocation = allocateContext({
    ceiling: 16_000,
    safety: 1_200,
    system: 6_114,
    tools: 9_948,
    memory: 1_500,
    message: 300,
    minHistory: 2_000,
  });
  assert.equal(allocation.ok, true);
  assert.deepEqual(
    allocation.trimmed.map((entry) => entry.part),
    ['memory', 'tools'],
  );
  assert.equal(allocation.safety, 1_200);
  assert.equal(allocation.message, 300);
  assert.ok(allocation.history >= 2_000);
});

const entries: ToolSchemaEntry[] = [
  {
    name: 'mute_tool_search',
    summary: 'load a tool schema',
    schema: { name: 'mute_tool_search' },
    protected: true,
  },
  ...Array.from({ length: 22 }, (_, index) => ({
    name: `tool_${index}`,
    summary: `does thing ${index}`,
    schema: {
      name: `tool_${index}`,
      parameters: {
        type: 'object',
        properties: { q: { type: 'string', description: 'x'.repeat(380) } },
      },
    },
  })),
];

test('lazy schemas ship an index plus only the loaded tools', () => {
  const selection = selectToolSchemas(entries, ['tool_1', 'tool_2'], 2_300);
  assert.ok(selection.totalCharacters <= 2_300, `${selection.totalCharacters}`);
  assert.deepEqual(
    selection.loaded.map((entry) => entry.name),
    ['mute_tool_search', 'tool_1', 'tool_2'],
  );
  assert.ok(selection.totalCharacters < eagerCharacters(entries) / 4);
});

test('a selected tool that does not fit is deferred, protected tools still load', () => {
  // The budget holds the index and the one protected schema and nothing more. This used to be
  // 10 characters, a budget below the index itself, which the protected ceiling now refuses
  // rather than overrunning.
  const budget = toolIndex(entries).length + schemaCharacters(entries[0]);
  const selection = selectToolSchemas(entries, ['tool_1'], budget);
  assert.deepEqual(
    selection.loaded.map((entry) => entry.name),
    ['mute_tool_search'],
  );
  assert.deepEqual(selection.deferred, ['tool_1']);
  assert.ok(selection.totalCharacters <= budget, `${selection.totalCharacters}`);
});

test('the protected ceiling holds when every entry is marked protected', () => {
  /*
   * The hole: a protected entry loaded even when it did not fit, and nothing capped how many
   * entries could carry the flag, so the first caller to set it overran the character budget in
   * silence - the failure this module exists to prevent. Every entry protected is the limit
   * case, and it is refused by name rather than loaded past the budget.
   */
  const allProtected = entries.map((entry) => ({ ...entry, protected: true }));
  const need = allProtected.reduce((sum, entry) => sum + schemaCharacters(entry), 0);
  const refusal =
    `The ${allProtected.length} protected tool schemas need ${need} characters, ` +
    'over the protected ceiling of 766 of the 2300-character budget, ' +
    'so the selection was not built.';
  assert.throws(
    () => selectToolSchemas(allProtected, ['tool_1'], 2_300),
    (error: unknown) => error instanceof Error && error.message === refusal,
  );
});

test('cost gate reserves before spending and refuses over any ceiling', () => {
  const gate = new CostGate({ dollars: 0, calls: 2, tokens: 10_000 });
  gate.reserve('a:1', { dollars: 0, calls: 1, tokens: 4_000 });
  assert.throws(
    () => gate.reserve('b:1', { dollars: 0.01, calls: 1, tokens: 1 }),
    /over its ceiling/,
  );
  gate.settle(
    { id: 'a:1', estimate: { dollars: 0, calls: 1, tokens: 4_000 } },
    { dollars: 0, calls: 1, tokens: 3_500 },
  );
  assert.deepEqual(gate.spent(), { dollars: 0, calls: 1, tokens: 3_500 });
});

test('unmeasurable spend stops the gate instead of counting zero', () => {
  const gate = new CostGate({ dollars: 1, calls: 10, tokens: 10_000 });
  const reservation = gate.reserve('a:1', { dollars: 0, calls: 1, tokens: 100 });
  assert.throws(() => gate.settle(reservation, undefined), /no measurable cost/);
  assert.throws(() => gate.reserve('b:1', { dollars: 0, calls: 1, tokens: 100 }), /stopped/);
});

const ranTheTest = [
  {
    type: 'tool',
    summary: 'Ran the tests',
    detail: 'node --test tests/x.test.ts',
    outcome: 'passed',
    at: '2026-12-26T00:00:00.000Z',
  },
];

test('done requires evidence', () => {
  assert.equal(evidenceGate({ summary: 'did it' }).status, 'unverified');
  assert.equal(
    evidenceGate({ summary: 'did it', evidence: ['x'], verifierObjection: 'no diff' }).status,
    'unverified',
  );
});

test('a reference the turn did not record is a claim, not evidence', () => {
  // The worker names a test it says it ran. Its turn recorded nothing, so nothing resolves.
  const claimed = evidenceGate({
    summary: 'did it',
    evidence: ['tests/x.test.ts: pass'],
    did: [],
  });
  assert.equal(claimed.status, 'unverified');
  assert.match(claimed.reason ?? '', /tests\/x\.test\.ts/);
  assert.match(claimed.reason ?? '', /no events/);
});

test('a reference that names a recorded step is evidence', () => {
  assert.equal(
    evidenceGate({ summary: 'did it', evidence: ['tests/x.test.ts'], did: ranTheTest }).status,
    'done',
  );
});

test('a recorded failure is not evidence of done, even when it is not a command', () => {
  /*
   * The probe: a browser click that found no control. Its row is tool_failed, its detail is the page,
   * its outcome is the sentence saying it failed, and it carries no command record - so a check that
   * asked only "is there a command with a non-zero exit" found nothing to refuse and certified the
   * opposite of what the row recorded. The row's own type is the structured fact.
   */
  const failedClick = [
    {
      type: 'tool_failed',
      summary: 'browser',
      detail: 'https://app.example/settings',
      outcome: 'the click found no control',
      at: '2026-12-26T10:00:00.000Z',
    },
  ];
  const verdict = evidenceGate({
    summary: 'did it',
    evidence: ['https://app.example/settings'],
    did: failedClick,
  });
  assert.equal(verdict.status, 'unverified');
  assert.match(verdict.reason ?? '', /https:\/\/app\.example\/settings/);
});

test('one unresolved reference is enough to withhold done, and the reason names it', () => {
  const verdict = evidenceGate({
    summary: 'did it',
    evidence: ['tests/x.test.ts', 'benchmarks/never-run.json'],
    did: ranTheTest,
  });
  assert.equal(verdict.status, 'unverified');
  assert.match(verdict.reason ?? '', /benchmarks\/never-run\.json/);
  assert.match(verdict.reason ?? '', /tool/);
});

test('worker ceiling is parameterized and clamped', () => {
  assert.equal(parallelWorkers({}), 3);
  assert.equal(parallelWorkers({ MUTE_ORCHESTRATOR_WORKERS: '6' }), 6);
  assert.equal(parallelWorkers({ MUTE_ORCHESTRATOR_WORKERS: '99' }), 8);
  assert.equal(parallelWorkers({ MUTE_ORCHESTRATOR_WORKERS: '0' }), 3);
});

test('a ceiling that is not a finite number of zero or more is refused, not ignored', () => {
  // A NaN ceiling never refuses a reserve (`next > NaN` is false), so a direct
  // caller passing one would run unbounded while believing it was capped.
  assert.throws(() => new CostGate({ dollars: NaN, calls: 1, tokens: 1 }), /dollars ceiling/);
  assert.throws(() => new CostGate({ dollars: 0, calls: -1, tokens: 1 }), /calls ceiling/);
  assert.throws(() => new CostGate({ dollars: 0, calls: 1, tokens: Infinity }), /tokens ceiling/);
});

test('a settle past a ceiling is recorded and stops the gate instead of starting more work', () => {
  const gate = new CostGate({ dollars: 0, calls: 3, tokens: 9_000 });
  const estimate = { dollars: 0, calls: 1, tokens: 3_000 };
  gate.reserve('a:1', estimate);
  // The finished worker is not rewritten as a failure: settle returns, the spend
  // is on the record, and the next reserve is refused as stopped with the reason.
  gate.settle({ id: 'a:1', estimate }, { dollars: 0, calls: 1, tokens: 99_999 });
  assert.deepEqual(gate.spent(), { dollars: 0, calls: 1, tokens: 99_999 });
  assert.match(gate.stopped ?? '', /over its ceiling of 9000/);
  assert.throws(() => gate.reserve('b:1', estimate), /was stopped/);
});

test('a released reservation lets the retry reserve under the same ceiling', () => {
  // The leak shape: ceilings.calls counts one attempt per task, so a reservation
  // held by a failed attempt blocks attempt 2 until it is released.
  const gate = new CostGate({ dollars: 0, calls: 1, tokens: 9_000 });
  const estimate = { dollars: 0, calls: 1, tokens: 9_000 };
  const first = gate.reserve('a:1', estimate);
  assert.throws(() => gate.reserve('a:2', estimate), /over its ceiling of 1/);
  gate.release(first);
  gate.reserve('a:2', estimate);
  gate.settle({ id: 'a:2', estimate }, { dollars: 0, calls: 1, tokens: 150 });
  assert.deepEqual(gate.spent(), { dollars: 0, calls: 1, tokens: 150 });
});

test('a bare word is not a reference, even when an event is typed with that word', () => {
  /*
   * The event types are ordinary words - step, thought, final - so a resolver that matched against
   * them would accept "step" on any turn that took a step, which is every turn. This is the case
   * that says it does not: the turn below recorded a step, and "step" still resolves to nothing.
   */
  const stepped = [
    {
      type: 'step',
      summary: 'Opened the page',
      detail: null,
      outcome: 'ok',
      at: '2026-12-26T00:00:00.000Z',
    },
  ];
  const verdict = evidenceGate({ summary: 'did it', evidence: ['step'], did: stepped });
  assert.equal(verdict.status, 'unverified');
  assert.match(verdict.reason ?? '', /step/);
});

/*
 * The rows a shell call actually leaves, which are two: the command line on the start row and the
 * exit code on the completion, both under the same call id. Neither row's detail carries the
 * command, so a resolver that reads detail and summary alone cannot see a command reference at all -
 * the check below is written against this shape rather than against a row production never writes.
 */
const commandRun = (exitCode: number, command = 'npm test', callId = 'call-1') => [
  {
    type: 'tool_start',
    summary: 'bash',
    detail: null,
    outcome: null,
    command: { command },
    callId,
    at: '2026-12-26T00:00:00.000Z',
  },
  {
    type: 'tool_complete',
    summary: 'bash',
    detail: null,
    outcome: exitCode === 0 ? 'ok' : '1 failing',
    command: { exitCode, output: exitCode === 0 ? 'ok' : '1 failing' },
    callId,
    at: '2026-12-26T00:00:01.000Z',
  },
];

test('a failure cited as evidence of done is refused, against the exit code', () => {
  const verdict = evidenceGate({
    summary: 'All tests pass',
    evidence: ['npm test'],
    did: commandRun(1),
  });
  assert.equal(verdict.status, 'unverified');
  assert.match(verdict.reason ?? '', /exit 1/);
});

test('a success cited as evidence of done is accepted, and the pair is carried', () => {
  const verdict = evidenceGate({
    summary: 'All tests pass',
    evidence: ['npm test'],
    did: commandRun(0),
  });
  assert.equal(verdict.status, 'done');
  assert.deepEqual(verdict.resolved, [
    { reference: 'npm test', detail: 'npm test', outcome: 'exit 0', succeeded: true },
  ]);
});

test('the reference that resolves is the one whose outcome was checked', () => {
  /*
   * The turn ran the cited command and failed it, then ran a different command that passed. A
   * resolver that asks "did any command in this turn succeed" answers the two tests above and this
   * one wrong; the outcome that counts is the one on the event the reference resolved against.
   */
  const verdict = evidenceGate({
    summary: 'All tests pass',
    evidence: ['npm test'],
    did: [...commandRun(1), ...commandRun(0, 'npm run build', 'call-2')],
  });
  assert.equal(verdict.status, 'unverified');
  assert.match(verdict.reason ?? '', /exit 1/);
});

test('a red run followed by a green one is evidence of done', () => {
  // The same command run twice: the rerun that passed is what the claim is about. Refusing this
  // would punish the worker that fixed its own failure, which is the honest shape of a red-green run.
  const verdict = evidenceGate({
    summary: 'All tests pass',
    evidence: ['npm test'],
    did: [...commandRun(1, 'npm test', 'call-1'), ...commandRun(0, 'npm test', 'call-2')],
  });
  assert.equal(verdict.status, 'done');
});

test('a command with no exit code recorded is not a success', () => {
  // The start row alone: the call began and the record never says how it ended.
  const verdict = evidenceGate({
    summary: 'All tests pass',
    evidence: ['npm test'],
    did: [commandRun(0)[0]],
  });
  assert.equal(verdict.status, 'unverified');
});

test('a file write stays presence-only, which is the limit the body names', () => {
  // The row carries no structured success for a write, so a write is evidence it happened and
  // nothing more. Refusing it would break honest claims to catch a lie nobody has told yet.
  const wrote = [
    {
      type: 'tool_complete',
      summary: 'write_file',
      detail: 'src/server/x.ts',
      outcome: null,
      at: '2026-12-26T00:00:00.000Z',
    },
  ];
  assert.equal(
    evidenceGate({ summary: 'wrote it', evidence: ['src/server/x.ts'], did: wrote }).status,
    'done',
  );
});
