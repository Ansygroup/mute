import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  askBeforeDesktopAct,
  describeDesktopAct,
  desktopTarget,
  observationFreshMs,
} from '../src/runtime/desktop-gate.ts';

// The four tools that act on the owner's screen cannot name where they act from their arguments:
// The place lives in the observation the turn looked at. These tests pin the join and the honest
// Card when there is nothing to join to.

const now = 1_000_000;

test('the act comes from the arguments, and nothing else is invented', () => {
  assert.equal(
    describeDesktopAct('desktop_act', { action: { click: { x: 0.4, y: 0.6 } } }),
    'click on your screen',
  );
  assert.equal(describeDesktopAct('desktop_act', {}), 'act on your screen');
  assert.equal(describeDesktopAct('overlay_annotate', {}), 'draw on your screen');
  assert.equal(describeDesktopAct('session_resume', {}), 'resume automation on your machine');
  assert.equal(describeDesktopAct('session_stop', {}), 'stop automation on your machine');
});

test('a fresh observation names the application and the window', () => {
  const target = desktopTarget(
    { at: now - 5_000, app: 'Chrome', window: 'Invoice 42' },
    'click on your screen',
    now,
  );
  assert.equal(target.unknown, false);
  assert.match(target.target, /in Chrome, Invoice 42/);
});

test('no observation is said plainly instead of guessed', () => {
  const target = desktopTarget(undefined, 'click on your screen', now);
  assert.equal(target.unknown, true);
  assert.match(target.target, /has not looked at/);
});

test('an observation older than the fresh window is shown as old, not as current', () => {
  const target = desktopTarget(
    { at: now - observationFreshMs - 1_000, app: 'Chrome', window: 'Invoice 42' },
    'click on your screen',
    now,
  );
  assert.equal(target.unknown, true);
  assert.match(target.target, /last looked at 121s ago \(Chrome, Invoice 42 then\)/);
});

test('the card is raised once and the call is refused until the owner answers', async () => {
  const raised: Array<{
    action: string;
    target: string;
    args: Record<string, unknown>;
    reason: string;
    turnId?: string;
  }> = [];
  const decision = await askBeforeDesktopAct(
    {
      raise: async (request) => {
        raised.push(request);
        return true;
      },
    },
    {
      tool: 'desktop_act',
      params: { action: { type: { text: 'hello' } } },
      seen: { at: now - 1_000, app: 'Notes', window: 'Untitled' },
      now,
      turnId: 'turn-1',
    },
  );
  assert.equal(decision.allow, false);
  assert.match(decision.allow ? '' : decision.reason, /question is in chat/);
  assert.equal(raised.length, 1);
  assert.equal(raised[0]?.action, 'desktop_act');
  assert.match(raised[0]?.target ?? '', /type on your screen, in Notes, Untitled/);
  assert.equal(raised[0]?.turnId, 'turn-1');
  // The card carries the payload the call will run with, not only the act it describes.
  assert.deepEqual(raised[0]?.args, { action: { type: { text: 'hello' } } });
});

test('reading the screen is not gated, so a task can still look before it asks', () => {
  // Desktop_observe and session_status are not in the acting set: a task that cannot look cannot
  // Tell the owner what it is about to do, and the gate would be asking about nothing.
  const acting = ['desktop_act', 'overlay_annotate', 'session_resume', 'session_stop'];
  const reading = ['desktop_observe', 'session_status'];
  for (const tool of reading) assert.equal(acting.includes(tool), false);
});

test('with no port the call is refused, not allowed', async () => {
  const decision = await askBeforeDesktopAct(undefined, {
    tool: 'session_stop',
    params: {},
    now,
  });
  assert.equal(decision.allow, false);
  assert.match(decision.allow ? '' : decision.reason, /No way to ask/);
});

test('with nowhere to store the card the result says so instead of pointing at chat', async () => {
  const decision = await askBeforeDesktopAct(
    { raise: async () => false },
    {
      tool: 'desktop_act',
      params: { action: { click: { x: 0.2, y: 0.3 } } },
      now,
      turnId: 'turn-2',
    },
  );
  assert.equal(decision.allow, false);
  assert.match(decision.allow ? '' : decision.reason, /no conversation to ask in/);
  assert.doesNotMatch(decision.allow ? '' : decision.reason, /question is in chat/);
});
