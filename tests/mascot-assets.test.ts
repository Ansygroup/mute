import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

/**
 * Every file in public/mute earns its place, and the list is the record of why.
 *
 * The rule from docs/dead-design.md: name the candidate, prove nothing draws it, then delete. This
 * is the other half of that rule - once the set is right, a file cannot arrive or linger without a
 * reason written next to it. It is not a style rule; a picture nothing draws is a promise the product
 * breaks.
 */
const DRAWN: Record<string, string> = {
  'ground.png': 'the room, in room.css and the desktop shell',
  'doodle.png': 'the chat surface tiles it',
  'banner-c.png': 'the chat banner, in mute-chat.css',
  'idle.png':
    'the desktop face: settings.mjs preloads it and build-ui.mjs copies it into the shell',
  'plush.png': 'the one face, in the panel, the header, the avatar and the onboarding mark',
  'mark.svg': 'the small mark for headers and signal discs',
  'face-source.png':
    'the character source the plush and the mark come from; nothing draws it, and it is kept on ' +
    'purpose because it is the only original of his character in this repository',
};

test('public/mute holds exactly the files that are drawn, and nothing else', () => {
  const files = readdirSync(join(process.cwd(), 'public', 'mute')).sort();
  const known = Object.keys(DRAWN).sort();
  const unexpected = files.filter((file) => !known.includes(file));
  const missing = known.filter((file) => !files.includes(file));
  assert.deepEqual(unexpected, [], 'a file arrived in public/mute with no reason next to it');
  assert.deepEqual(missing, [], 'a file the app draws is gone from public/mute');
});

test('the face is one file, and every app draws that one', () => {
  const rules = JSON.parse(
    readFileSync(join(process.cwd(), 'src', 'web', 'design', 'mascot-state.json'), 'utf8'),
  ) as { assets: { face: string; mark: string } };
  assert.equal(rules.assets.face, 'plush.png');
  assert.equal(rules.assets.mark, 'mark.svg');
  // No second copy in the repo: the phone and the iOS app copy these two files out of public/mute,
  // and a copy kept beside the design notes is a copy that drifts.
  const phone = readdirSync(join(process.cwd(), 'design', 'phone'));
  assert.ok(!phone.includes('mascot'), 'design/phone/mascot is a second copy of the face again');
  const phoneReadme = readFileSync(join(process.cwd(), 'design', 'phone', 'README.md'), 'utf8');
  assert.match(
    phoneReadme,
    /public\/mute\/plush\.png/,
    'the phone no longer names where the face is',
  );
  assert.match(
    phoneReadme,
    /public\/mute\/mark\.svg/,
    'the phone no longer names where the mark is',
  );
});
