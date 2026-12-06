import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWordmarkFont, wordmark, wordmarkMaxLength } from '../src/shared/wordmark.ts';

test('wordmark: the name becomes outlines, never text', async () => {
  const mark = await wordmark('Mute');
  assert.match(mark.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(mark.svg, /<path fill="#111111" d="M/);
  assert.equal(mark.svg.includes('<text'), false);
  assert.equal(mark.svg.includes('>Mute<'), false);
});

test('wordmark: the box comes from the glyph metrics', async () => {
  const small = await wordmark('Mute', { size: 48, padding: 0 });
  const large = await wordmark('Mute', { size: 96, padding: 0 });
  assert.ok(large.width > small.width * 1.9 && large.width < small.width * 2.1);
  assert.ok(large.height > small.height * 1.9 && large.height < small.height * 2.1);
  assert.equal(small.width, Math.round(small.width * 100) / 100);
  assert.match(small.svg, new RegExp(`viewBox="0 0 ${small.width} ${small.height}"`));
});

test('wordmark: tracking widens the mark and padding grows the box', async () => {
  const tight = await wordmark('Mute', { tracking: 0 });
  const loose = await wordmark('Mute', { tracking: 0.05 });
  assert.ok(loose.width > tight.width);
  const padded = await wordmark('Mute', { padding: 24 });
  const bare = await wordmark('Mute', { padding: 0 });
  assert.equal(padded.width, Math.round((bare.width + 48) * 100) / 100);
});

test('wordmark: a fill outside the palette falls back instead of reaching the file', async () => {
  const injected = await wordmark('Mute', { fill: '"><script>alert(1)</script>' });
  assert.equal(injected.svg.includes('<script'), false);
  assert.match(injected.svg, /<path fill="#111111"/);
  const chosen = await wordmark('Mute', { fill: '#0f62fe' });
  assert.match(chosen.svg, /<path fill="#0f62fe"/);
});

test('wordmark: refuses an empty or oversized name', async () => {
  await assert.rejects(() => wordmark('   '), /needs a name/);
  await assert.rejects(() => wordmark('M'.repeat(wordmarkMaxLength + 1)), /at most/);
  await assert.rejects(() => wordmark('Mute', { size: 0 }), /positive/);
});

test('wordmark: the same name twice gives the same file', async () => {
  const first = await wordmark('Mute');
  const second = await wordmark('Mute');
  assert.equal(first.svg, second.svg);
  const font = await loadWordmarkFont();
  assert.ok(font.unitsPerEm > 0);
});
