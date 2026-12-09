import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createTranslatorMode,
  readTranslatorMode,
  writeTranslatorMode,
} from '../src/server/translator-mode.ts';

// The mode is a setting the owner turns on before a call, so a bad value must be refused when it is
// Saved rather than discovered in the middle of a conversation. The one that matters most: two sides
// Set to the same language is a mode that translates nothing and looks like a broken microphone.

test('turning the mode on with two different languages is accepted', () => {
  const result = writeTranslatorMode({
    enabled: true,
    ownerLanguage: 'ar-EG',
    clientLanguage: 'en-US',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(readTranslatorMode(result.state), {
    enabled: true,
    ownerLanguage: 'ar-EG',
    clientLanguage: 'en-US',
  });
});

test('turning the mode on with the same language on both sides is refused', () => {
  const result = writeTranslatorMode({
    enabled: true,
    ownerLanguage: 'en',
    clientLanguage: 'en-US',
  });
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.reason, /same language/);
});

test('a language written as a name instead of a tag is refused', () => {
  const result = writeTranslatorMode({
    enabled: true,
    ownerLanguage: 'arabic',
    clientLanguage: 'en',
  });
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.reason, /language tag/);
});

test('turning the mode off keeps the languages for the next call', () => {
  const result = writeTranslatorMode({ enabled: false, ownerLanguage: 'ar', clientLanguage: 'en' });
  assert.equal(result.ok, true);
  assert.deepEqual(readTranslatorMode(result.state), {
    enabled: false,
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
});

test('turning the mode off is accepted even when the two languages are the same', () => {
  const result = writeTranslatorMode({ enabled: false, ownerLanguage: 'ar', clientLanguage: 'ar' });
  assert.equal(result.ok, true);
});

test('an empty or missing state reads as off, in the default pair', () => {
  assert.deepEqual(readTranslatorMode(undefined), {
    enabled: false,
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
  assert.deepEqual(readTranslatorMode(''), {
    enabled: false,
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
});

test('a stored state that no longer makes sense reads as off, not as a broken mode', () => {
  const broken = JSON.stringify({ enabled: true, ownerLanguage: 'en', clientLanguage: 'en' });
  assert.deepEqual(readTranslatorMode(broken), {
    enabled: false,
    ownerLanguage: 'en',
    clientLanguage: 'en',
  });
  assert.deepEqual(readTranslatorMode('{not json'), {
    enabled: false,
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
});

test('the twelve cases a settings form can send are decided, and none is silently accepted', () => {
  const cases = [
    { enabled: true, ownerLanguage: 'ar', clientLanguage: 'en', ok: true },
    { enabled: true, ownerLanguage: 'en', clientLanguage: 'ar', ok: true },
    { enabled: true, ownerLanguage: 'ar-EG', clientLanguage: 'en-GB', ok: true },
    { enabled: true, ownerLanguage: 'ar', clientLanguage: 'ar', ok: false },
    { enabled: true, ownerLanguage: 'en-US', clientLanguage: 'en', ok: false },
    { enabled: true, ownerLanguage: 'arabic', clientLanguage: 'en', ok: false },
    { enabled: true, ownerLanguage: '', clientLanguage: 'en', ok: false },
    { enabled: true, ownerLanguage: 'ar', clientLanguage: '', ok: false },
    { enabled: false, ownerLanguage: 'ar', clientLanguage: 'en', ok: true },
    { enabled: false, ownerLanguage: 'ar', clientLanguage: 'ar', ok: true },
    { enabled: false, ownerLanguage: 'arabic', clientLanguage: 'ar', ok: true },
    { enabled: false, ownerLanguage: '', clientLanguage: '', ok: true },
  ];
  const accepted = cases.filter((entry) => writeTranslatorMode(entry).ok).length;
  for (const entry of cases) {
    assert.equal(writeTranslatorMode(entry).ok, entry.ok, JSON.stringify(entry));
  }
  assert.equal(accepted, 7);
});

test('the stored mode is written once and read back, and a same-language mode is refused', async () => {
  const calls: Array<{ text: string; values?: unknown[] }> = [];
  let row: Record<string, unknown> = {};
  const database = async (text: string, values?: unknown[]) => {
    calls.push({ text, values });
    if (text.startsWith('INSERT')) row = { translator_mode: String(values?.[1]) };
    return { rows: text.startsWith('SELECT') ? [row] : [] };
  };
  const mode = createTranslatorMode(database, 'owner-1');
  assert.deepEqual(await mode.read(), {
    enabled: false,
    ownerLanguage: 'ar',
    clientLanguage: 'en',
  });
  const written = await mode.save({ enabled: true, ownerLanguage: 'ar-EG', clientLanguage: 'en' });
  assert.deepEqual(written, {
    ok: true,
    state: '{"enabled":true,"ownerLanguage":"ar-EG","clientLanguage":"en"}',
  });
  assert.deepEqual(calls.at(-1)?.values, [
    'owner-1',
    '{"enabled":true,"ownerLanguage":"ar-EG","clientLanguage":"en"}',
  ]);
  assert.deepEqual(await mode.read(), {
    enabled: true,
    ownerLanguage: 'ar-EG',
    clientLanguage: 'en',
  });

  const before = calls.length;
  const refused = await mode.save({ enabled: true, ownerLanguage: 'ar', clientLanguage: 'ar-EG' });
  assert.equal(refused.ok, false);
  assert.match((refused as { reason: string }).reason, /same language/);
  assert.equal(calls.length, before, 'a refused mode wrote nothing');
});

test('a stored value that no longer makes sense reads as off', async () => {
  const database = async () => ({
    rows: [{ translator_mode: '{"enabled":true,"ownerLanguage":"ar","clientLanguage":"ar"}' }],
  });
  const mode = createTranslatorMode(database, 'owner-1');
  const read = await mode.read();
  assert.equal(read.enabled, false);
  assert.equal(read.ownerLanguage, 'ar');
});
