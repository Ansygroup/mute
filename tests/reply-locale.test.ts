import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expectedScriptsForLocale,
  requestedLocaleForReplyLanguage,
  verifyReplyLocale,
} from '../src/shared/reply-locale.ts';

// Synthetic drafts only. Arabic is one locale among all; no layout is judged.

test('an Arabic draft matches an Arabic locale, region subtag included', () => {
  assert.equal(verifyReplyLocale('عندك اجتماع اليوم مع فريق التصميم', 'ar').verdict, 'match');
  assert.equal(verifyReplyLocale('تمام، سأذكّرك قبل الموعد بساعة', 'ar-EG').verdict, 'match');
  assert.equal(verifyReplyLocale('تمام', 'ar-SA').verdict, 'match');
});

test('an English draft against an Arabic locale is a mismatch', () => {
  const check = verifyReplyLocale('You have a meeting with the design team today', 'ar-EG');
  assert.equal(check.verdict, 'mismatch');
  assert.equal(check.reason, 'other_dominant');
  assert.deepEqual(check.expectedScripts, ['Arabic']);
});

test('an Arabic draft against an English locale is a mismatch', () => {
  assert.equal(verifyReplyLocale('عندك اجتماع اليوم مع فريق التصميم', 'en-US').verdict, 'mismatch');
});

test('other locales follow the same rule, not an Arabic special case', () => {
  assert.equal(
    verifyReplyLocale('Bonjour, votre réunion est demain matin', 'fr-FR').verdict,
    'match',
  );
  assert.equal(verifyReplyLocale('Ваша встреча завтра утром в офисе', 'en').verdict, 'mismatch');
  assert.equal(verifyReplyLocale('Ваша встреча завтра утром в офисе', 'uk-UA').verdict, 'match');
  assert.equal(verifyReplyLocale('明日の会議は午前十時からです', 'ja-JP').verdict, 'match');
  assert.equal(verifyReplyLocale('내일 회의는 오전 열 시에 시작합니다', 'ko-KR').verdict, 'match');
  assert.equal(verifyReplyLocale('明天的会议上午十点开始', 'zh-Hant').verdict, 'match');
  assert.equal(verifyReplyLocale('הפגישה שלך מחר בבוקר במשרד', 'he-IL').verdict, 'match');
});

test('an explicit script subtag wins over the language default', () => {
  assert.deepEqual(expectedScriptsForLocale('sr-Latn'), ['Latin']);
  assert.deepEqual(expectedScriptsForLocale('az-Arab'), ['Arabic']);
  assert.equal(
    verifyReplyLocale('Sastanak je sutra ujutro u kancelariji', 'sr-Latn').verdict,
    'match',
  );
});

test('short, empty and letter-free drafts are undetermined, never mismatch', () => {
  for (const draft of ['', 'OK', '9:00', '؟!', '42'])
    assert.equal(verifyReplyLocale(draft, 'ar').verdict, 'undetermined', draft);
});

test('code and URLs do not flip the verdict', () => {
  const draft =
    'تمام، شغّل هذا الأمر:\n```sh\nnpm run build -- --production\n```\nhttps://example.com/some/long/english/path';
  assert.equal(verifyReplyLocale(draft, 'ar').verdict, 'match');
});

test('a foreign name inside a matching draft stays a match', () => {
  assert.equal(verifyReplyLocale('اجتماعك مع Omar غدًا في المكتب الرئيسي', 'ar').verdict, 'match');
  assert.equal(
    verifyReplyLocale('Send the invoice to أحمد before the meeting tomorrow', 'en').verdict,
    'match',
  );
});

test('a genuinely mixed draft is undetermined, not a mismatch', () => {
  const draft = 'اجتماع اليوم meeting today اجتماع';
  assert.equal(verifyReplyLocale(draft, 'ar').verdict, 'undetermined');
});

test('an unknown locale is undetermined with its reason named', () => {
  const check = verifyReplyLocale('Some reply text here', 'xx-YY');
  assert.equal(check.verdict, 'undetermined');
  assert.equal(check.reason, 'unknown_locale');
  assert.deepEqual(check.expectedScripts, []);
});

test('the detected reply language maps to the requested locale, unknown fails open', () => {
  assert.equal(requestedLocaleForReplyLanguage('Arabic'), 'ar');
  assert.equal(requestedLocaleForReplyLanguage('English'), 'en');
  assert.equal(requestedLocaleForReplyLanguage(undefined), undefined);
  assert.equal(requestedLocaleForReplyLanguage('French'), undefined);
});

test('same-script locales are not told apart (stated limit)', () => {
  // Persian is Arabic-script and French is Latin-script; script arithmetic
  // cannot separate them from Arabic and English respectively.
  assert.equal(verifyReplyLocale('جلسه فردا صبح در دفتر برگزار می‌شود', 'ar').verdict, 'match');
  assert.equal(
    verifyReplyLocale('Votre réunion est demain matin au bureau', 'en').verdict,
    'match',
  );
});
