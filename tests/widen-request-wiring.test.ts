import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/**
 * Where the request-and-approve path is wired.
 *
 * These read the files rather than the running app, because the parts that matter are places a unit
 * test cannot reach: a card that is not rendered in a section, a tool action that is not offered, and
 * a gate that never asks the store are each a feature that exists in one file and nowhere else.
 */

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the approval card is inside each of the three refused surfaces', () => {
  const page = read('src/web/design/settings-panel.tsx');
  // The panel renders one section at a time, so the card is drawn for the section it belongs to
  // rather than written out three times. The three surfaces are named in that condition, and the
  // card takes the section it is drawn for.
  const gate = /section\.id === 'rules'[\s\S]*?privacy'\s*\?/.exec(page)?.[0] ?? '';
  assert.ok(gate, 'the condition that decides which surfaces carry the card was not found');
  for (const section of ['rules', 'computer', 'privacy'])
    assert.match(gate, new RegExp(`section\\.id === '${section}'`), section);
  assert.match(page, /<WidenRequest section=\{section\.id\} \/>/);
  // The marker in the rail is how the owner finds an ask without being told where it is, and it is
  // its own mark rather than the unsaved-changes dot.
  assert.match(page, /className="mute-settings-ask"/);
  assert.match(page, /aria-label="Mute asked to change this"/);
  const css = read('src/web/design/settings-panel.css');
  assert.match(css, /\.mute-settings-ask \{/);
  assert.match(css, /\.mute-settings-dirty \{/);
});

test('the card is a card, not a settings region', () => {
  // `account-region` carries its own padding, a bottom border and a `:first-of-type` rule that zeroes
  // the top padding: with it, the card's border ran straight through its own heading.
  const card = read('src/web/components/widen-request.tsx');
  assert.doesNotMatch(card, /account-region widen-request-card/);
  assert.match(card, /className="widen-request-card"/);
  const css = read('src/web/components/widen-request.css');
  assert.match(css, /\.widen-request-card \{/);
  assert.match(css, /background: var\(--surface-subtle\)/);
  assert.match(css, /\.widen-request-heading \{/);
  // Equal space above the heading and below the buttons: the last child must not add a margin.
  assert.match(css, /\.widen-request-card > :last-child \{/);
  assert.match(css, /margin-bottom: 0;/);
});

test('the card reads its payload off the page snapshot, not off the hook itself', () => {
  // `usePageData` returns the snapshot: the payload is `data`, and reading `requests` off the hook
  // itself is always undefined, which renders no card at all. That shipped once.
  const page = read('src/web/design/settings-panel.tsx');
  assert.match(page, /const \{ data: widen \} = usePageData/);
  assert.match(page, /widen\?\.requests \?\? \[\]/);
  const card = read('src/web/components/widen-request.tsx');
  assert.match(card, /const \{ data, refresh \} = usePageData/);
  assert.match(card, /data\?\.requests\.find/);
});

test('Mute can ask, and can read back what the owner said', () => {
  const tools = read('src/runtime/tools.ts');
  assert.match(tools, /'widen_request'/);
  assert.match(tools, /'widen_status'/);
  const composition = read('src/server/composition.ts');
  assert.match(composition, /widenRequests\.ask\(/);
  assert.match(composition, /action === 'widen_status'/);
});

test('a live widening is read on the way into every driven step', () => {
  const computer = read('src/server/computer-use.ts');
  assert.match(computer, /!selfDriveAllows\(selfSurface\) && !widened\(selfSurface\)/);
  assert.match(computer, /refused && !widened\(refused\)/);
  assert.match(
    computer,
    /!selfDriveAllows\(input\.data\.section\) && !widened\(input\.data\.section\)/,
  );
  // The lease and the predicate that reads it live in one place: the settings page asks the same
  // question the server answers here, and two spellings of it would drift.
  assert.match(
    computer,
    /selfDrivenRecently: \(now = Date\.now\(\)\) => selfDriveDriving\(drivenAt, now\)/,
  );
  assert.match(computer, /drivenAt = Date\.now\(\)/);
  const composition = read('src/server/composition.ts');
  assert.match(composition, /widened: \(section\) => widenRequests\.granted\(section \?\? ''\)/);
  assert.match(composition, /widenRequests\.registerRoutes\(app\)/);
});

test('a decision taken while the driver is in the window is refused, not counted', () => {
  const store = read('src/server/widen-requests.ts');
  assert.match(store, /if \(driving\(\)\)/);
  assert.match(store, /Mute was driving this window moments ago/);
  // The approval is only ever written by the owner's own decision, and only for a pending request.
  assert.match(store, /decided_by='owner'/);
  assert.match(store, /status='pending' AND expires_at>\$4/);
});
