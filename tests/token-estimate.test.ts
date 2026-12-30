import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TokenCalibration,
  countCharacters,
  estimateRequestTokens,
  messageCharacters,
  priorRates,
  tokensFor,
} from '../src/shared/token-estimate.ts';

/*
  Measured 2026-12-30 with the tokeniser Mute ships on its free tier
  (openai/gpt-oss-120b's own tokenizer.json, encoded with `tokenizers` 0.23.3), on a
  twelve-sentence support message written in English and in Arabic. The same Arabic text
  through two other tokenisers of models in the catalog, for the range the prior has to
  survive:

    sample                        chars  gpt-oss-120b  qwen3  mistral BPE  ceil(chars/4)
    English prose                  1384           286    286          288            346
    Arabic prose                   1067           311    370          971            267
    Arabic with tashkeel           1768          1145   1449         1673            442
    TypeScript source               655           155    154          186            164

  The old constant is under by 14% on Arabic and 61% on Arabic with tashkeel, and over by
  21% on English. The tests below pin the Arabic under-count and the correction's
  convergence, which are the two things a constant cannot do.
*/

const arabicPassage = { latin: 0, other: 1067 };
const arabicTokensGptOss = 311;

test('the old constant under-counted the Arabic passage, and the prior does not', () => {
  const old = Math.ceil((arabicPassage.latin + arabicPassage.other) / 4);
  assert.equal(old, 267);
  assert.ok(old < arabicTokensGptOss, 'the old constant has to be the failing side');
  const estimate = tokensFor(arabicPassage, priorRates);
  assert.ok(
    estimate >= arabicTokensGptOss,
    `prior estimate ${estimate} must not be under the measured ${arabicTokensGptOss}`,
  );
});

test('an English request is not inflated the way chars/4 inflates it', () => {
  const english = { latin: 1384, other: 0 };
  const measured = 286;
  assert.equal(Math.ceil((english.latin + english.other) / 4), 346);
  const calibration = new TokenCalibration();
  calibration.observe('openai/gpt-oss-120b', { characters: english, tokens: measured });
  const estimate = calibration.estimate(english, 'openai/gpt-oss-120b');
  assert.ok(estimate >= measured, `${estimate} must not be under ${measured}`);
  assert.ok(estimate < 346, `${estimate} must beat the old 346`);
});

test('the correction converges on a model whose tokeniser is dearer than the prior', () => {
  const calibration = new TokenCalibration();
  const model = 'mistral/mistral-large-4';
  // What this tokeniser really charges for Arabic: 1067 characters -> 971 tokens.
  const truth = (counts: { latin: number; other: number }) =>
    Math.ceil(counts.other / 1.1 + counts.latin / 4.8);
  const errorAt = (turn: number) => {
    const actual = truth(arabicPassage);
    const estimate = calibration.estimate(arabicPassage, model);
    calibration.observe(model, { characters: arabicPassage, tokens: actual });
    return Math.abs(estimate - actual) / actual;
  };
  const errors = Array.from({ length: 10 }, (_, turn) => errorAt(turn));
  assert.ok(errors[0]! > 0.2, `cold start should be visibly off, got ${errors[0]}`);
  assert.ok(errors[7]! < 0.1, `after eight turns the error should be under 10%, got ${errors[7]}`);
  // Converged means stable, not oscillating: the last three turns stay inside 5%.
  for (const error of errors.slice(7)) assert.ok(error < 0.05, `unsettled: ${error}`);
});

test('the correction converges on a model whose tokeniser is cheaper than the prior', () => {
  const calibration = new TokenCalibration();
  const model = 'openai/gpt-oss-120b';
  const truth = (counts: { latin: number; other: number }) =>
    Math.ceil(counts.other / 3.43 + counts.latin / 4.84);
  const errors = Array.from({ length: 10 }, () => {
    const actual = truth(arabicPassage);
    const estimate = calibration.estimate(arabicPassage, model);
    calibration.observe(model, { characters: arabicPassage, tokens: actual });
    return Math.abs(estimate - actual) / actual;
  });
  assert.ok(errors[8]! < 0.05, `after nine turns the error should be under 5%, got ${errors[8]}`);
});

test('a mixed conversation moves both rates and keeps the estimate near the truth', () => {
  const calibration = new TokenCalibration();
  const model = 'openai/gpt-4o';
  const english = { latin: 1384, other: 0 };
  const truth = (counts: { latin: number; other: number }) =>
    Math.ceil(counts.other / 3.43 + counts.latin / 4.84);
  for (let turn = 0; turn < 12; turn += 1) {
    const counts = turn % 2 === 0 ? arabicPassage : english;
    calibration.observe(model, { characters: counts, tokens: truth(counts) });
  }
  for (const counts of [arabicPassage, english]) {
    const actual = truth(counts);
    const estimate = calibration.estimate(counts, model);
    assert.ok(Math.abs(estimate - actual) / actual < 0.12, `${estimate} against ${actual}`);
  }
});

test('rates stay inside their bounds however wrong one response is', () => {
  const calibration = new TokenCalibration();
  calibration.observe('x/y', { characters: arabicPassage, tokens: 100_000 });
  calibration.observe('x/y', { characters: arabicPassage, tokens: 1 });
  const rates = calibration.ratesFor('x/y');
  assert.ok(rates.other >= 1 / 6 && rates.other <= 1);
  assert.ok(rates.latin >= 1 / 6 && rates.latin <= 1 / 1.5);
});

test('a response with no prompt tokens teaches nothing', () => {
  const calibration = new TokenCalibration();
  calibration.observe('x/y', { characters: arabicPassage, tokens: 0 });
  assert.deepEqual(calibration.ratesFor('x/y'), priorRates);
  assert.equal(calibration.size, 0);
});

test('one model learning does not change another model', () => {
  const calibration = new TokenCalibration();
  calibration.observe('a/b', { characters: arabicPassage, tokens: 971 });
  assert.deepEqual(calibration.ratesFor('c/d'), priorRates);
});

test('characters are counted by script, code points included', () => {
  assert.deepEqual(countCharacters('abc 123'), { latin: 7, other: 0 });
  assert.deepEqual(countCharacters('مرحبا'), { latin: 0, other: 5 });
  assert.deepEqual(countCharacters('ok مرحبا'), { latin: 3, other: 5 });
  // A four-byte emoji is one character here and one token-ish character for the model.
  assert.deepEqual(countCharacters('🙂'), { latin: 0, other: 1 });
  // CJK is not Latin prose: one character is one count, not a quarter of one.
  assert.deepEqual(countCharacters('舊'), { latin: 0, other: 1 });
});

test('a CJK conversation is counted dearer than chars/4 ever counted it', () => {
  // Why this exists: a downstream fixture sized itself against the old constant, and when the
  // count became real the fixture overflowed the window and failed a test that had nothing to do
  // with tokens. Pinning the size here means the next fixture can read what a CJK character costs
  // instead of assuming it is a quarter of a Latin one.
  const counts = countCharacters('舊'.repeat(1_000));
  assert.deepEqual(counts, { latin: 0, other: 1_000 });
  const estimate = tokensFor(counts, priorRates);
  assert.ok(
    estimate > Math.ceil(1_000 / 4) * 2,
    `a CJK character has to cost more than twice what chars/4 charges: got ${estimate}`,
  );
});

test('a whole request adds up its messages and its system prompt', () => {
  const context = {
    messages: [
      { role: 'user' as const, content: [{ type: 'text', text: 'hello' }] },
      { role: 'assistant' as const, content: [{ type: 'text', text: 'مرحبا' }] },
    ],
    systemPrompt: 'be brief',
  };
  const counts = context.messages.reduce(
    (total, message) => {
      const one = messageCharacters(message);
      return { latin: total.latin + one.latin, other: total.other + one.other };
    },
    { latin: 'be brief'.length, other: 0 },
  );
  const estimate = estimateRequestTokens(context, 'any/model', new TokenCalibration());
  assert.equal(estimate, Math.ceil(counts.latin / 4 + counts.other / 1.4));
});
