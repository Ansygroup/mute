import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WidenRequestCard } from '../src/web/components/widen-request.tsx';
import type { WidenRequestRecord } from '../src/shared/widen-requests.ts';

/**
 * The card as a person meets it.
 *
 * These render the component the owner presses, because the wiring tests cannot tell a card that
 * renders from a card that returns null: the first version of this component read its payload off
 * the hook instead of off the snapshot, rendered nothing in every state, and passed every other test
 * in this patch.
 */

const now = Date.now();

function record(over: Partial<WidenRequestRecord> = {}): WidenRequestRecord {
  return {
    id: '8f0f5d2e-0000-4000-8000-000000000000',
    section: 'rules',
    reason: 'I would add a rule so I stop asking you before every git status.',
    askedAt: new Date(now - 60_000).toISOString(),
    askedBy: 'turn-42',
    status: 'pending',
    decidedAt: null,
    decidedBy: null,
    closedAt: null,
    expiresAt: new Date(now + 24 * 60 * 60_000).toISOString(),
    ...over,
  };
}

const buttons = (html: string) => html.match(/<button/g) ?? [];

test('a pending ask renders, says what becomes possible, and offers both answers', () => {
  const html = renderToStaticMarkup(createElement(WidenRequestCard, { request: record() }));
  assert.ok(html.length > 0, 'the card rendered nothing');
  assert.match(html, /Mute asked to change Rules/);
  assert.match(html, /I would add a rule so I stop asking you before every git status\./);
  // The consequence, not the section name, is on the card and is set apart from the quiet hints.
  assert.match(html, /Mute could write its own standing rules/);
  assert.match(html, /class="widen-request-consequence"/);
  assert.match(html, /Only Rules opens, for 30 minutes/);
  // It is a card with a surface, and the heading comes before the consequence so the eye reads who
  // is asking before what it would change.
  assert.match(html, /class="widen-request-card"/);
  assert.match(html, /<h3 class="widen-request-heading">Mute asked to change Rules<\/h3>/);
  assert.ok(
    html.indexOf('widen-request-heading') < html.indexOf('widen-request-consequence'),
    'the heading does not come before the consequence',
  );
  assert.equal(buttons(html).length, 2);
  assert.match(html, /Approve rules for 30 minutes/);
  assert.match(html, /Decline, keep rules closed/);
});

test('approving is not the only button with presence, and declining is not a link', () => {
  const html = renderToStaticMarkup(createElement(WidenRequestCard, { request: record() }));
  // Both answers are real buttons of the same size; they differ in colour, not in weight.
  assert.match(html, /button-primary/);
  assert.match(html, /button-outline/);
  assert.doesNotMatch(html, /button-ghost/);
  assert.equal((html.match(/button-sm/g) ?? []).length, 2);
});

test('an approved ask says when it ends and can be closed early', () => {
  const html = renderToStaticMarkup(
    createElement(WidenRequestCard, {
      request: record({ status: 'approved', decidedAt: new Date(now - 60_000).toISOString() }),
    }),
  );
  assert.match(html, /class="widen-request-card"/);
  assert.match(html, /Rules is open to Mute/);
  assert.match(html, /You approved this at \d/);
  assert.match(html, /so Mute can change Rules until/);
  // The end time appears once. The line under it says the widening ends on its own, which is the
  // reassurance worth having; repeating the same clock time in that line read as machine output.
  const ends = /so Mute can change Rules until ([^.]+)\./.exec(html)?.[1];
  assert.ok(ends, 'the card does not say when the widening ends');
  assert.equal(html.split(ends).length - 1, 1, 'the end time is on the card more than once');
  assert.match(html, /It closes by itself, even if you do nothing\./);
  assert.match(html, /Close it now/);
  assert.doesNotMatch(html, /Approve rules/);
});

test('a declined ask stays closed and offers no way to approve it', () => {
  const html = renderToStaticMarkup(
    createElement(WidenRequestCard, {
      request: record({ status: 'declined', decidedAt: new Date(now - 60_000).toISOString() }),
    }),
  );
  assert.match(html, /You declined this at \d/);
  assert.match(html, /Rules stays closed/);
  assert.match(html, /Mute cannot ask again before/);
  assert.equal(buttons(html).length, 0);
});

test('an ask nobody answered says it lapsed, and nothing was widened', () => {
  const html = renderToStaticMarkup(
    createElement(WidenRequestCard, {
      request: record({ expiresAt: new Date(now - 60_000).toISOString() }),
    }),
  );
  assert.match(html, /nobody answered/);
  assert.match(html, /nothing was widened/);
  assert.equal(buttons(html).length, 0);
});
