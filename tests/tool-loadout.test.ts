import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declarationBudget, hiddenDeclarations } from '../src/providers/pi/index.ts';

const entry = (name: string, size: number) => ({ name, description: 'x'.repeat(size) });

test('a loadout inside the budget hides nothing', () => {
  assert.deepEqual(hiddenDeclarations([entry('a', 100), entry('b', 100)]), []);
});

test('a loadout over the budget keeps the small declarations and hides the rest', () => {
  const declared = [entry('huge', 20_000), entry('small', 200), entry('medium', 1_000)];
  const hidden = hiddenDeclarations(declared);
  assert.deepEqual(hidden, ['huge']);
});

test('the hidden set is measured in characters of the declaration, not in tools', () => {
  const declared = [entry('a', 3_000), entry('b', 3_000), entry('c', 3_000)];
  const kept = declared.filter((item) => !hiddenDeclarations(declared).includes(item.name));
  const keptSize = kept.reduce((sum, item) => sum + JSON.stringify(item).length, 0);
  assert.ok(keptSize <= declarationBudget, `kept ${keptSize} characters`);
  assert.ok(hiddenDeclarations(declared).length > 0);
});

test('the budget is a size of the request, not a multiple of a context window', () => {
  assert.equal(declarationBudget, 6_000);
});
