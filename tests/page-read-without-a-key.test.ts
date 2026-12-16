// Measured 2026-12-16, through the app on the free tier: asked to read a page, the reply said the
// Fetch needs a web-access provider key. The free tier declares no tools and one call a turn
// (`src/providers/pi/turn-calls.ts`), so a page the model can only open through a tool is a page
// It cannot read at all. The reading has to happen before the request, the way a PDF's does
// (`src/runtime/document-text.ts`).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { htmlText } from '../src/shared/html-text.ts';
import { pageTexts, urlsIn } from '../src/runtime/page-text.ts';

const fixture = `<!doctype html>
<html><head><title>Mute fixture page</title></head>
<body>
  <nav>Home | Pricing | Sign in</nav>
  <article>
    <h1>Fixture heading</h1>
    <p>The reference code is QX-4417 and the owner asked for it.</p>
    <p>Second paragraph of the fixture.</p>
    <script>window.analytics = 'not page text';</script>
  </article>
  <footer>Copyright 2026 Example</footer>
</body></html>`;

const runtime = readFileSync(new URL('../src/runtime/index.ts', import.meta.url), 'utf8');
const prompt = readFileSync(new URL('../src/runtime/prompt.ts', import.meta.url), 'utf8');

test('the fixture page comes back as its own text, with no key set', async () => {
  const pages = await pageTexts(['https://example.com/article'], async () => ({
    html: fixture,
    finalUrl: 'https://example.com/article',
  }));
  assert.equal(pages.length, 1);
  assert.match(pages[0]?.text ?? '', /QX-4417/);
  assert.match(pages[0]?.text ?? '', /Second paragraph/);
  assert.equal(pages[0]?.title, 'Mute fixture page');
  assert.doesNotMatch(pages[0]?.text ?? '', /Sign in/, 'the navigation is not page text');
  assert.doesNotMatch(pages[0]?.text ?? '', /Copyright 2026/, 'the footer is not page text');
  assert.doesNotMatch(pages[0]?.text ?? '', /window\.analytics/, 'a script is not page text');
});

test('the extractor keeps a sentence that spans inline markup', () => {
  const page = htmlText('<p>The code is <strong>QX-4417</strong> today.</p>');
  assert.match(page.text, /The code is QX-4417 today\./);
});

test('a page that could not be read carries its own refusal, not a key', async () => {
  const pages = await pageTexts(['https://example.com/gone'], async () => {
    throw new Error('The page answered 403.');
  });
  assert.equal(pages[0]?.text, undefined);
  assert.match(pages[0]?.error ?? '', /403/);
});

test('a long page is cut at the budget and says it was cut', async () => {
  const long = `<article>${'<p>line of fixture text</p>'.repeat(2000)}</article>`;
  const pages = await pageTexts(['https://example.com/long'], async () => ({
    html: long,
    finalUrl: 'https://example.com/long',
  }));
  assert.equal(pages[0]?.truncated, true);
  assert.ok((pages[0]?.text ?? '').length <= 8000);
});

test('only a public page URL in the owner message is read, at most two', () => {
  assert.deepEqual(
    urlsIn('read https://example.com/a and https://example.com/b and https://example.com/c'),
    ['https://example.com/a', 'https://example.com/b'],
  );
  assert.deepEqual(urlsIn('look at http://127.0.0.1/admin and https://example.com/ok'), [
    'https://example.com/ok',
  ]);
  assert.deepEqual(urlsIn('no link here'), []);
});

test('a tool-less turn reads the page before the request is built', () => {
  const slice = runtime.slice(
    runtime.indexOf('const pages ='),
    runtime.indexOf('const requestContext'),
  );
  assert.match(slice, /compact/, 'the read is for the keyless tier, where no tool exists');
  assert.match(slice, /pageTexts\(/, 'the turn calls the page reader');
  assert.match(slice, /pages/, 'the result is attached to the request context');
});

test('the request tells the model the page is there and never blames a key for it', () => {
  assert.match(prompt, /pages holds a web page the owner linked/);
  assert.match(prompt, /never say a page needs a provider key/);
});

test('a page that hangs is named as unread instead of spending the turn', async () => {
  const started = Date.now();
  // The deadline is an unref'd timer, so a reader that never answers leaves the loop with nothing
  // To run: this keeps the test alive for as long as the budget it is testing.
  const alive = setInterval(() => {}, 50);
  const pages = await pageTexts(
    ['https://example.com/slow', 'https://example.com/slow2'],
    () => new Promise(() => {}),
    { budgetMs: 300 },
  ).finally(() => clearInterval(alive));
  assert.equal(pages.length, 2);
  assert.match(pages[0]?.error ?? '', /not read/);
  assert.match(pages[1]?.error ?? '', /no time left/);
  assert.ok(
    Date.now() - started < 2_000,
    'the budget, not the host, decides when the turn moves on',
  );
});
