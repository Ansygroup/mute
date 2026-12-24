import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { settingsSectionPath, settingsSections } from '../src/shared/settings-sections.ts';

const routes = readFileSync(new URL('../src/frame/routes.ts', import.meta.url), 'utf8');

/*
 * A settings section that exists in the page is a screen, not a promise. The frame's table marks a
 * route `built: false` and the shell draws "Not built yet" for it, which is right for a page nobody
 * has written and wrong for one that is written: Agents, Skills, Connections and About all had
 * their components in the page and "Not built yet" in the shell, because the flag outlived the work.
 */
test('every settings section the page has is a screen in the shell, not a not-built state', () => {
  assert.ok(settingsSections.length > 6, 'the section table was not read');
  for (const section of settingsSections) {
    const at = routes.indexOf(`path: '${section.path}'`);
    assert.ok(at > 0, `${section.path} is a settings section and not a route in the frame`);
    const entry = routes.slice(at, routes.indexOf('},', at));
    assert.ok(
      !/built: false/.test(entry),
      `${section.path} is built and the shell still says it is not`,
    );
  }
});

test('a section the ask names opens that section, and an unknown name opens Settings itself', () => {
  assert.equal(settingsSectionPath('voice'), '/settings/voice');
  assert.equal(settingsSectionPath('general'), '/settings');
  assert.equal(settingsSectionPath('agents'), '/settings/agents');
  assert.equal(settingsSectionPath('nope'), undefined);
  assert.equal(settingsSectionPath(undefined), undefined);
});
