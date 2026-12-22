import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import { classificationOf, decideToolCall, isClassified } from '../src/server/autonomy.ts';
import { desktopCalls, desktopHandTools, desktopTools } from '../src/runtime/desktop-tools.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools, toolGuidance } from '../src/runtime/tools.ts';

// Stage one of the desktop hand, last piece: the six tools are declared only when the turn carries
// The hand, and the hand exists only when the owner turned the flag on in server composition.
// Two conditions are proved here rather than promised.
//
// 1. With no hand on the turn, nothing a test can observe changes: the model's tool list is what
// It was, no guidance entry exists, the builder returns nothing, and no call reaches a child.
// 2. With a hand on the turn, the six appear, and each one meets the same gate every other tool
// Meets, with the classification main already carries for it.

const six = [...desktopHandTools];

function turn(hand?: RuntimeContext['desktopHand']): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt: 'click the button on my screen',
    workspacePath: '/workspace/thread',
    attachments: [],
    ...(hand ? { desktopHand: hand } : {}),
  } as unknown as RuntimeContext;
  return {
    context,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async () => ({ delivered: true, presentation: 'none' as const }),
    pause: async () => true,
    confirm: async (result: unknown) => result,
    visited: () => {},
  } as unknown as Turn;
}

const hand = () => ({ call: async () => ({ ok: true }) });

test('with no hand on the turn the six are absent from the tool list, the catalog and the builder', () => {
  const names = muteTools(turn()).map((tool) => tool.name);
  assert.deepEqual(
    names.filter((name) => six.includes(name as never)),
    [],
    'a desktop tool reached the model without a hand',
  );
  for (const name of six)
    assert.equal(toolGuidance(name), undefined, `${name} has a catalog entry`);
  assert.deepEqual(desktopTools(undefined), [], 'the builder returned a tool without a hand');
  assert.equal(desktopCalls.started, 0, 'a call reached a child without a hand');
});

test('with a hand on the turn the six appear, and the rest of the tool list is unchanged', () => {
  const off = muteTools(turn()).map((tool) => tool.name);
  const on = muteTools(turn(hand())).map((tool) => tool.name);
  assert.deepEqual(
    on.filter((name) => six.includes(name as never)).sort(),
    [...six].sort(),
    'the hand did not add exactly the six desktop tools',
  );
  assert.deepEqual(
    on.filter((name) => !six.includes(name as never)),
    off,
    'the hand changed a tool that is not one of the six',
  );
  // Declaring them calls nothing: the child is spawned inside a call, not by building the list.
  assert.equal(desktopCalls.started, 0, 'building the tool list called the hand');
});

test('each desktop tool meets the gate with the classification main carries for it', () => {
  for (const name of six) {
    assert.ok(isClassified(name), `${name} is registered without a classification`);
    const unattended = classificationOf(name) === 'unattended';
    const initiative = decideToolCall({ tool: name, turnKind: 'initiative', target: 'screen' });
    assert.equal(
      initiative.allow,
      unattended,
      `${name} was ${initiative.allow ? 'allowed' : 'refused'} on a turn with nobody in it`,
    );
    if (!initiative.allow) assert.match(initiative.reason, /approv|owner/i, name);
    const interactive = decideToolCall({ tool: name, turnKind: 'interactive', target: 'screen' });
    assert.equal(interactive.allow, true, `${name} was refused with the owner in the turn`);
  }
});
