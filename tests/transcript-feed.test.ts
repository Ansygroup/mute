import assert from 'node:assert/strict';
import test from 'node:test';

import type { TranscriptLine } from '../src/shared/live-transcription.ts';
import { createTranscriptFeed } from '../src/server/live-transcript-feed.ts';

// The transcriber rewrites the line it is working on: "I will call you at three" becomes "I will
// Call you at 3:30". Feeding both to the translator makes the listener hear the sentence twice, so
// A line is held until it stops being revised.

function line(index: number, text: string): TranscriptLine {
  return { index, startMs: index * 1_000, endMs: index * 1_000 + 900, text };
}

function feedWith(sent: string[], settleMs = 20) {
  return createTranscriptFeed({
    push: (text: string) => {
      sent.push(text);
    },
    settleMs,
  });
}

test('a revised line is pushed once, with the last text the transcriber produced', async () => {
  const sent: string[] = [];
  const feed = feedWith(sent);
  feed.line(line(1, 'I will call you at three'));
  feed.line(line(1, 'I will call you at 3:30'));
  feed.line(line(1, 'I will call you at 3:30 tomorrow'));
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(sent, ['I will call you at 3:30 tomorrow']);
  assert.equal(feed.stats().revised, 2);
});

test('a new line pushes the one before it without waiting for the timer', async () => {
  const sent: string[] = [];
  const feed = feedWith(sent, 10_000);
  feed.line(line(1, 'first'));
  feed.line(line(2, 'second'));
  assert.deepEqual(sent, ['first']);
  feed.flush();
  assert.deepEqual(sent, ['first', 'second']);
});

test('an empty line is not pushed and does not replace the line being held', async () => {
  const sent: string[] = [];
  const feed = feedWith(sent, 10_000);
  feed.line(line(1, 'a real line'));
  feed.line(line(1, '   '));
  feed.flush();
  assert.deepEqual(sent, ['a real line']);
});

test('a line that ends the session is pushed on flush, once', async () => {
  const sent: string[] = [];
  const feed = feedWith(sent, 10_000);
  feed.line(line(1, 'last words'));
  feed.flush();
  feed.flush();
  assert.deepEqual(sent, ['last words']);
});

test('twenty lines with six revisions are spoken twenty times, not twenty-six', async () => {
  const sent: string[] = [];
  const feed = feedWith(sent, 10_000);
  let revisions = 0;
  for (let index = 1; index <= 20; index += 1) {
    feed.line(line(index, `line ${index}`));
    if (index % 3 === 0) {
      revisions += 1;
      feed.line(line(index, `line ${index} revised`));
    }
  }
  feed.flush();
  assert.equal(sent.length, 20);
  assert.equal(feed.stats().revised, revisions);
  assert.equal(sent[2], 'line 3 revised');
});
