import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'node:test';
import { Footer } from '../src/web/pages/onboarding/motion.tsx';

/**
 * `disabled` as an attribute, not as a word.
 *
 * The button's class list carries `disabled:opacity-[0.45]`, so a plain substring match reads
 * the variant name as a disabled attribute and fails a button that is not disabled. The
 * attribute is always followed by whitespace, `=` or the end of the tag; the class name is
 * followed by `:`.
 */
const disabledButton = /<button[^>]*\sdisabled(?=[\s=>])[^>]*>Continue without email/;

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
  assert.doesNotMatch(markup, disabledButton);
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
  assert.match(markup, disabledButton);
});
