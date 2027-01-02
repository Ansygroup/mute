import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MessageText } from '../src/web/components/message.tsx';

/*
 * Arabic in a thread that is not mirrored.
 *
 * `شيل rtl` can mean "remove the direction" or "remove the mirroring", so nothing here mirrors the
 * app: the bubble side, the header and the columns stay where they are. What has to follow the text
 * is the text's own direction, and that is `dir="auto"` on the message - the browser reads the first
 * strong character and lays the message out in that direction. `text-align: start` then follows
 * whatever direction that produced.
 *
 * A note on what this test can and cannot prove: `start` resolves against the container's
 * `direction`, so without `dir="auto"` it is a no-op, and jsdom does not implement bidi resolution,
 * so no test here can compute the direction. What is pinned is the attribute that makes the browser
 * do it, on both languages, and the `start` that follows it. The resolution itself is the browser's
 * and is checked in a frame, not here.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('a message carries its own direction, in Arabic and in English alike', () => {
  for (const text of ['رمضان كريم، ذكرني بالمكالمة بكرة', 'Remind me about the call tomorrow']) {
    const markup = renderToStaticMarkup(createElement(MessageText, { text }));
    assert.match(markup, /<div class="message-text" dir="auto"/, markup.slice(0, 200));
  }
});

test('the message content aligns to the text direction, not to the left edge', () => {
  const css = readFileSync(join(root, 'src/web/pages/chat.css'), 'utf8');
  const block = css.slice(css.indexOf('.chat-page .message-content {'));
  const body = block.slice(0, block.indexOf('}'));
  assert.match(body, /text-align: start;/, body);
  assert.doesNotMatch(body, /text-align: left;/, body);
});
