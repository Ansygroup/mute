import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const settings = read('../src/web/components/account-settings.tsx');
const app = read('../src/web/app.tsx');

/*
 * A setting can change while the settings page is open: Mute sets it from the chat, or the owner
 * sets it in another window. Every section reads once on mount, so the page used to show the value
 * it opened with, and a spoken change was confirmed by nothing. The page now re-reads when the ask
 * arrives and when the window comes back to the front, and never over unsaved work.
 */
test('the ask tells the settings page to read again, even when it is already open', () => {
  const ask = /openSettingsWhenAsked\(\(path\) => \{[\s\S]*?\}\);/.exec(app)?.[0] ?? '';
  assert.ok(ask, 'the self-open callback was not found');
  assert.match(ask, /mute:settings-refresh/, 'the ask does not tell the page to read again');
});

test('the settings page listens for that signal and for the window coming back', () => {
  assert.match(settings, /addEventListener\('mute:settings-refresh'/);
  assert.match(settings, /addEventListener\('focus'/);
  assert.match(settings, /key=\{reload\}/, 'nothing remounts, so nothing is read again');
});

test('a refresh never runs over unsaved work', () => {
  const refresh = /const refresh = \(\) => \{[\s\S]*?\};/.exec(settings)?.[0] ?? '';
  assert.ok(refresh, 'the refresh handler was not found');
  assert.match(refresh, /busy/, 'a busy page is remounted');
  assert.match(refresh, /draft\.changes\.length/, 'a draft with unsaved changes is thrown away');
});
