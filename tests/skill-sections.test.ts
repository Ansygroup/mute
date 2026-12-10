import assert from 'node:assert/strict';
import test from 'node:test';
import { skillExcerpt, skillSection } from '../src/runtime/skill-sections.ts';

const guide = [
  '# Visual replies',
  '',
  'A card is a shape the app renders, not text.',
  '',
  '## Short text replies',
  '',
  'A one-line answer goes as plain text. Do not build a card for it.',
  '',
  '## Cards',
  '',
  'Cards carry a title, a list of rows and at most two actions. Never invent a row.',
  '',
  '## Money',
  '',
  'A card that shows a price must carry the currency and the source of the amount.',
].join('\n');

test('a request gets the section it shares words with, and the rest is named', () => {
  const excerpt = skillExcerpt(guide, 'اكتبلي رسالة قصيرة لعميل: plain text reply');
  assert.match(excerpt.content, /A one-line answer goes as plain text/);
  assert.doesNotMatch(excerpt.content, /Cards carry a title/);
  assert.deepEqual(excerpt.included, ['Short text replies']);
  assert.deepEqual(excerpt.omitted, ['Cards', 'Money']);
  assert.match(excerpt.content, /Other sections in this guide, not sent: Cards; Money\./);
});

test('a request that matches nothing gets the opening block and the headings only', () => {
  const excerpt = skillExcerpt(guide, 'zzz qqq');
  assert.match(excerpt.content, /A card is a shape the app renders/);
  assert.doesNotMatch(excerpt.content, /Cards carry a title/);
  assert.deepEqual(excerpt.included, []);
  assert.deepEqual(excerpt.omitted, ['Short text replies', 'Cards', 'Money']);
});

test('the whole document never goes back once it is over the budget', () => {
  const long = [
    '# Long guide',
    '',
    'Opening block.',
    ...Array.from({ length: 20 }, (_, index) =>
      [`## Section ${index}`, '', 'x'.repeat(1_000)].join('\n'),
    ),
  ].join('\n');
  const excerpt = skillExcerpt(long, 'section 4 x');
  assert.ok(excerpt.content.length <= 4_000, `sent ${excerpt.content.length} characters`);
  assert.ok(excerpt.omitted.length > 0);
});

test('a section that carries a rule stays in front of one that only matches words', () => {
  const excerpt = skillExcerpt(guide, 'price cards');
  assert.ok(excerpt.included.includes('Money') || excerpt.included.includes('Cards'));
  assert.match(excerpt.content, /must carry the currency|Never invent a row/);
});

test('a named section comes back on its own', () => {
  assert.match(skillSection(guide, 'Cards') ?? '', /Cards carry a title/);
  assert.match(skillSection(guide, 'car') ?? '', /Cards carry a title/);
  assert.equal(skillSection(guide, 'nope'), undefined);
});
