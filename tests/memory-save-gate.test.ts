import assert from 'node:assert/strict';
import test from 'node:test';
import {
  askedToRemember,
  memoryFirstInstruction,
  memoryInstruction,
  memoryFirstLine,
  memorySaveCounter,
  memorySaveGate,
  saveTurnTools,
  withheldForSave,
  withoutSaveClaim,
} from '../src/shared/memory-save-gate.ts';

test('a save request with no memory call is refused once with an instruction', () => {
  const verdict = memorySaveGate({
    ownerText: 'احفظ ده في الذاكرة الدائمة عندك: مشروعي اسمه نيلو',
    saved: false,
    failed: false,
    attempts: 0,
  });
  assert.equal(verdict.refuse, true);
  assert.equal(verdict.instruction, memoryInstruction);
  assert.equal(verdict.attempts, 1);
});

test('a second attempt goes through with a note instead of looping', () => {
  const verdict = memorySaveGate({
    ownerText: 'remember this: the project is called Nilo',
    saved: false,
    failed: false,
    attempts: 1,
  });
  assert.equal(verdict.refuse, false);
  assert.match(verdict.note ?? '', /did not complete/);
});

test('the note is in the reply language when the runtime knows it', () => {
  const verdict = memorySaveGate({
    ownerText: 'احفظ ده',
    saved: false,
    failed: false,
    attempts: 1,
    replyLanguage: 'Arabic',
  });
  assert.match(verdict.note ?? '', /[\u0600-\u06FF]/);
});

test('a save that ran is never refused, and a failed save still gets the truth note', () => {
  const saved = memorySaveGate({ ownerText: 'احفظ ده', saved: true, failed: false, attempts: 0 });
  assert.deepEqual(saved, { refuse: false, attempts: 0 });
  const failed = memorySaveGate({ ownerText: 'احفظ ده', saved: false, failed: true, attempts: 0 });
  assert.equal(failed.refuse, true);
});

test('an ordinary message that asks for nothing is untouched', () => {
  assert.equal(askedToRemember('إيه حالة المشروع النهاردة؟'), false);
  assert.equal(askedToRemember('what is the weather in Cairo?'), false);
  assert.deepEqual(
    memorySaveGate({
      ownerText: 'what is the weather in Cairo?',
      saved: false,
      failed: false,
      attempts: 0,
    }),
    { refuse: false, attempts: 0 },
  );
});

test('a claim that the save will happen is removed when it did not', () => {
  assert.equal(withoutSaveClaim('سأحفظ اسم مشروعك والمدينة في الذاكرة الدائمة.'), '');
  assert.equal(
    withoutSaveClaim('I will save that to memory. Your project is Nilo.'),
    'Your project is Nilo.',
  );
  assert.equal(withoutSaveClaim('حفظت الملاحظة.'), '');
});

test('two sends in one turn: the first is refused and the second goes through with the note', () => {
  const counter = memorySaveCounter();
  const first = counter.check({
    ownerText: 'احفظ ده في الذاكرة الدائمة',
    saved: false,
    failed: false,
  });
  assert.equal(first.refuse, true);
  const second = counter.check({
    ownerText: 'احفظ ده في الذاكرة الدائمة',
    saved: false,
    failed: false,
  });
  assert.equal(second.refuse, false);
  assert.ok(second.note);
  assert.equal(counter.attempts, 1);
});

test('a turn where the memory tool ran is never refused, however many sends', () => {
  const counter = memorySaveCounter();
  const verdict = counter.check({ ownerText: 'احفظ ده', saved: true, failed: false });
  assert.equal(verdict.refuse, false);
  assert.equal(counter.attempts, 0);
});

test('a turn that asks for a save carries the save-first line before the model is called', () => {
  const line = memoryFirstInstruction('احفظ ده في الذاكرة: اسم المشروع نيلو');
  assert.equal(line, memoryFirstLine);
  assert.match(line, /memory_learn/);
  assert.match(line, /send_message/);
});

test('an ordinary turn carries no save-first line', () => {
  assert.equal(memoryFirstInstruction('ايه حالة الـCI النهاردة؟'), '');
});

test('a turn that asks for a save is not offered the reply tool', () => {
  assert.deepEqual(withheldForSave(true, false), ['send_message']);
});

test('the reply tool comes back once the save has run', () => {
  assert.deepEqual(withheldForSave(true, true), []);
});

test('an ordinary turn withholds nothing', () => {
  assert.deepEqual(withheldForSave(false, false), []);
});

test('a save turn declares the memory tool from its first call', () => {
  assert.deepEqual(saveTurnTools(true), ['memory']);
});

test('an ordinary turn declares nothing extra', () => {
  assert.deepEqual(saveTurnTools(false), []);
});
