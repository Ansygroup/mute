import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

/**
 * A failed update has two sentences in it, and they are not the same kind of sentence: the failure
 * is the alarm, and "you can keep using Mute" is the recovery. The design layer gives the recovery
 * its own name so it reads as a note on the room instead of in the alarm's colour, and until now
 * nothing wore that name.
 */
test('the recovery line in a failed update carries its own name', async () => {
  const toast = await readFile(
    new URL('../src/web/components/desktop-update-toast.tsx', import.meta.url),
    'utf8',
  );
  const recovery = /<p className="desktop-update-toast-recovery">You can keep using Mute\.<\/p>/;
  assert.match(toast, recovery, 'the recovery sentence is named');
  assert.match(
    toast,
    /<p role="alert">\{failure\.message\}<\/p>\s*(\{\/\*[\s\S]*?\*\/\}\s*)?<p className="desktop-update-toast-recovery">/,
    'and it is the line directly under the failure, not somewhere else',
  );
});

test('the design layer still has a rule for that name', async () => {
  const room = await readFile(new URL('../src/web/design/room.css', import.meta.url), 'utf8');
  assert.match(
    room,
    /\.desktop-update-toast-content \.desktop-update-toast-recovery\s*\{[^}]*color:/,
    'a class with no rule would be a name with nothing behind it',
  );
});

test('the update toast’s action is the done-green and its second action is not a bordered pill', async () => {
  const css = await readFile(
    new URL('../src/web/components/desktop-update-toast.css', import.meta.url),
    'utf8',
  );
  const rule = /\.desktop-update-toast-actions \.button-primary\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /background:\s*var\(--success\)/);
  const toast = await readFile(
    new URL('../src/web/components/desktop-update-toast.tsx', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(toast, /variant="outline"/, 'an outlined pill is the previous generation');
});
