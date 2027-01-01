import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { ConversationFrame } from '../src/web/components/conversation-frame.tsx';
import { OwnChromeContext } from '../src/web/components/screen-chrome.tsx';
import { Sidebar } from '../src/web/components/sidebar.tsx';
/* The rail reads the desktop bridge off window, so a server render needs the object to exist;
   no bridge on it is the browser case. */
(globalThis as { window?: unknown }).window ??= {};

/**
 * One lockup, not two.
 *
 * The conversation screen's brand line is the only chrome it has when it stands alone, so it
 * must draw there. Inside the frame the shell draws the mark above it, and the same line under
 * the same mark reads as a duplicate rather than as chrome. The screen asks which surface it is
 * on; these two renders are the two answers.
 */
test('the conversation screen draws its brand line when it is the whole surface', () => {
  const markup = renderToStaticMarkup(
    createElement(ConversationFrame, { onSettings: () => {}, children: 'the conversation' }),
  );
  assert.match(markup, /conversation-brand/);
  assert.match(markup, /brand-wordmark/);
  assert.match(markup, /the conversation/);
});

test('it does not draw that line when the frame draws the mark above it', () => {
  const markup = renderToStaticMarkup(
    createElement(
      OwnChromeContext.Provider,
      { value: false },
      createElement(ConversationFrame, { onSettings: () => {}, children: 'the conversation' }),
    ),
  );
  assert.doesNotMatch(markup, /conversation-brand/);
  assert.doesNotMatch(markup, /brand-wordmark/);
  assert.match(markup, /the conversation/);
  assert.match(markup, /conversation-settings/);
});

/**
 * The rail's lockup, the same question one level down.
 *
 * The rail is the whole surface when the app stands alone, so its header carries the mark and
 * the way home. Inside the frame the shell draws the mark 24px above it, and the rail's copy
 * reads as a duplicate. The navigation itself stays either way: the rail is not chrome.
 */
test('the rail draws its lockup when it is the whole surface', () => {
  const markup = renderToStaticMarkup(
    createElement(Sidebar, { path: '/', onToggle: () => {}, onNavigate: () => {} }),
  );
  assert.match(markup, /class="brand"/);
  assert.match(markup, /sidebar-navigation/);
});

test('it does not draw that lockup when the frame draws the mark above it', () => {
  const markup = renderToStaticMarkup(
    createElement(
      OwnChromeContext.Provider,
      { value: false },
      createElement(Sidebar, { path: '/', onToggle: () => {}, onNavigate: () => {} }),
    ),
  );
  assert.doesNotMatch(markup, /class="brand"/);
  assert.match(markup, /sidebar-navigation/);
});
