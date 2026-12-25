import assert from 'node:assert/strict';
import test from 'node:test';

// The driver is a script rather than a typed module, so its shape is named here.
const { isTimeout, retryOnTimeout, withPage } =
  (await import('../scripts/lib/browser-driver.mjs')) as unknown as {
    isTimeout: (error: unknown) => boolean;
    retryOnTimeout: <T>(run: () => Promise<T>) => Promise<T>;
    withPage: (error: unknown, page: string) => Error;
  };

// Run 51778372267: the walk named the chat step, then hung on the read that asks whether the
// composer is there, and browser-driver rejected with "Runtime.evaluate timed out". Nothing said
// which page, nothing tried again, and the step script reported only "Fresh no-key voice check
// failed". These are the three rules that came out of it.

const timeout = () => new Error('Runtime.evaluate timed out');

test('a command that times out once is tried again, and the answer is the second one', async () => {
  let calls = 0;
  const answer = await retryOnTimeout(async () => {
    calls += 1;
    if (calls === 1) throw timeout();
    return 'the composer is there';
  });
  assert.equal(answer, 'the composer is there');
  assert.equal(calls, 2);
});

test('a command that times out twice is a failure, and it is not tried a third time', async () => {
  let calls = 0;
  await assert.rejects(
    retryOnTimeout(async () => {
      calls += 1;
      throw timeout();
    }),
    /Runtime\.evaluate timed out/,
  );
  assert.equal(calls, 2, 'one retry means two attempts, not a loop');
});

test('a refusal is thrown at once, because retrying a refusal only hides it', async () => {
  let calls = 0;
  await assert.rejects(
    retryOnTimeout(async () => {
      calls += 1;
      throw new Error('Session with given id not found');
    }),
    /Session with given id not found/,
  );
  assert.equal(calls, 1);
});

test('a timeout names the page it stalled on', () => {
  const named = withPage(timeout(), 'chat');
  assert.equal(named.message, 'Runtime.evaluate timed out on the chat page');
});

test('a page that named no step says so rather than naming nothing', () => {
  assert.equal(
    withPage(timeout(), '').message,
    'Runtime.evaluate timed out on a page that named no step',
  );
});

test('an error that is not a timeout keeps its own message and gains no page', () => {
  const refused = new Error('Page.navigate failed: ERR_CONNECTION_REFUSED');
  assert.equal(withPage(refused, 'chat'), refused);
  assert.equal(withPage(refused, 'chat').message, 'Page.navigate failed: ERR_CONNECTION_REFUSED');
});

test('the timeout rule reads the message the driver actually produces', () => {
  assert.equal(isTimeout(new Error('Runtime.evaluate timed out for http://127.0.0.1/')), true);
  assert.equal(isTimeout(new Error('Page.navigate timed out for /memory')), true);
  assert.equal(isTimeout(new Error('the browser socket refused')), false);
  assert.equal(isTimeout(undefined), false);
});
