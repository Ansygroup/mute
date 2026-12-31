import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REASONING_CEILING_FACTOR,
  carriesReasoning,
  untilContent,
} from '../src/server/free-tier/gateway.ts';

/*
 * A stream that reasons and has not written yet is not a dead provider. The deadline used to be
 * absolute from the stream opening, so a thinking model was abandoned at eight seconds, recorded as
 * a failed call, and the owner read the same sentence as a provider that never answered. Reasoning
 * is progress, so it buys another window, up to a ceiling that keeps a stream from never ending.
 */

const reasoning = 'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\n';
const content = 'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n';

/** A stream that hands over `chunks`, one per `gapMs`, then closes. */
function streamOf(chunks: readonly string[], gapMs = 0) {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (gapMs) await new Promise((resolve) => setTimeout(resolve, gapMs));
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(chunks[index++]!));
    },
  });
}

test('reasoning followed by an answer is an answer', async () => {
  const peeked = await untilContent(streamOf([reasoning, content], 20), 200);
  assert.equal(peeked.content, true);
  assert.equal(peeked.reasoningOnly, false);
});

test('a stream that only reasons is named as that, not as a failed provider', async () => {
  // 40 reasoning chunks 20 ms apart: 800 ms of thinking against a 100 ms window and a 400 ms
  // ceiling. It must survive the first window and stop at the ceiling.
  const started = Date.now();
  const peeked = await untilContent(streamOf(Array(40).fill(reasoning), 20), 100);
  const elapsed = Date.now() - started;
  assert.equal(peeked.content, false);
  assert.equal(peeked.reasoningOnly, true, 'thinking is not silence');
  assert.ok(elapsed > 100, `it was abandoned on the first window after ${elapsed}ms`);
  assert.ok(
    elapsed < 100 * REASONING_CEILING_FACTOR + 400,
    `it did not stop at the ceiling: ${elapsed}ms`,
  );
});

test('a stream that says nothing at all still expires on its window', async () => {
  const started = Date.now();
  const peeked = await untilContent(streamOf([]), 100);
  const elapsed = Date.now() - started;
  assert.equal(peeked.content, false);
  assert.equal(peeked.reasoningOnly, false, 'silence is not reasoning');
  assert.ok(elapsed < 400, `a silent stream waited ${elapsed}ms`);
});

test('only a reasoning field counts as reasoning', () => {
  assert.equal(carriesReasoning(reasoning), true);
  assert.equal(carriesReasoning('data: {"choices":[{"delta":{"reasoning":"hmm"}}]}\n\n'), true);
  assert.equal(carriesReasoning(content), false);
  assert.equal(carriesReasoning('data: {"choices":[{"delta":{"content":""}}]}\n\n'), false);
  assert.equal(carriesReasoning('data: [DONE]\n\n'), false);
});

test('the ceiling is the caller’s, so reasoning cannot outlive the request budget', async () => {
  // 200 ms of thinking against a 100 ms window: the caller's 150 ms ceiling stops it well before
  // the default four windows would, which is what keeps the chain inside the request budget.
  const started = Date.now();
  const peeked = await untilContent(streamOf(Array(40).fill(reasoning), 20), 100, 150);
  const elapsed = Date.now() - started;
  assert.equal(peeked.reasoningOnly, true);
  assert.ok(elapsed < 300, `the caller's ceiling was not used: ${elapsed}ms`);
});
