// The brand is the five-bar mark, and the ring it replaced cannot come back by accident.
//
// Every surface that shows the product's mark ships as a file: the favicon, the app icon, the docs
// lockups, the landing mark. Each is a place the old ring could reappear in a copy-paste, and none
// of them is covered by a type or a render test. This walks the shipped files and the components
// that draw the mark, and asserts the artwork's own geometry is what they carry.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// The official artwork's own path data: five rounded bars on a 134x100 box. A rescaled, redrawn or
// re-exported mark would not carry this, which is what makes it worth asserting on.
const markGeometry = 'M67.000,0.000 h0.000 a10.000,10.000';

const marked = [
  'public/favicon.svg',
  'desktop/assets/mute-macos.svg',
  'docs/public/favicon.svg',
  'docs/assets/mute-lockup.svg',
  'docs/assets/mute-lockup-dark.svg',
  'docs/src/assets/mute-light.svg',
  'docs/src/assets/mute-dark.svg',
  'docs/src/assets/landing/mute-mark.svg',
];

const drawn = ['src/web/components/brand.tsx', 'src/web/components/motion.tsx', 'index.html'];

test('every shipped mark is the five-bar artwork', async () => {
  for (const file of [...marked, ...drawn]) {
    const body = await readFile(join(root, file), 'utf8');
    assert.ok(body.includes(markGeometry), `${file} does not carry the five-bar geometry`);
  }
});

test('no brand file draws the ring the mark replaced', async () => {
  for (const file of marked) {
    const body = await readFile(join(root, file), 'utf8');
    assert.ok(!body.includes('<circle'), `${file} still draws a circle`);
  }
  const brand = await readFile(join(root, 'src/web/components/brand.tsx'), 'utf8');
  assert.ok(!brand.includes('<circle'), 'BrandMark still draws a circle');
  const motion = await readFile(join(root, 'src/web/components/motion.tsx'), 'utf8');
  assert.ok(!motion.includes('ob-glyph-ring'), 'the working glyph still draws the ring');
});

// The screen a person sees when the app could not open draws the mark through the same component,
// not its own artwork. It is the one screen nobody looks at until something has gone wrong, which
// makes it the easiest place for an old logo to survive a rebrand.
test('the setup and error screen draws the mark through the component', async () => {
  const setup = await readFile(join(root, 'src/web/components/setup-progress.tsx'), 'utf8');
  assert.ok(setup.includes("from './motion'"), 'SetupProgress does not take the mark from motion');
  assert.ok(setup.includes('<MuteGlyph'), 'SetupProgress does not draw MuteGlyph');
  assert.ok(!setup.includes('<circle'), 'SetupProgress draws its own circle');
  for (const file of ['desktop/ui/setup.tsx', 'desktop/ui/index.html']) {
    const body = await readFile(join(root, file), 'utf8');
    assert.ok(!body.includes('<circle'), `${file} draws its own circle`);
    assert.ok(!body.includes('<svg'), `${file} draws its own artwork`);
  }
});

test('the icons carry the sizes the platforms ask for', async () => {
  const sizes = async (file: string) => {
    const ico = await readFile(join(root, file));
    const count = ico.readUInt16LE(4);
    return Array.from({ length: count }, (_, index) => ico[6 + index * 16] || 256);
  };
  assert.deepEqual(await sizes('public/favicon.ico'), [16, 32, 48]);
  assert.deepEqual(await sizes('desktop/assets/mute.ico'), [16, 24, 32, 48, 64, 128, 256]);
});

test('the wordmark is still the outline, never a font', async () => {
  const brand = await readFile(join(root, 'src/web/components/brand.tsx'), 'utf8');
  assert.ok(brand.includes('M229.0 0.0V-505.0H233.0L356.0 0.0'), 'the wordmark outline changed');
  const word = brand.slice(brand.indexOf('export function BrandWord'));
  assert.ok(!word.includes('font-family'), 'BrandWord sets a font');
});
