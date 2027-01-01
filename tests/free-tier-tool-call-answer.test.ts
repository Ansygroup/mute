// A model that answers by calling a tool has answered.
//
// Until this, the gateway counted only `content` as an answer, so a tool-first reply was read as a
// silent provider: the buffered call was thrown away, the chain moved, and the owner read that every
// provider was busy. Mute sends its compact tool declarations with the local turn
// (`docs/src/content/docs/connect/local-models.mdx`), so on a model that acts instead of talking this
// was the first reply of the first turn.
//
// Measured 2027-01-01 on a clean Windows install of 0.10.30: four calls to the bundled model in the
// first turn, every one recorded "stream with no content: reasoning only", while the same model
// answered a short prompt two minutes later.

import assert from 'node:assert/strict';
import test from 'node:test';
import { carriesContent, firstContent } from '../src/server/free-tier/gateway.ts';

const chunk = (delta: Record<string, unknown>) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;

test('a streamed tool call is an answer', () => {
  const stream = chunk({
    tool_calls: [
      {
        index: 0,
        id: 'call_1',
        type: 'function',
        function: { name: 'send_message', arguments: '' },
      },
    ],
  });
  assert.equal(carriesContent(stream), true);
});

test('a tool call carried whole in a message is an answer', () => {
  const body = `data: ${JSON.stringify({
    choices: [
      {
        index: 0,
        message: {
          content: null,
          tool_calls: [
            { id: 'call_1', type: 'function', function: { name: 'open_app', arguments: '{}' } },
          ],
        },
      },
    ],
  })}\n\n`;
  assert.equal(carriesContent(body), true);
});

test('an empty tool_calls array is still nothing', () => {
  assert.equal(carriesContent(chunk({ content: null, tool_calls: [] })), false);
});

test('text still counts, and silence still does not', () => {
  assert.equal(carriesContent(chunk({ content: 'Hello' })), true);
  assert.equal(carriesContent(chunk({ content: '' })), false);
  assert.equal(carriesContent(chunk({ reasoning_content: 'thinking' })), false);
});

test('a tool call carries no reply text, so nothing reads an error out of it', () => {
  // firstContent is what the error-reply guard reads. A call must not look like an error message.
  assert.equal(firstContent(chunk({ tool_calls: [{ index: 0 }] })), '');
});
