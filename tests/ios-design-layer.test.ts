import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

/**
 * The iOS half of one design.
 *
 * There is no Swift toolchain on this box, so what can be checked is the thing that would drift: the
 * Swift must read the shared vocabulary rather than carry its own copy of the words or the order,
 * and the panel must use the same numbers as the computer's stylesheet. A second vocabulary written
 * in Swift is how the third app ends up saying something the other two do not.
 */

const root = process.cwd();
const swift = readFileSync(join(root, 'design', 'ios', 'MascotState.swift'), 'utf8');
const panel = readFileSync(join(root, 'design', 'ios', 'MascotPanel.swift'), 'utf8');
const rules = JSON.parse(
  readFileSync(join(root, 'src', 'web', 'design', 'mascot-state.json'), 'utf8'),
) as {
  words: Record<string, string>;
  precedence: string[];
  assets: { face: string; mark: string };
};
const css = readFileSync(join(root, 'src', 'web', 'design', 'mascot-panel.css'), 'utf8');

test('the Swift reads the shared vocabulary instead of writing it again', () => {
  assert.match(swift, /mascot-state/, 'the reader no longer names the shared file');
  for (const word of Object.values(rules.words))
    assert.ok(
      !swift.includes(`"${word}"`),
      `the word "${word}" is written in Swift, so the phone would keep saying it after the file changes`,
    );
  assert.ok(
    !/precedence\s*=\s*\[\.listening/.test(swift),
    'the precedence is hardcoded in Swift, so the order can drift from the JSON',
  );
  assert.match(swift, /for state in precedence/, 'the reader stopped walking the precedence');
});

test('the panel draws the same face with the same numbers as the computer', () => {
  assert.match(panel, /rules\.face/, 'the panel stopped taking the face from the shared file');
  assert.match(panel, /let disc: CGFloat = 96/, 'the disc is no longer 96pt');
  assert.match(
    panel,
    /let inset: CGFloat = 0\.85/,
    'the plush inset no longer matches the 85% rule',
  );
  assert.ok(css.includes('--mute-plush-inset: 85%'), 'the stylesheet moved and Swift did not');
  assert.ok(css.includes('2.86s'), 'the bob period moved in the stylesheet');
  assert.match(panel, /2\.86/, 'the bob period moved in Swift');
  assert.ok(css.includes('1.6s'), 'the pulse period moved in the stylesheet');
  assert.match(panel, /1\.6/, 'the pulse period moved in Swift');
});

test('the panel is a face, not a control, and it stops moving when motion is reduced', () => {
  assert.match(panel, /accessibilityReduceMotion/, 'reduced motion is not honoured');
  assert.ok(!/Button\s*\(/.test(panel), 'a control appeared on a panel that has no action');
  assert.match(panel, /allowsHitTesting\(false\)/, 'the panel can take a tap again');
  assert.equal(rules.assets.face, 'plush.png');
});
