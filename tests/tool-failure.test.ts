import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { failureCode, toolFailure } from '../src/runtime/tool-failure.ts';

/**
 * A browser failure as `BrowserActionError` builds one: the code's own sentence in the message,
 * plus whatever the page said. Built here rather than imported because `ports/computer.ts` pulls
 * in zod and the rest of the browser port, and this contract does not depend on any of it: what
 * the wrapper passes on is the error's shape, not its class.
 */
function browserFailure(code: string, detail: string) {
  return Object.assign(new Error(`The page changed. The browser said: ${detail}`), {
    name: 'BrowserActionError',
    code,
  });
}

describe('what a failed tool call throws', () => {
  test('a browser failure keeps its code and the sentence the wrapper redacted', () => {
    const thrown = toolFailure(
      'The page changed. The browser said: frame 3 of the cart',
      browserFailure('browser_target_changed', 'frame 3 of the cart'),
    );
    assert.equal(thrown.message, 'The page changed. The browser said: frame 3 of the cart');
    assert.equal((thrown as Error & { code?: string }).code, 'browser_target_changed');
    assert.ok(thrown instanceof Error);
  });

  test("the message is the wrapper's, not the cause's", () => {
    const thrown = toolFailure(
      'Redacted by the wrapper.',
      browserFailure('browser_not_open', 'raw'),
    );
    assert.equal(thrown.message, 'Redacted by the wrapper.');
  });

  test('an error with no code of its own gets none, and reads as it did before', () => {
    const thrown = toolFailure('The file is too large to read.', new Error('raw'));
    assert.equal(thrown.message, 'The file is too large to read.');
    assert.equal('code' in thrown, false);
  });

  test('a provider code in the uppercase spelling travels too', () => {
    const thrown = toolFailure('offline', Object.assign(new Error('raw'), { code: 'ENOTFOUND' }));
    assert.equal((thrown as Error & { code?: string }).code, 'ENOTFOUND');
  });

  test('a code that is not a code is not copied', () => {
    const thrown = toolFailure('odd', Object.assign(new Error('raw'), { code: 'not a code!' }));
    assert.equal('code' in thrown, false);
  });

  test('both spellings are read from a cause', () => {
    assert.equal(
      failureCode(browserFailure('browser_target_changed', 'x')),
      'browser_target_changed',
    );
    assert.equal(failureCode(Object.assign(new Error('raw'), { code: 'ENOTFOUND' })), 'ENOTFOUND');
    assert.equal(failureCode(new Error('raw')), undefined);
  });
});
