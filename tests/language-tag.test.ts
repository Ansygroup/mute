import assert from 'node:assert/strict';
import test from 'node:test';

import { languageTag } from '../src/runtime/prompt.ts';

/**
 * Measured 2026-12-09 on live turns: `conversationLanguage` carried the owner's sample text and
 * cost 171 to 431 characters of every request.
 */
test('the language field is a tag, not the samples it came from', () => {
  const long = 'النهاردة عايز أراجع الحسابات بتاعة الشهر اللي فات وأشوف الفرق بين الأرقام'.repeat(
    6,
  );
  const tag = languageTag({ owner: { text: long } });
  assert.ok(tag.length <= 80, `tag is ${tag.length}`);
  assert.equal(tag, 'owner writes Arabic');

  const english = languageTag({
    owner: { text: 'Review the invoice from last week and send a summary'.repeat(6) },
  });
  assert.equal(english, 'owner writes English');
});

test('a hint with no sample still says the language changed', () => {
  assert.equal(languageTag({}), 'owner language changed');
});
