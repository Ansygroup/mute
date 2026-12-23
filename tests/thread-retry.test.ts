import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ContextLimitError,
  ModelRequestError,
  OutputLimitError,
  type ModelFailure,
} from '../src/ports/agent.ts';
import {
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

test('MUTE_RETRY_DELAYS_MS overrides the schedule, and a bad value is refused', () => {
  const previous = process.env.MUTE_RETRY_DELAYS_MS;
  try {
    process.env.MUTE_RETRY_DELAYS_MS = '0,0,0';
    assert.equal(transientRetryDelayMs(0), 0);
    assert.equal(transientRetryDelayMs(2), 0);
    process.env.MUTE_RETRY_DELAYS_MS = ' 500 , 750 ';
    assert.equal(transientRetryDelayMs(0), 500);
    assert.equal(transientRetryDelayMs(1), 750);
    assert.equal(transientRetryDelayMs(9), 750);
    process.env.MUTE_RETRY_DELAYS_MS = 'fast';
    assert.throws(() => transientRetryDelayMs(0), /MUTE_RETRY_DELAYS_MS/);
  } finally {
    if (previous === undefined) delete process.env.MUTE_RETRY_DELAYS_MS;
    else process.env.MUTE_RETRY_DELAYS_MS = previous;
  }
  // The default schedule comes back once the override is gone.
  assert.equal(transientRetryDelayMs(0), 2_000);
  assert.equal(transientRetryDelayMs(2), 15_000);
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

test('a tool call the model wrote badly is not retried', () => {
  // Upstream stopped retrying turns whose model output failed (n8n-io/nod #2059).
  // The measured message is kept so the rule is pinned to the case that produced it.
  // After the card declaration stopped refusing `presentation: null` (#622), no turn in ten produced this.
  const bad = new ModelRequestError(
    'The model request failed: groq / openai/gpt-oss-120b: Failed to parse tool call arguments as JSON (HTTP 200) [request phase: stream]',
  );
  const retried = (output?: ModelFailure['kind'], committed = false) =>
    retriesTransientFailure({
      failure: 'model',
      replyCommitted: committed,
      taskStarted: false,
      ownerMessageCount: 1,
      error: bad,
      attempt: 0,
      output,
    });
  assert.equal(retried('invalid_tool_calls'), false);
  assert.equal(retried('output_limit'), false);
  assert.equal(retried(undefined), false);
});
