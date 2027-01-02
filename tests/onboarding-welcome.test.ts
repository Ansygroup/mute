import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

/**
 * The first run has to say what the product is for.
 *
 * These are source checks, not renders: the page needs the desktop bridge and a browser, so what is
 * held here is that the three pieces exist in the markup and that the stylesheet still carries the
 * rules they wear. It cannot prove they look right - only a frame can - but it can stop the next
 * tidy-up from deleting the only place a first run says what Mute does, which is exactly what
 * happened once.
 */

const root = process.cwd();
const page = readFileSync(
  join(root, 'src', 'web', 'pages', 'onboarding', 'steps', 'welcome.tsx'),
  'utf8',
);
const styles = readFileSync(
  join(root, 'src', 'web', 'pages', 'onboarding', 'steps', 'welcome.css'),
  'utf8',
);

test('the welcome names the four things Mute is for', () => {
  const surfaces = /const surfaces = \[([\s\S]*?)\];/.exec(page)?.[1] ?? '';
  const names = [...surfaces.matchAll(/name: '([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(names, ['Chat', 'Tasks', 'Schedules', 'Vault'], 'the four are not named');
  const lines = [...surfaces.matchAll(/line: '([^']+)'/g)].map((match) => match[1]);
  assert.equal(lines.length, 4, 'a card with no line is a card that says nothing');
  assert.match(page, /className="ob-welcome-cards"/, 'the cards are not rendered');
});

test('the welcome does not narrate what the face is already drawing', () => {
  // The state line and the name pill were both cut on purpose: the pill repeats the window chrome,
  // and the state line said what the mascot's face says a few hundred pixels away. If either comes
  // back, the screen is repeating itself again and this test says so rather than letting it pass.
  assert.doesNotMatch(page, /ob-welcome-pill/, 'the name pill is back');
  assert.doesNotMatch(
    page,
    /ob-welcome-state|Setting up on this computer/,
    'the state line is back',
  );
});

test('every piece the page renders has a rule in its stylesheet', () => {
  for (const name of ['cards', 'card']) {
    assert.match(page, new RegExp(`ob-welcome-${name}`), `${name} is not in the page`);
    assert.match(styles, new RegExp(`\\.ob-welcome-${name}\\b`), `${name} has no rule`);
  }
});
