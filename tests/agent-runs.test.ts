import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { agentRunProblems, isAgentRunRecord } from '../src/shared/agent-runs.ts';

const repo = new URL('..', import.meta.url).pathname;

async function trace(lines: object[]) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-agent-runs-'));
  const file = join(directory, 'session.jsonl');
  await writeFile(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  return file;
}

function run(session: string) {
  const output = execFileSync(
    process.execPath,
    ['scripts/agents/workflow-watcher.mjs', '--session', session, '--repo', repo],
    { cwd: repo, encoding: 'utf8', timeout: 120000 },
  );
  return JSON.parse(output);
}

test('a turn that answered reads as a pass with the numbers that show it', async () => {
  const session = await trace([
    { type: 'session', modelId: 'fixture-model' },
    { type: 'message', message: { role: 'user', content: 'Hello' } },
    { type: 'message', message: { role: 'assistant', content: 'Hi', stopReason: 'stop' } },
  ]);
  const record = run(session);
  assert.equal(record.verdict, 'pass');
  assert.equal(isAgentRunRecord(record), true, agentRunProblems(record).join(', '));
  assert.equal(record.claims.userMessages, 1);
  assert.equal(record.claims.assistantMessages, 1);
  assert.deepEqual(record.claims.models, ['fixture-model']);
  assert.ok(record.claims.catalog.capabilities > 0);
});

test('a turn that failed reads as a fail with the provider error in it', async () => {
  const session = await trace([
    { type: 'message', message: { role: 'user', content: 'Hello' } },
    {
      type: 'message',
      message: {
        role: 'assistant',
        content: '',
        stopReason: 'error',
        errorMessage: '429 Too Many Requests',
      },
    },
  ]);
  const record = run(session);
  assert.equal(record.verdict, 'fail');
  assert.equal(record.claims.errors, 1);
  assert.match(record.claims.firstError, /429/);
  assert.equal(record.claims.replyCommitted, false);
  assert.equal(isAgentRunRecord(record), true, agentRunProblems(record).join(', '));
});

test('a trace it cannot read is blocked, never a pass', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mute-agent-runs-'));
  const session = join(directory, 'session.jsonl');
  await writeFile(session, '{"type":"message"}\nnot json at all\n');
  const record = run(session);
  assert.equal(record.verdict, 'blocked');
  assert.match(record.missing.join(' '), /unparsable/);
});

test('a pass with nothing falsifiable in it is refused', () => {
  const problems = agentRunProblems({
    agent: 'workflow-watcher',
    commitSha: null,
    inputsHash: '0123456789abcdef',
    verdict: 'pass',
    claims: {},
    evidence: { session: '/tmp/x.jsonl' },
    missing: [],
    cost: { requests: 0, tokens: 0, runtimeMs: 12 },
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  });
  assert.match(problems.join(' '), /falsifiable/);
});

test('a pass while an input was missing is refused', () => {
  const problems = agentRunProblems({
    agent: 'workflow-watcher',
    commitSha: null,
    inputsHash: '0123456789abcdef',
    verdict: 'pass',
    claims: { entries: 4 },
    evidence: {},
    missing: ['capability catalog unreadable'],
    cost: { requests: 0, tokens: 0, runtimeMs: 12 },
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  });
  assert.match(problems.join(' '), /missing/);
});

test('a record without a cost or an input hash is refused', () => {
  const problems = agentRunProblems({ agent: 'workflow-watcher', verdict: 'fail', claims: {} });
  assert.match(problems.join(' '), /input hash/);
  assert.match(problems.join(' '), /cost/);
});
