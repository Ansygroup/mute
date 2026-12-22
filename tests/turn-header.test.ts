import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentTurnId,
  enterTurn,
  turnFromHeader,
  turnHeader,
  withTurnHeader,
} from '../src/shared/turn-scope.ts';

test('a turn id is read from the header and nothing else is', () => {
  const id = '6f9c1c2e-0a1f-4a4e-9c2b-3c0b1d2e4f50';
  assert.equal(turnFromHeader(id), id);
  assert.equal(turnFromHeader([id, 'other']), id);
  assert.equal(turnFromHeader(undefined), undefined);
  assert.equal(turnFromHeader(''), undefined);
  assert.equal(turnFromHeader('not-a-turn'), undefined);
  assert.equal(turnFromHeader('../etc/passwd'), undefined);
});

test('the turn is added to an outgoing request without losing its headers', () => {
  const id = '6f9c1c2e-0a1f-4a4e-9c2b-3c0b1d2e4f50';
  const asRecord = withTurnHeader({ headers: { authorization: 'Bearer k' }, body: '{}' }, id);
  const record = new Headers(asRecord!.headers as HeadersInit);
  assert.equal(record.get('authorization'), 'Bearer k');
  assert.equal(record.get(turnHeader), id);
  assert.equal(asRecord!.body, '{}', 'the rest of the init is untouched');

  const asArray = withTurnHeader({ headers: [['authorization', 'Bearer k']] }, id);
  assert.equal(new Headers(asArray!.headers as HeadersInit).get(turnHeader), id);

  const asHeaders = withTurnHeader({ headers: new Headers({ accept: 'text/event-stream' }) }, id);
  const kept = new Headers(asHeaders!.headers as HeadersInit);
  assert.equal(kept.get('accept'), 'text/event-stream');
  assert.equal(kept.get(turnHeader), id);
});

test('a request with no turn, or no init at all, is left as it was', () => {
  assert.equal(withTurnHeader(undefined, 'x'), undefined);
  const plain = { body: '{}' };
  assert.equal(withTurnHeader(plain, undefined), plain);
});

test('the turn scope is what the header is compared against, and entering it is enough', () => {
  const id = '6f9c1c2e-0a1f-4a4e-9c2b-3c0b1d2e4f50';
  assert.equal(currentTurnId(), undefined);
  enterTurn(id);
  assert.equal(currentTurnId(), id);
});
