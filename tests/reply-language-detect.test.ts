import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectReplyLanguage,
  replyLanguageLine,
  sameLanguageLine,
} from '../src/shared/language.ts';

test('an English question is English', () => {
  assert.equal(detectReplyLanguage('What is the capital of France?'), 'English');
});

test('an Arabic question is Arabic', () => {
  assert.equal(detectReplyLanguage('كم عدد أيام السنة الكبيسة؟'), 'Arabic');
});

test('a message with no letters decides nothing', () => {
  assert.equal(detectReplyLanguage(''), undefined);
  assert.equal(detectReplyLanguage('42 + 7 = ?'), undefined);
  assert.equal(detectReplyLanguage('؟!'), undefined);
});

test('an English message with an Arabic name stays English', () => {
  assert.equal(detectReplyLanguage('Send the invoice to أحمد today please'), 'English');
});

test('a mostly Arabic message with one English word is Arabic', () => {
  assert.equal(detectReplyLanguage('ابعتلي الملف ده please'), 'Arabic');
});

test('Arabic-Indic digits do not make a message Arabic', () => {
  assert.equal(detectReplyLanguage('2026 ١٢ ٣٤'), undefined);
});

test('the instruction names the language in one sentence', () => {
  assert.equal(
    replyLanguageLine('Arabic'),
    "Reply in Arabic because the owner's latest message is in Arabic.",
  );
  assert.equal(
    replyLanguageLine('English'),
    "Reply in English because the owner's latest message is in English.",
  );
});

test('the language line is the last thing in the request', async () => {
  const { firstInstruction } = await import('../src/runtime/prompt.ts');
  type Context = Parameters<typeof firstInstruction>[0];
  const context = {
    prompt: 'What is the capital of France?',
    replyLanguage: 'English',
    history: [],
    attachments: [],
  } as unknown as Context;
  const instruction = firstInstruction(context, false, new Set());
  assert.ok(
    instruction.endsWith("Reply in English because the owner's latest message is in English."),
    instruction.slice(-120),
  );
  const arabic = {
    prompt: 'كم عدد أيام السنة؟',
    replyLanguage: 'Arabic',
    history: [],
    attachments: [],
  } as unknown as Context;
  assert.ok(
    firstInstruction(arabic, false, new Set()).endsWith(
      "Reply in Arabic because the owner's latest message is in Arabic.",
    ),
  );
});

test('other languages are not forced into English', () => {
  assert.equal(detectReplyLanguage('Bonjour, merci de nous envoyer le rapport'), undefined);
  assert.equal(detectReplyLanguage('Привет, покажи мне отчёт за неделю'), undefined);
  assert.equal(detectReplyLanguage('你好，请给我看本周的报告'), undefined);
  assert.equal(detectReplyLanguage('Hola, gracias por enviar el informe'), undefined);
  assert.match(sameLanguageLine(), /same language/);
});
