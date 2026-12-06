import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { startTranslateWarmup } from '../src/server/translate-warmup.ts';

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('the translation warmup', () => {
  test('logs a failed load and leaves the app running', async () => {
    const logged: { event: string; error: unknown }[] = [];
    startTranslateWarmup(
      () => Promise.reject(new Error('no model files')),
      (event, error) => logged.push({ event, error }),
    );
    await settle();
    assert.equal(logged.length, 1);
    assert.equal(logged[0]?.event, 'translate_warmup_failed');
  });

  test('starts the load without waiting for it', () => {
    let started = false;
    let finish: () => void = () => {};
    const loading = new Promise<void>((resolve) => {
      finish = resolve;
    });
    startTranslateWarmup(
      () => {
        started = true;
        return loading;
      },
      () => {},
    );
    assert.equal(started, true);
    finish();
  });

  test('logs nothing when the load succeeds', async () => {
    const logged: string[] = [];
    startTranslateWarmup(
      () => Promise.resolve(),
      (event) => logged.push(event),
    );
    await settle();
    assert.deepEqual(logged, []);
  });
});
