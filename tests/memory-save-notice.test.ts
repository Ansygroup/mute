import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MemorySaveNotice,
  memorySaveNoticeHref,
  memorySaveNoticeText,
} from '../src/web/components/memory-save-notice.tsx';

test('memory save notice: says where to fix it when a note cannot be saved', () => {
  const html = renderToStaticMarkup(createElement(MemorySaveNotice, { canSave: false }));
  assert.match(html, new RegExp(memorySaveNoticeText.replaceAll('.', '\\.')));
  assert.match(html, new RegExp(`href="${memorySaveNoticeHref}"`));
});

test('memory save notice: says nothing while saving works', () => {
  const html = renderToStaticMarkup(createElement(MemorySaveNotice, { canSave: true }));
  assert.equal(html, '');
});
