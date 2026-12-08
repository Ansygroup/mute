import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ContextLimitError,
  ModelRequestError,
  OutputLimitError,
  type ModelFailure,
} from '../src/ports/agent.ts';
import { tierSelection } from '../src/shared/models.ts';
import {
  escalationExhausted,
  escalatesOnFailure,
  retriesTransientFailure,
  transientProviderFailure,
  transientRetryDelayMs,
} from '../src/server/thread.ts';

// The retry path runs inside a database transaction.
// The schedule and the decision are covered here without one.
// The requeue statement itself is covered by the database test in thread.test.ts.
// That test runs only where TEST_DATABASE_URL is set.

function failure(status?: number, kind?: ModelFailure['kind']) {
  return Object.assign(new ModelRequestError('Synthetic provider failure.'), {
    failure: {
      ...(status === undefined ? {} : { status }),
      ...(kind === undefined ? {} : { kind }),
    } as ModelFailure,
  });
}

const rateLimited = failure(429, 'rate_limited');

function decision(overrides: Partial<Parameters<typeof retriesTransientFailure>[0]> = {}) {
  return retriesTransientFailure({
    failure: 'model',
    replyCommitted: false,
    taskStarted: false,
    ownerMessageCount: 1,
    error: rateLimited,
    attempt: 0,
    ...overrides,
  });
}

test('a transient failure is retried after 2 s, 6 s and 15 s, then not again', () => {
  assert.equal(transientRetryDelayMs(0), 2_000);
  assert.equal(transientRetryDelayMs(1), 6_000);
  assert.equal(transientRetryDelayMs(2), 15_000);

  assert.equal(decision({ attempt: 0 }), true);
  assert.equal(decision({ attempt: 1 }), true);
  assert.equal(decision({ attempt: 2 }), true);
  assert.equal(decision({ attempt: 3 }), false, 'three attempts in all, then the owner sees it');
});

test('the delay never shortens or overruns once the attempts are used up', () => {
  assert.equal(transientRetryDelayMs(3), 15_000);
  assert.equal(transientRetryDelayMs(99), 15_000);
  assert.equal(transientRetryDelayMs(-4), 2_000);
});

test('only a model or offline failure is retried at all', () => {
  assert.equal(decision({ failure: 'offline' }), true);
  assert.equal(decision({ failure: 'model' }), true);
  assert.equal(decision({ failure: 'unknown' }), false);
  assert.equal(decision({ failure: undefined }), false);
});

test('a provider that can recover is retried, and one that cannot is shown at once', () => {
  for (const status of [408, 429, 500, 502, 503, 504])
    assert.equal(transientProviderFailure(failure(status)), true, `status ${status}`);
  for (const kind of ['rate_limited', 'timeout', 'unavailable'] as const)
    assert.equal(transientProviderFailure(failure(undefined, kind)), true, kind);
  assert.equal(decision({ error: failure(429) }), true, 'a bare 429 is retried');
  assert.equal(decision({ error: failure(503) }), true, 'a bare 503 is retried');

  for (const status of [400, 401, 403, 404, 422])
    assert.equal(transientProviderFailure(failure(status)), false, `status ${status}`);
  for (const kind of [
    'authentication',
    'permission',
    'invalid_request',
    'unknown',
    'quota_exhausted',
    'tools_unsupported',
  ] as const)
    assert.equal(transientProviderFailure(failure(undefined, kind)), false, kind);

  assert.equal(decision({ error: failure(401, 'authentication') }), false);
  assert.equal(decision({ error: failure(400, 'invalid_request') }), false);
  assert.equal(
    decision({ error: new ModelRequestError('Synthetic provider failure with no details.') }),
    false,
    'an error that names no transient cause is shown at once',
  );
});

test('nothing is repeated once the turn did something the owner would see twice', () => {
  assert.equal(decision({ replyCommitted: true }), false, 'a written reply is not repeated');
  assert.equal(decision({ taskStarted: true }), false, 'a started task is not repeated');
  assert.equal(decision({ ownerMessageCount: 2 }), false, 'two owner messages are not repeated');
  assert.equal(decision({ ownerMessageCount: 0 }), true);
});

test('a limit is a real answer, not a transient fault', () => {
  assert.equal(decision({ error: new ContextLimitError('Synthetic context is full.') }), false);
  assert.equal(decision({ error: new OutputLimitError('Synthetic output limit reached.') }), false);
  assert.equal(decision({ error: new Error('Synthetic transport closed.') }), false);
});

// A turn that reaches the model and fails for want of capability gets one stronger
// Attempt before the owner is told it failed. A provider that was merely busy keeps
// The transient path, which retries the same model after a delay.

function escalation(overrides: Partial<Parameters<typeof escalatesOnFailure>[0]> = {}) {
  return escalatesOnFailure({
    failure: 'model',
    tier: 'T2',
    replyCommitted: false,
    taskStarted: false,
    outsideAction: false,
    error: failure(400, 'invalid_request'),
    ...overrides,
  });
}

test('a capability failure comes back one tier stronger', () => {
  assert.equal(escalation(), 'T1');
});

test('a turn that carries no tier starts from the middle one', () => {
  assert.equal(escalation({ tier: null }), 'T1');
  assert.equal(escalation({ tier: undefined }), 'T1');
});

test('a turn already at the top tier fails instead of retrying', () => {
  assert.equal(escalation({ tier: 'T1' }), null);
});

test('a provider that was merely busy keeps the transient path', () => {
  assert.equal(escalation({ error: rateLimited }), null);
});

test('a turn that already answered is never escalated', () => {
  assert.equal(escalation({ replyCommitted: true }), null);
});

test('a turn that already started a task or an outside action is never escalated', () => {
  assert.equal(escalation({ taskStarted: true }), null);
  assert.equal(escalation({ outsideAction: true }), null);
});

test('a context or output limit is not a capability failure', () => {
  assert.equal(escalation({ error: new ContextLimitError('Context is full.') }), null);
  assert.equal(escalation({ error: new OutputLimitError('Output is too long.') }), null);
});

test('only a model failure escalates', () => {
  assert.equal(escalation({ failure: 'unknown' }), null);
  assert.equal(escalation({ failure: 'offline' }), null);
});

const routed = {
  connectionId: '6f1f1c2e-0000-4000-8000-000000000000',
  modelId: 'example/model',
  effort: 'low' as const,
};

test('a turn that came back stronger runs at the strongest level the model offers', () => {
  assert.equal(tierSelection(routed, ['off', 'low', 'high', 'max'], 'T1').effort, 'max');
});

test('a turn at its own tier keeps the level it was routed to', () => {
  assert.equal(tierSelection(routed, ['off', 'low', 'high', 'max'], 'T2'), routed);
  assert.equal(tierSelection(routed, ['off', 'low', 'high', 'max'], 'T3'), routed);
  assert.equal(tierSelection(routed, ['off', 'low', 'high', 'max'], undefined), routed);
});

test('a model with a single level keeps it', () => {
  const single = { ...routed, effort: 'medium' as const };
  assert.equal(tierSelection(single, ['medium'], 'T1'), single);
});

test('only a turn that already came back stronger says no stronger model is left', () => {
  const capability = failure(400, 'invalid_request');
  assert.equal(
    escalationExhausted({
      tier: 'T1',
      replyCommitted: false,
      taskStarted: false,
      error: capability,
    }),
    true,
  );
  assert.equal(
    escalationExhausted({
      tier: 'T2',
      replyCommitted: false,
      taskStarted: false,
      error: capability,
    }),
    false,
  );
  assert.equal(
    escalationExhausted({
      tier: 'T1',
      replyCommitted: false,
      taskStarted: false,
      error: rateLimited,
    }),
    false,
  );
  assert.equal(
    escalationExhausted({
      tier: 'T1',
      replyCommitted: true,
      taskStarted: false,
      error: capability,
    }),
    false,
  );
});

// The two classes the product already names for the owner: the provider is out of
// Allowance, or the request never reached it. Neither is a lack of capability, so
// Neither escalates and neither grows the no-stronger-model sentence.

function providerError(message: string) {
  return Object.assign(new ModelRequestError(message), { failure: {} as ModelFailure });
}

test('a provider out of allowance is not a capability failure', () => {
  const busy = providerError(
    '429 Too Many Requests: {"error":{"code":429,"message":"You exceeded your current quota. Please retry in 14s."}}',
  );
  assert.equal(escalation({ error: busy }), null);
});

test('a request that never reached the provider is not a capability failure', () => {
  const offline = providerError(
    'The model request failed: anthropic / fixture-model: Connection error.: getaddrinfo ENOTFOUND synthetic-offline.invalid (transport cause: ENOTFOUND) [request phase: request]',
  );
  assert.equal(escalation({ error: offline, provider: 'anthropic' }), null);
  assert.equal(
    escalationExhausted({
      tier: 'T1',
      replyCommitted: false,
      taskStarted: false,
      error: offline,
      provider: 'anthropic',
    }),
    false,
  );
});
