import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

/**
 * The phone's half of one design.
 *
 * The phone cannot be built here, so what is checked is that the layer it will read is complete and
 * that it cannot disagree with the computer: one face and it is the plush, the tokens carry the
 * colours the rules name, and the precedence and the words come from the one file both apps read.
 */

const design = join(process.cwd(), 'design');
const phone = join(design, 'phone');
const tokens = JSON.parse(readFileSync(join(design, 'tokens.json'), 'utf8'));
const rules = JSON.parse(
  readFileSync(join(process.cwd(), 'src', 'web', 'design', 'mascot-state.json'), 'utf8'),
);
const STATES = ['idle', 'listening', 'speaking', 'working', 'waiting'];

test('the phone draws one face, and it is the computer’s own file', () => {
  assert.equal(rules.assets.face, 'plush.png');
  assert.equal(rules.assets.mark, 'mark.svg');
  for (const name of STATES)
    assert.ok(
      !readdirSync(join(phone)).some((file) => file.startsWith(name)),
      `${name} has a picture of its own, so the state is drawn into the face again`,
    );
  // The face is not copied into this directory: the README names the file the app copies in, so
  // there is one original in the repository rather than two that can drift.
  assert.ok(
    !readdirSync(join(phone)).includes('mascot'),
    'design/phone/mascot is back, and it is a second copy of the face',
  );
  const readme = readFileSync(join(phone, 'README.md'), 'utf8');
  assert.match(readme, /public\/mute\/plush\.png/, 'the phone stopped naming where the face is');
  assert.match(readme, /public\/mute\/mark\.svg/, 'the phone stopped naming where the mark is');
});

test('the tokens carry the colours the rules name, and no second accent', () => {
  assert.equal(tokens.colour.primary, '#1E3A8A', 'the primary is the navy');
  assert.equal(tokens.colour.needsYou, '#ffb055');
  assert.equal(tokens.colour.affirmative, '#8fe3b0');
  assert.equal(tokens.colour.chrome, '#7c5cff');
  assert.deepEqual(
    Object.entries(tokens.colour)
      .filter(([, value]) => value === tokens.colour.chrome)
      .map(([name]) => name),
    ['chrome'],
    'the violet appears under a second name, so a button could take it',
  );
});

test('the precedence and the words are one file, and the panel reads that file', () => {
  assert.deepEqual(rules.precedence, ['listening', 'speaking', 'working', 'waiting', 'idle']);
  assert.deepEqual(Object.keys(rules.words).sort(), [...STATES].sort());
  const panel = readFileSync(join(process.cwd(), 'src/web/components/mascot-panel.tsx'), 'utf8');
  assert.match(
    panel,
    /from '\.\.\/design\/mascot-state\.json'/,
    'the panel stopped reading the shared vocabulary and will drift from the phone',
  );
  assert.ok(
    !/WORDS: Record<MascotState, string> = \{/.test(panel),
    'the words are written twice again',
  );
});
