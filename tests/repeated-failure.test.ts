import assert from 'node:assert/strict';
import test from 'node:test';
import { RepeatedFailureError } from '../src/ports/agent.ts';
import { failureClass, repeatedFailure } from '../src/runtime/repeated-failure.ts';

const redact = (text: string) => text;
const coded = (code: string, message = 'it failed') => Object.assign(new Error(message), { code });

test('three failures of the same tool and class stop the turn, and the line says what to do', () => {
  const repeated = repeatedFailure();
  for (let attempt = 0; attempt < 3; attempt++)
    repeated.failed('fetch_content', coded('ENOTFOUND'));
  assert.equal(repeated.reached(), true);
  const stop = repeated.stop(redact);
  assert.ok(stop instanceof RepeatedFailureError);
  assert.match(stop.message, /fetch_content/);
  assert.match(stop.message, /Last failure: it failed/);
  // The second half is the part the owner acts on: his word, or his own look at the thing.
  assert.match(stop.message, /Say go on/);
});

test('two failures are not a stop', () => {
  const repeated = repeatedFailure();
  repeated.failed('fetch_content', coded('ENOTFOUND'));
  repeated.failed('fetch_content', coded('ENOTFOUND'));
  assert.equal(repeated.reached(), false);
  assert.equal(repeated.stop(redact), undefined);
});

test('the message is not the key: the same class with different words is the same failure', () => {
  const repeated = repeatedFailure();
  repeated.failed('apps', coded('ECONNRESET', 'first wording'));
  repeated.failed('apps', coded('ECONNRESET', 'second wording'));
  repeated.failed('apps', coded('ECONNRESET', 'third wording'));
  assert.equal(repeated.reached(), true);
});

test('a different class starts the count again', () => {
  const repeated = repeatedFailure();
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.failed('apps', coded('EACCES'));
  assert.equal(repeated.reached(), false);
});

test('a different tool starts the count again', () => {
  const repeated = repeatedFailure();
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.failed('fetch_content', coded('ECONNRESET'));
  assert.equal(repeated.reached(), false);
});

test('one successful call of that tool clears the streak', () => {
  const repeated = repeatedFailure();
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.succeeded('apps');
  repeated.failed('apps', coded('ECONNRESET'));
  assert.equal(repeated.reached(), false);
});

test('the owner starting the attempt again clears the streak', () => {
  const repeated = repeatedFailure();
  for (let attempt = 0; attempt < 3; attempt++) repeated.failed('apps', coded('ECONNRESET'));
  repeated.reset();
  assert.equal(repeated.reached(), false);
  assert.equal(repeated.stop(redact), undefined);
});

test('a class is the code, then the error name, and never the message', () => {
  assert.equal(failureClass(coded('ENOTFOUND', 'one')), 'ENOTFOUND');
  assert.equal(failureClass(new TypeError('wrong shape')), 'TypeError');
  assert.equal(failureClass(new Error('plain')), 'error');
  assert.equal(failureClass('a string'), 'error');
});

test('the line names the tool the owner knows, not its internal name', () => {
  const repeated = repeatedFailure();
  for (let attempt = 0; attempt < 3; attempt++)
    repeated.failed('browser_run', coded('EBUSY'), 'the browser');
  const stop = repeated.stop(redact);
  assert.ok(stop);
  assert.match(stop.message, /the browser failed 3 times/);
  assert.doesNotMatch(stop.message, /browser_run/);
});

test('a malformed call is not the world failing: it does not count toward the stop', () => {
  /*
   * The invalid-call path has its own budget and its own line (five calls, with the schema in the
   * error so the model can repair). Counting it here took that path down at three.
   */
  const invalid = (failure: string) => /^Invalid task input/.test(failure);
  const repeated = repeatedFailure(invalid);
  for (let attempt = 0; attempt < 5; attempt++)
    repeated.failed('task', new Error('Invalid task input: /title: Expected required property'));
  assert.equal(repeated.reached(), false);
  assert.equal(repeated.stop(redact), undefined);
});

test('a malformed call neither counts nor clears a real streak', () => {
  const invalid = (failure: string) => /^Invalid task input/.test(failure);
  const repeated = repeatedFailure(invalid);
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.failed('apps', coded('ECONNRESET'));
  repeated.failed('task', new Error('Invalid task input: /title: Expected required property'));
  assert.equal(repeated.reached(), false);
  repeated.failed('apps', coded('ECONNRESET'));
  assert.equal(repeated.reached(), true);
});

test('an uncoded error does not count: the guard stops only what the world answered', () => {
  /*
   * A tool's own account of a failure ("the command did not run", "could not use the given
   * messages") cannot be told apart from the tool refusing the model's arguments, so it keeps the
   * five-call budget and this guard leaves it alone. Only a coded error is the world answering.
   */
  const repeated = repeatedFailure();
  for (let attempt = 0; attempt < 5; attempt++)
    repeated.failed('bash', new Error('The workspace command did not run: exit 1'));
  assert.equal(repeated.reached(), false);
  assert.equal(repeated.stop(redact), undefined);
});

test('coded failures still count after uncoded ones', () => {
  const repeated = repeatedFailure();
  repeated.failed('apps', new Error('The workspace command did not run: exit 1'));
  repeated.failed('apps', new Error('The workspace command did not run: exit 1'));
  for (let attempt = 0; attempt < 3; attempt++) repeated.failed('apps', coded('ENOTFOUND'));
  assert.equal(repeated.reached(), true);
});
