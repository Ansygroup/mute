import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { asksIn, normaliseText, requestDifficulty } from '../src/shared/request-difficulty.ts';

interface Labelled {
  id: string;
  text: string;
  label: 'light' | 'standard' | 'hard';
  why: string;
}

const corpus: Labelled[] = JSON.parse(
  readFileSync(new URL('./fixtures/request-difficulty/corpus.json', import.meta.url), 'utf8'),
);

// The owner writes Arabic, and a difficulty signal that only reads English would route his own
// Requests down the fast path. This set was written after the Arabic patterns, so it is a
// Consistency check on those patterns, not the independent measure the twenty English items are.
const arabic: Labelled[] = JSON.parse(
  readFileSync(new URL('./fixtures/request-difficulty/corpus-ar.json', import.meta.url), 'utf8'),
);

/**
 * The classifier against twenty requests labelled by hand against the rubric in the module.
 *
 * The rubric was written first and the signals follow it: three or more asks, a list of work, a
 * decision that has to be justified, code, a plan with risks, or a build verb is hard; two asks,
 * a draft or an arithmetic question is standard; everything else is light.
 */
test('every hand-labelled request lands in its labelled class', () => {
  const misses = corpus
    .map((item) => ({ item, got: requestDifficulty(item.text).difficulty }))
    .filter(({ item, got }) => got !== item.label);
  assert.deepEqual(
    misses.map(({ item, got }) => `${item.id}: labelled ${item.label}, got ${got}`),
    [],
  );
});

test('a greeting carries no signal at all', () => {
  const result = requestDifficulty('hey, you around?');
  assert.equal(result.difficulty, 'light');
  assert.equal(result.score, 0);
  assert.deepEqual(result.signals, []);
});

test('the count is the asks, not the length', () => {
  assert.equal(asksIn('find the invoice from Acme and tell me the total'), 2);
  assert.equal(asksIn('thanks, that worked'), 0);
  // A long sentence with one thing to do is one ask.
  assert.equal(
    asksIn('please move the meeting that is on Thursday afternoon to the following Monday morning'),
    1,
  );
});

test('a decision without evidence is standard, with evidence it is hard', () => {
  assert.equal(
    requestDifficulty('compare the three hotel options I sent and tell me which one is cheapest')
      .difficulty,
    'standard',
  );
  assert.equal(
    requestDifficulty(
      'which of these two phones is better for me, and give me the numbers and where you got them',
    ).difficulty,
    'hard',
  );
});

test('code is hard on its own, whatever else the request says', () => {
  const result = requestDifficulty('this fails in CI only:\n```\nexpected 200 got 500\n```');
  assert.equal(result.difficulty, 'hard');
  assert.ok(result.signals.some((signal) => signal.name === 'code'));
});

test('a long conversation is standard on its own, never hard by itself', () => {
  assert.equal(
    requestDifficulty('what did we decide?', { historyRows: 12 }).difficulty,
    'standard',
  );
});

test('every hand-labelled Arabic request lands in its labelled class', () => {
  const misses = arabic
    .map((item) => ({ item, got: requestDifficulty(item.text).difficulty }))
    .filter(({ item, got }) => got !== item.label);
  assert.deepEqual(
    misses.map(({ item, got }) => `${item.id}: labelled ${item.label}, got ${got}`),
    [],
  );
});

test('an Arabic clause joined with a wa-prefix is a second ask', () => {
  assert.equal(asksIn('دور على فاتورة ديسمبر وابعتلي المبلغ'), 2);
  assert.equal(requestDifficulty('دور على فاتورة ديسمبر وابعتلي المبلغ').difficulty, 'standard');
});

test('an Arabic numbered list of work is hard', () => {
  const text =
    'محتاج منك قبل الجمعة:\n١) العقد يتوقع\n٢) الفاتورة تتبعت\n٣) العميل يعرف التاريخ الجديد';
  assert.equal(requestDifficulty(text).difficulty, 'hard');
});

test('one ask that needs a judgement is standard, with or without a lookup', () => {
  for (const text of [
    'what is the difference between memory and notes?',
    'how do you decide a task is done?',
    'إيه رأيك في فكرة إن كل مهمة تتحول لملف؟',
    'إزاي بتقرر إن مهمة معينة خلصت فعلاً؟',
  ]) {
    const result = requestDifficulty(text);
    assert.equal(result.difficulty, 'standard', text);
    assert.ok(
      result.signals.some((signal) => signal.name === 'judgement'),
      `${text} carried ${result.signals.map((signal) => signal.name).join(',') || 'no signal'}`,
    );
  }
});

test('a single short draft stays light; a draft plus another ask is standard', () => {
  assert.equal(requestDifficulty('write me a one-line note to the team').difficulty, 'light');
  assert.equal(requestDifficulty('اكتبلي رسالة قصيرة أبعتها لفريقي النهاردة.').difficulty, 'light');
  assert.equal(requestDifficulty('draft the note and send it to Rana').difficulty, 'standard');
});

// Arabic is written with and without the hamza, and the owner writes both. The patterns read one
// Form of the word, so the text is normalised before any pattern sees it.
test('hamza and letter forms are folded before matching', () => {
  assert.equal(normaliseText('أعمل'), 'اعمل');
  assert.equal(normaliseText('إيه'), 'ايه');
  assert.equal(normaliseText('صلّح'), 'صلح');
  assert.equal(normaliseText('ذكرى'), 'ذكري');
  assert.equal(requestDifficulty('أعمل إيه عشان أزوّد الأداء؟').signals.length > 0, true);
});

test('a plan is standard on its own and hard with risks or a rollback', () => {
  assert.equal(
    requestDifficulty('Make a simple plan for cleaning out my inbox.').difficulty,
    'standard',
  );
  assert.equal(
    requestDifficulty('اعمل خطة نقل قاعدة البيانات، واذكر مخاطر فقدان البيانات، وخطوات الرجوع')
      .difficulty,
    'hard',
  );
});

test('a reason asked about the same deliverable is not a second ask', () => {
  assert.equal(asksIn('الموقع بيرجع 500، صلحه وقوللي السبب'), 1);
  assert.equal(requestDifficulty('الموقع بيرجع 500، صلحه وقوللي السبب').difficulty, 'hard');
});

// Code asked for in words carries no fence and no filename, so the text-only code signal cannot see
// It; a request to write a function with tests is the same hard clause as a pasted stack trace.
test('code asked for in words is hard', () => {
  for (const text of [
    'Write a Python function that groups transactions by month, and include tests for empty input.',
    'write a script that renames the files in this folder',
    'fix this error: the checkout button stays disabled',
    'اكتب دالة تقرأ الملف وترجع الصفوف',
  ]) {
    const result = requestDifficulty(text);
    assert.equal(result.difficulty, 'hard', text);
    assert.ok(
      result.signals.some((signal) => signal.name === 'code'),
      `${text} carried ${result.signals.map((signal) => signal.name).join(',') || 'no signal'}`,
    );
  }
});

test('a comparison question is a judgement without a decision verb', () => {
  for (const text of [
    'Which of these two headlines is clearer for a general audience?',
    'which one is better for a small team?',
    'قوللي أي العنوانين أوضح للعميل',
  ]) {
    const result = requestDifficulty(text);
    assert.equal(result.difficulty, 'standard', text);
    assert.ok(
      result.signals.some((signal) => signal.name === 'judgement'),
      `${text} carried ${result.signals.map((signal) => signal.name).join(',') || 'no signal'}`,
    );
  }
});

test('a comma between asks counts them apart', () => {
  assert.equal(
    asksIn('summarise the sales, draft a follow-up email, and make a list of invoices'),
    3,
  );
  assert.equal(
    requestDifficulty('summarise the sales, draft a follow-up email, and make a list of invoices')
      .difficulty,
    'hard',
  );
});

/**
 * The default is standard and light has to be earned, so a greeting with no ask in it stays light
 * even when it runs to two lines, while a request that carries no listed word and no ask is
 * standard the moment it is longer than one short line.
 */
test('a two-line greeting with no ask is light, and a long request with no listed word is standard', () => {
  assert.equal(
    requestDifficulty('صباح الخير يا شات، عامل إيه؟\nأتمنى يومك يبقى لطيف.').difficulty,
    'light',
  );
  assert.equal(
    requestDifficulty('تسلم بجد على المساعدة امبارح\nفرّقت معايا كتير.').difficulty,
    'light',
  );
  const long =
    'النهاردة الصبح صحيت متأخر شوية وكان الجو بارد جدا فقعدت افكر في اليوم اللي فات كله من غير ما اقول حاجة';
  assert.ok(long.trim().split(/\s+/).length > 15, 'the fixture has to be over fifteen words');
  assert.equal(requestDifficulty(long).difficulty, 'standard');
});

test('a decision between two priced options that has to be worked out is hard', () => {
  for (const text of [
    "I'm choosing between 12 months at $18/month or 6 months at $29/month. Which costs less overall, and by how much?",
    'قدامي باقة بـ ٣ شهور بـ ٤٨٠ جنيه، أو ٥ شهور بـ ٧٢٠. احسب سعر الشهر في الاتنين وقولي أنهي أوفر.',
  ]) {
    const result = requestDifficulty(text);
    assert.equal(result.difficulty, 'hard', text);
    assert.ok(
      result.signals.some((signal) => signal.name === 'price-decision-with-calculation'),
      `${text} carried ${result.signals.map((signal) => signal.name).join(',') || 'no signal'}`,
    );
  }
});

test('a separator between asks counts them apart, and one short line stays light', () => {
  assert.equal(asksIn('راجع العقد، وبعدين اكتبلي ملخص'), 2);
  assert.equal(requestDifficulty('short note').difficulty, 'light');
});

/**
 * Two clarifications of the rubric. A definition or one known fact is light, and an explanation is
 * standard only when it compares or breaks something down. Steps toward one output are one ask, so
 * a conditional step on the same artefact stays in the chain while a conditional that names a new
 * artefact is a second ask.
 */
test('a definition is light, and an explanation is a breakdown', () => {
  for (const text of ['Define inertia.', 'what is inertia', 'إيه هو التضخم؟']) {
    assert.equal(requestDifficulty(text).difficulty, 'light', text);
  }
  for (const text of ['اشرح إزاي الموديل بيختار', 'explain how the cache works']) {
    assert.equal(requestDifficulty(text).difficulty, 'standard', text);
  }
});

test('a conditional step on the same output is one ask, a new output is a second', () => {
  const one = 'اقرا الإيميل وقوللي محتاج رد، ولو محتاج اكتب الرد';
  const two = 'اقرا الإيميل وقوللي محتاج رد، ولو محتاج، وابعتلي كمان قايمة باللي ناقص';
  assert.equal(asksIn(one), 1);
  assert.equal(asksIn(two), 2);
  assert.equal(requestDifficulty(one).difficulty, 'standard', one);
  assert.equal(requestDifficulty(two).difficulty, 'standard', two);
});

test('pull out and extract are asks', () => {
  const text =
    'Please summarize this meeting note, pull out the decisions, and list who owns each follow-up.';
  assert.equal(asksIn(text), 3);
  assert.equal(requestDifficulty(text).difficulty, 'hard', text);
});
