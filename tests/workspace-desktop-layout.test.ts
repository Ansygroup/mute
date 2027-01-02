import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

/* The screen is CSS and JSX, so the rules that were wrong once are checked in the
   files that carry them. Each test names the defect it holds shut. */
const read = (path: string) =>
  readFileSync(new URL(`../src/web/design/${path}`, import.meta.url), 'utf8');

const desktop = read('workspace-desktop.tsx');
const desktopCss = read('workspace-desktop.css');
const chatCss = read('mute-chat.css');

/* The banner is white on white, so its height is the only thing that keeps it from
   taking the first glance away from the window that wants an answer. One value
   decides it, and it is the short one. */
test('the banner height is one value and it ships short', () => {
  assert.match(chatCss, /min-height:\s*var\(--mute-banner-height,\s*126px\)/);
  assert.doesNotMatch(chatCss, /\.mute-head\s*\{[^}]*min-height:\s*\d+px/);
});

/* The chat column and the desk use the same gap, because a screen with two
   spacing scales reads as two screens. */
test('the chat column and the window stack use the same gap', () => {
  const gap = desktop.match(/const GAP = (\d+);/);
  assert.ok(gap, 'the desk has no gap');
  const column = chatCss.match(/\.chat-page \.messages\.messages\s*\{[^}]*padding-top:\s*(\d+)px/);
  assert.ok(column, 'the chat column has no top gap of its own');
  assert.equal(column[1], gap[1]);
});

/* The 116px above the thread was room for the disc that used to stand there. With
   only the empty-state card in the column it is a gap between two cards, and it
   made the card's top sit in the column's fade. */
test('the empty conversation starts one gap under the card above it', () => {
  assert.match(chatCss, /:has\(\.model-setup\)[^{]*\{[^}]*padding-top:\s*0/);
  assert.match(chatCss, /:has\(\.model-setup\)[^{]*\{[^}]*mask-image:\s*none/);
});

/* A window that already has a height reports that height back, so the measuring
   lifts it first. Without this a window keeps whatever room it was given. */
test('a window is measured with its height lifted, then stacked with the gap', () => {
  assert.match(desktop, /node\.style\.height = 'auto'/);
  assert.match(desktop, /node\.offsetHeight/);
  assert.match(desktop, /const pack = \(current: Layout\): Layout =>/);
});

/* A page card said its name and its source twice: once inside the stand-in
   picture, once underneath in a heavier weight. */
test('a page card states its name and its source once', () => {
  const pages = desktop.slice(
    desktop.indexOf('function Pages('),
    desktop.indexOf('function ', desktop.indexOf('function Pages(') + 10),
  );
  assert.match(pages, /mute-desk-page-name/);
  assert.doesNotMatch(pages, /mute-desk-sheet-title|mute-desk-sheet-url/);
  assert.doesNotMatch(pages, /mute-desk-page-live/);
  assert.doesNotMatch(
    desktopCss,
    /\.mute-desk-sheet-title|\.mute-desk-sheet-url|\.mute-desk-page-live/,
  );
});
