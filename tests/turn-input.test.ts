import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyStreamDelta,
  composerKeyAction,
  executableTurn,
  normalizeTurnInput,
  reconcileStreamBuffers,
} from '../src/shared/turn-input.ts';

test('typed text and a voice transcript enter through the same executable contract', () => {
  const typed = normalizeTurnInput({ text: '  Book it\r\nplease  ', source: 'text' });
  const spoken = normalizeTurnInput({ text: 'Book it\nplease', source: 'voice' });
  assert.deepEqual(executableTurn(typed), executableTurn(spoken));
  assert.equal(typed.language, 'auto');
});

test('attachments are references, deduplicated, and can carry an otherwise empty turn', () => {
  assert.deepEqual(
    normalizeTurnInput({ text: '', source: 'text', attachmentIds: [' a ', 'a', 'b'] }),
    { text: '', source: 'text', attachmentIds: ['a', 'b'], language: 'auto' },
  );
  assert.throws(() => normalizeTurnInput({ text: ' ', source: 'text' }));
  assert.throws(() =>
    normalizeTurnInput({ text: 'x', source: 'text', attachmentIds: ['a', 'b'] }, { maxAttachments: 1 }),
  );
});

test('composer keys send, newline, stop, and never send during IME composition', () => {
  assert.equal(composerKeyAction({ key: 'Enter' }), 'send');
  assert.equal(composerKeyAction({ key: 'Enter', shiftKey: true }), 'newline');
  assert.equal(composerKeyAction({ key: 'Escape' }), 'stop');
  assert.equal(composerKeyAction({ key: 'Enter', isComposing: true }), 'none');
});

test('a finished stream stays visible until its durable message is seen', () => {
  let buffers = applyStreamDelta({}, { streamId: 's1', text: 'Hel', seq: 1 });
  buffers = applyStreamDelta(buffers, { streamId: 's1', text: 'lo', seq: 2, done: true });
  assert.equal(buffers.s1?.text, 'Hello');
  assert.deepEqual(reconcileStreamBuffers(buffers, []), buffers);
  assert.deepEqual(reconcileStreamBuffers(buffers, ['s1']), {});
});

test('stale sequenced deltas do not duplicate or rewrite a live reply', () => {
  const first = applyStreamDelta({}, { streamId: 's1', text: 'new', seq: 4 });
  assert.equal(applyStreamDelta(first, { streamId: 's1', text: 'old', seq: 3 }), first);
  assert.equal(applyStreamDelta(first, { streamId: 's1', text: 'again', seq: 4 }), first);
});
