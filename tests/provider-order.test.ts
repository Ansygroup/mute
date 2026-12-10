import assert from 'node:assert/strict';
import test from 'node:test';
import { providerOrder } from '../src/providers/pi/memory-curator.ts';

const access = (provider: string, id: string) =>
  ({ provider, definition: { choice: { id } } }) as unknown as Parameters<
    typeof providerOrder
  >[0][number];
const names = (list: ReturnType<typeof providerOrder>) =>
  list.map(
    (item) => `${item.provider}/${(item.definition as { choice: { id: string } }).choice.id}`,
  );

test('a different provider is tried before a second model of the one that just refused', () => {
  assert.deepEqual(
    names(providerOrder([access('google', 'a'), access('google', 'b'), access('groq', 'c')])),
    ['google/a', 'groq/c', 'google/b'],
  );
});

test('with one provider the order is untouched', () => {
  assert.deepEqual(names(providerOrder([access('google', 'a'), access('google', 'b')])), [
    'google/a',
    'google/b',
  ]);
});

test('one candidate or none is returned as it came', () => {
  assert.deepEqual(names(providerOrder([access('google', 'a')])), ['google/a']);
  assert.deepEqual(names(providerOrder([])), []);
});
