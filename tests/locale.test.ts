import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  applyDocumentLocale,
  formattingLocaleFor,
  localeFallbacks,
  pseudoLocalize,
  resolveUiLocale,
} from '../src/shared/locale.ts';
// @ts-expect-error plain .mjs gate script, exercised directly
import { checkCatalogs, parsePo, pseudoLocalize as gatePseudo } from '../scripts/i18n-check.mjs';

test('resolver falls back ar-EG -> ar -> en and never throws', () => {
  assert.deepEqual(localeFallbacks('ar-EG'), ['ar-EG', 'ar', 'en']);
  assert.deepEqual(localeFallbacks('not a locale!!'), ['en']);
  assert.deepEqual(resolveUiLocale(['de-DE', 'fr-FR']), {
    lang: 'fr-FR',
    catalog: 'fr',
    dir: 'ltr',
  });
  assert.deepEqual(resolveUiLocale('xx-YY'), { lang: 'en', catalog: 'en', dir: 'ltr' });
  assert.deepEqual(resolveUiLocale(null), { lang: 'en', catalog: 'en', dir: 'ltr' });
});

test('layout is LTR for every locale, including Arabic', () => {
  const doc = { documentElement: { lang: '', dir: '' } };
  applyDocumentLocale(doc, resolveUiLocale('ar-EG'));
  assert.equal(doc.documentElement.lang, 'ar-EG');
  assert.equal(doc.documentElement.dir, 'ltr');
});

test('formatting locale stops re-wrapping Arabic as English', () => {
  assert.equal(formattingLocaleFor(resolveUiLocale('en'), 'US'), 'en-US');
  assert.equal(formattingLocaleFor(resolveUiLocale('en'), null), 'en-GB');
  assert.ok(formattingLocaleFor(resolveUiLocale('ar-EG')).startsWith('ar'));
});

test('pseudo-locale expands, accents, and preserves placeholders', () => {
  const out = pseudoLocalize('Hello {name}');
  assert.ok(out.includes('{name}'));
  assert.ok(out.length > 'Hello {name}'.length * 1.3);
  assert.equal(out, gatePseudo('Hello {name}'));
});

test('wave-1 catalogs pass the i18n gate against the welcome source', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const manifest = JSON.parse(read('src/web/locales/manifest.json'));
  const load = (locale: string) => parsePo(read(`src/web/locales/${locale}/messages.po`));
  const errors = checkCatalogs({
    source: load('en'),
    locales: Object.fromEntries(
      manifest.locales.filter((l: string) => l !== 'en').map((l: string) => [l, load(l)]),
    ),
    pseudo: load('en-XA'),
    sourceTexts: manifest.sourceFiles.map(read),
  });
  assert.deepEqual(errors, []);
});
