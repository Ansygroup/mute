import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalImageProvider } from '../src/shared/image-provider.ts';

test('generates a real local SVG with no egress and no cost', async () => {
  const provider = new LocalImageProvider();
  const [image] = await provider.generate({ prompt: 'calm lime geometry', dataClass: 'public' });
  assert.equal(image.mimeType, 'image/svg+xml');
  assert.ok(image.svg.startsWith('<svg'));
  assert.equal(image.byteLength, new TextEncoder().encode(image.svg).length);
  assert.equal(image.costMinor, 0);
  assert.equal(image.egress, 'none');
  assert.ok(!image.svg.includes('calm lime geometry'), 'prompt text is never rendered into the image');
});

test('same request is deterministic and deduped', async () => {
  const provider = new LocalImageProvider();
  const request = { prompt: 'quiet cards', seed: 42, count: 2, dataClass: 'private' as const };
  const first = await provider.generate(request);
  const second = await provider.generate(request);
  assert.deepEqual(first.map((i) => i.id), second.map((i) => i.id));
  assert.notEqual(first[0].id, first[1].id);
  assert.deepEqual(provider.status(first[0].id), { state: 'ready', image: first[0] });
});

test('prohibited data and bad shapes fail closed', async () => {
  const provider = new LocalImageProvider();
  await assert.rejects(provider.generate({ prompt: 'x', dataClass: 'prohibited' }), /prohibited/);
  await assert.rejects(provider.generate({ prompt: '  ', dataClass: 'public' }), /empty/);
  await assert.rejects(provider.generate({ prompt: 'x', count: 9, dataClass: 'public' }), /count/);
  await assert.rejects(provider.generate({ prompt: 'x', width: 64, dataClass: 'public' }), /width/);
});

test('edit keeps lineage and unknown status is honest', async () => {
  const provider = new LocalImageProvider();
  const [parent] = await provider.generate({ prompt: 'base', seed: 7, dataClass: 'public' });
  const child = await provider.edit(parent.id, 'more lime', 'public');
  assert.equal(child.parentId, parent.id);
  assert.notEqual(child.id, parent.id);
  assert.deepEqual(provider.status('img_missing'), { state: 'unknown', id: 'img_missing' });
  await assert.rejects(provider.edit('img_missing', 'x', 'public'), /unknown parent/);
});

test('aborted generation produces nothing', async () => {
  const provider = new LocalImageProvider();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    provider.generate({ prompt: 'x', dataClass: 'public' }, controller.signal),
    /cancelled/,
  );
});
