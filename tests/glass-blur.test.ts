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

test('the built sheet carries the standard backdrop-filter wherever it carries the prefix', () => {
  const dir = new URL('../dist/web/assets/', import.meta.url);
  if (!existsSync(dir)) return; // no build in this checkout; the source guard above still ran
  const sheets = readdirSync(dir).filter((name) => name.endsWith('.css'));
  for (const name of sheets) {
    const css = readFileSync(new URL(name, dir), 'utf8');
    const prefixed = css.match(/-webkit-backdrop-filter\s*:/g)?.length ?? 0;
    const standard = css.match(/(?<!-webkit-)backdrop-filter\s*:/g)?.length ?? 0;
    assert.equal(
      standard >= prefixed,
      true,
      `${name}: ${prefixed} prefixed backdrop-filter declarations but only ${standard} standard ones`,
    );
  }
});
