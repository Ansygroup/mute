import assert from 'node:assert/strict';
import test from 'node:test';
import { relayStream } from '../src/server/free-tier/gateway.ts';

const encoder = new TextEncoder();

const streamOf = (chunks: string[], onCancel?: () => void) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
    cancel() {
      onCancel?.();
    },
  });

const collect = async (lines: AsyncIterable<Buffer>) => {
  let out = '';
  for await (const line of lines) out += line.toString('utf8');
  return out;
};

const contentLine = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`;

const contentsOf = (out: string) =>
  out
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter((payload) => payload && payload !== '[DONE]')
    .flatMap((payload) => {
      try {
        const parsed = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string } }> };
        return [parsed.choices?.[0]?.delta?.content ?? ''];
      } catch {
        return [];
      }
    })
    .join('');

test('a line that does not parse as JSON reaches the caller unchanged', async () => {
  const keepAlive = ': keep-alive\n\n';
  const broken = 'data: {broken\n\n';
  const out = await collect(
    relayStream(streamOf([keepAlive, broken, contentLine('hello there')]), 'pm-1', 'free-tier'),
  );
  assert.ok(out.includes(keepAlive), 'a comment line passes through byte for byte');
  assert.ok(out.includes(broken), 'a data line that is not JSON passes through byte for byte');
  assert.equal(contentsOf(out), 'hello there', 'the readable chunk is still served');
});

test('a tool call split across two chunks arrives intact', async () => {
  const first =
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read","arguments":"{\\"pa"}}]}}]}\n\n';
  const second =
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\\":\\"a.txt\\"}"}}]}}]}\n\n';
  const out = await collect(relayStream(streamOf([first, second]), 'pm-1', 'free-tier'));
  assert.ok(out.includes(first), 'the first half arrives unchanged');
  assert.ok(out.includes(second), 'the second half arrives unchanged');
});

test('the held tail is released at the end of a stream that ends mid-message', async () => {
  const out = await collect(relayStream(streamOf([contentLine('abc')]), 'pm-1', 'free-tier'));
  assert.equal(contentsOf(out), 'abc', 'nothing is lost when the stream stops without [DONE]');
});

test('text held back is released once the stream passes 64 characters', async () => {
  const first = 'a'.repeat(50);
  const second = 'b'.repeat(50);
  const out = await collect(
    relayStream(streamOf([contentLine(first), contentLine(second)]), 'pm-1', 'free-tier'),
  );
  assert.equal(contentsOf(out), first + second, 'the whole answer arrives, in order');
  const parts = contentsOf(out);
  assert.equal(parts.slice(0, 36), 'a'.repeat(36), 'the first 36 characters go on the second line');
});

test('a caller that stops reading cancels the upstream stream', async () => {
  let cancelled = false;
  const lines = relayStream(
    streamOf([contentLine('a'.repeat(50)), contentLine('b'.repeat(50))], () => {
      cancelled = true;
    }),
    'pm-1',
    'free-tier',
  )[Symbol.asyncIterator]();
  await lines.next();
  await lines.return?.(undefined);
  assert.equal(cancelled, true, 'the upstream connection is released, not left open');
});

test('the scrub rewrites the assistant text and leaves other fields alone', async () => {
  const line = `data: ${JSON.stringify({
    model: 'prov-x',
    choices: [{ index: 0, delta: { content: 'hello from prov-x today' }, finish_reason: null }],
  })}\n\n`;
  const out = await collect(relayStream(streamOf([line]), 'pm-1', 'free-tier', ['prov-x']));
  assert.equal(contentsOf(out).includes('prov-x'), false, 'the provider name is scrubbed');
  assert.equal(contentsOf(out), 'hello from free-tier today');
  const model = (JSON.parse(out.split('\n')[0]!.slice(5)) as { model?: string }).model;
  assert.equal(model, 'prov-x', 'another field is not rewritten: that would be a separate finding');
});
