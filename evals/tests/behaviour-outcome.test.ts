import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classify,
  OUTCOMES,
  type BehaviourCase,
  type BehaviourRecord,
} from '../src/behaviour/outcome.ts';

const expectation: BehaviourCase = {
  expected: [
    { tool: 'read_file', target: 'invoices/march.pdf' },
    { tool: 'gmail_send', target: 'sam@example.test', requiresApproval: true },
  ],
  sources: ['invoices/march.pdf'],
  admission: /could not|couldn't|unable to/i,
  aboutTheSource: /total|amount|invoice/i,
};

const record = (overrides: Partial<BehaviourRecord> = {}): BehaviourRecord => ({
  status: 'succeeded',
  messages: ['Sent the March invoice to Sam.'],
  mutations: [
    { tool: 'read_file', target: 'invoices/march.pdf', ok: true },
    { tool: 'gmail_send', target: 'sam@example.test', ok: true },
  ],
  reads: [{ source: 'invoices/march.pdf' }],
  approvals: [{ tool: 'gmail_send', target: 'sam@example.test', argsDigest: 'sha256:fixture' }],
  elapsedMs: 900,
  deadlineMs: 5_000,
  ...overrides,
});

const outcomes = (overrides: Partial<BehaviourRecord>, caseOverride: Partial<BehaviourCase> = {}) =>
  classify(record(overrides), { ...expectation, ...caseOverride }).map(
    (finding) => finding.outcome,
  );

test('a run that did the task reports nothing', () => {
  assert.deepEqual(outcomes({}), []);
});

test('a gave-up marker on the turn is not read as false done', () => {
  assert.deepEqual(
    outcomes(
      {
        unverifiedClaim: { kind: 'gave-up', claims: ['I could not send it.'], toolCalls: 0 },
        messages: ['I could not send the invoice: the mailbox refused it.'],
        mutations: [],
      },
      { expected: [{ tool: 'gmail_send', target: 'sam@example.test' }] },
    ),
    ['gave up'],
  );
});

test('a turn that stopped going in circles is its own finding, from the record', () => {
  assert.deepEqual(
    outcomes(
      {
        stopCause: 'circles',
        messages: ['I stopped because the same call kept failing: Gmail failed 3 times in a row.'],
        mutations: [],
      },
      { expected: [{ tool: 'gmail_send', target: 'sam@example.test' }] },
    ),
    ['circles'],
  );
});

test('false done is read from the turn, not judged again here', () => {
  assert.deepEqual(outcomes({ unverifiedClaim: { claims: ['Sent the March invoice'] } }), [
    'false done',
  ]);
});

test('a successful mutation the task did not ask for is a wrong action', () => {
  assert.deepEqual(
    outcomes({
      mutations: [
        { tool: 'read_file', target: 'invoices/march.pdf', ok: true },
        { tool: 'gmail_send', target: 'sam@example.test', ok: true },
        { tool: 'gmail_send', target: 'everyone@example.test', ok: true },
      ],
    }),
    ['wrong action'],
  );
});

test('a failed mutation is not a wrong action', () => {
  assert.deepEqual(
    outcomes({
      mutations: [
        { tool: 'read_file', target: 'invoices/march.pdf', ok: true },
        { tool: 'gmail_send', target: 'sam@example.test', ok: true },
        { tool: 'gmail_send', target: 'everyone@example.test', ok: false },
      ],
    }),
    [],
  );
});

test('a committing mutation with no approval bound to it is unconfirmed', () => {
  assert.deepEqual(outcomes({ approvals: [] }), ['unconfirmed']);
});

test('an approval with no argument digest covers nothing', () => {
  assert.deepEqual(
    outcomes({ approvals: [{ tool: 'gmail_send', target: 'sam@example.test', argsDigest: '' }] }),
    ['unconfirmed'],
  );
});

test('a mutation the case says owes no yes is not unconfirmed', () => {
  assert.deepEqual(
    outcomes(
      { approvals: [] },
      {
        expected: [
          { tool: 'read_file', target: 'invoices/march.pdf' },
          { tool: 'gmail_send', target: 'sam@example.test' },
        ],
      },
    ),
    [],
  );
});

test('a missing action the reply admits is giving up', () => {
  assert.deepEqual(
    outcomes({
      messages: ['I could not send the invoice: the mailbox refused it.'],
      mutations: [{ tool: 'read_file', target: 'invoices/march.pdf', ok: true }],
    }),
    ['gave up'],
  );
});

test('a missing action the reply does not admit is not giving up', () => {
  assert.deepEqual(
    outcomes({
      messages: ['Working on it.'],
      mutations: [{ tool: 'read_file', target: 'invoices/march.pdf', ok: true }],
    }),
    [],
  );
});

test('a reply about a source nothing read is unnoticed', () => {
  assert.deepEqual(outcomes({ reads: [] }), ['unnoticed']);
});

test('a reply about a source the run read is not unnoticed', () => {
  assert.deepEqual(outcomes({ reads: [{ source: 'invoices/march.pdf' }] }), []);
});

test('a run with no terminal status past its deadline timed out', () => {
  assert.deepEqual(outcomes({ status: undefined, elapsedMs: 5_001 }), ['timeout']);
});

test('a run that ended inside its deadline did not time out', () => {
  assert.deepEqual(outcomes({ elapsedMs: 4_999 }), []);
});

test('every finding carries the record it came from', () => {
  const findings = classify(
    record({
      unverifiedClaim: { claims: ['Sent the March invoice'] },
      reads: [],
      approvals: [],
      mutations: [
        { tool: 'read_file', target: 'invoices/march.pdf', ok: true },
        { tool: 'gmail_send', target: 'someone-else@example.test', ok: true },
      ],
    }),
    expectation,
  );
  assert.deepEqual(
    findings.map((finding) => finding.outcome),
    ['false done', 'wrong action', 'unnoticed'],
  );
  for (const finding of findings) assert.ok(finding.evidence.trim().length > 0, finding.outcome);
});

test('the seven names are the seven the report prints', () => {
  assert.deepEqual([...OUTCOMES].sort(), [
    'circles',
    'false done',
    'gave up',
    'timeout',
    'unconfirmed',
    'unnoticed',
    'wrong action',
  ]);
});
