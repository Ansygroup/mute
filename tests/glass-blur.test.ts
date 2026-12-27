import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

/*
 * The room's glass depends on backdrop-filter, and it can be lost without a single source file
 * looking wrong. Writing both the prefixed and the unprefixed declaration made the minifier keep
 * only the prefixed one, and this Chromium does not treat `-webkit-backdrop-filter` as an alias, so
 * every card computed `backdrop-filter: none` while the source read correctly. Nobody saw it for a
 * night because the frames simply looked like flat panels.
 *
 * Two guards, because there are two places it can break: the source must declare the standard
 * property only, and the built sheet must carry the standard property wherever it carries the
 * prefixed one.
 */
const source = readFileSync(new URL('../src/web/design/room.css', import.meta.url), 'utf8');

test('the room declares the standard backdrop-filter and not the prefix', () => {
  assert.equal(
    source.includes('-webkit-backdrop-filter'),
    false,
    'room.css must not write -webkit-backdrop-filter: the minifier keeps only the prefixed one',
  );
  assert.ok(
    source.includes('backdrop-filter: blur('),
    'the room declares its blur through the standard property',
  );
});

test('every built sheet carries the standard backdrop-filter wherever it carries the prefix', () => {
  // Two sheets ship: the app's and the first-run window's own. A rule that keeps only the prefixed
  // declaration is the defect; a count over the whole file can hide it behind another rule's
  // standard one, so the check is per rule.
  const roots = ['../dist/web/assets/', '../dist/desktop-ui/'];
  let checked = 0;
  for (const root of roots) {
    const dir = new URL(root, import.meta.url);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.css'))) {
      const css = readFileSync(new URL(name, dir), 'utf8');
      for (const chunk of css.split('}')) {
        // A declaration, not a mention: Tailwind's .transition utility lists -webkit-backdrop-filter
        // among the properties it transitions, and that is not a blur anyone lost.
        if (!/(?:^|;)\s*-webkit-backdrop-filter\s*:/.test(chunk)) continue;
        checked += 1;
        assert.ok(
          /(?:^|;)\s*backdrop-filter\s*:/.test(chunk),
          `${root}${name}: a rule declares -webkit-backdrop-filter with no standard backdrop-filter beside it: ${chunk.trim().slice(-120)}`,
        );
      }
    }
  }
  // Guard the guard: if the build is absent this test would pass by doing nothing.
  if (existsSync(new URL('../dist/web/assets/', import.meta.url))) {
    assert.ok(checked > 0, 'the built sheets were found but no rule carried the prefix');
  }
});
