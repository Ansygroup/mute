import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { Footer } from '../src/web/pages/onboarding/motion.tsx';

/**
 * The way out of a step must not wait on the typing animation.
 *
 * The footer used to disable its skip button until the reveal finished, so a step whose animation
 * never completed left the person with two dead buttons and no reason given.
 */
test('the way out of a step is offered while the step is still being written', () => {
  const markup = renderToStaticMarkup(
    createElement(Footer, {
      show: false,
      onSkip: () => {},
      skipLabel: 'Continue without email',
    }),
  );
  assert.match(markup, /Continue without email/);
  assert.doesNotMatch(markup, /<button[^>]*disabled[^>]*>Continue without email/);
});

test('a busy step still holds the way out, so a request cannot be started twice', () => {
  const markup = renderToStaticMarkup(
    createElement(Footer, {
      show: true,
      busy: true,
      onSkip: () => {},
      skipLabel: 'Continue without email',
    }),
  );
  assert.match(markup, /<button[^>]*disabled[^>]*>Continue without email/);
});
