import assert from 'node:assert/strict';
import { test } from 'node:test';
import appPages from '../src/shared/app-pages.json' with { type: 'json' };
import { settingsSections } from '../src/shared/settings-sections.ts';
import { pagePaths } from '../src/server/access.ts';

const linked = Object.keys(appPages).filter(
  (path) => path === '/settings' || path.startsWith('/settings/'),
);

test('every settings section is a page the app can link to', () => {
  const missing = settingsSections
    .map((section) => section.path)
    .filter((path) => !linked.includes(path));
  assert.deepEqual(missing, [], 'sections missing from app-pages.json');
});

test('every linked settings page is a section', () => {
  const paths = settingsSections.map((section) => section.path);
  assert.deepEqual([...linked].sort(), [...paths].sort());
});

test('every settings page the app can link to is served as a page', () => {
  const missing = linked.filter((path) => !pagePaths.has(path));
  assert.deepEqual(missing, [], 'settings pages missing from the served set');
});

test('every served settings page is one the app can link to', () => {
  const served = [...pagePaths].filter((path) => path.startsWith('/settings')).sort();
  assert.deepEqual(served, [...linked].sort());
});

test('a settings page that no longer exists is not served', () => {
  // /settings/apps was in the hand-written list after the page moved to /apps.
  assert.equal(pagePaths.has('/settings/apps'), false);
});

test('the pages that are not settings are still served', () => {
  for (const path of ['/', '/tasks', '/apps', '/channels', '/usage', '/vault', '/browser']) {
    assert.equal(pagePaths.has(path), true, path);
  }
});
