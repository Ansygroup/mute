// A hands-free turn ends on silence and is taken back when the person speaks.

import assert from 'node:assert/strict';
import test from 'node:test';
import { SpeechGate, stepTurn, type TurnState } from '../src/shared/voice-turn.ts';

test('a reply is interrupted the moment the person speaks again', () => {
  const step = stepTurn('speaking', 'speech');
  assert.equal(step.state, 'listening');
  assert.equal(step.interrupted, true);
});

test('the ordinary turn runs listening to thinking to speaking and back', () => {
  let state: TurnState = 'idle';
  const run = (event: Parameters<typeof stepTurn>[1]) => {
    const step = stepTurn(state, event);
    state = step.state;
    assert.equal(step.interrupted, false);
    return state;
  };
  assert.equal(run('start'), 'listening');
  assert.equal(run('silence'), 'thinking');
  assert.equal(run('replyStart'), 'speaking');
  assert.equal(run('replyEnd'), 'listening');
  assert.equal(run('cancel'), 'idle');
});

test('silence while nothing is being said changes nothing', () => {
  assert.equal(stepTurn('idle', 'silence').state, 'idle');
  assert.equal(stepTurn('speaking', 'replyStart').state, 'speaking');
});

test('the gate opens on speech and stays open through a short pause', () => {
  const gate = new SpeechGate({ endSilenceMs: 400, frameMs: 20 });
  assert.equal(gate.push(0.2), null);
  assert.equal(gate.push(0.2), 'start');
  assert.equal(gate.push(0.001), null);
  assert.equal(gate.open, true);
});

test('a long silence ends the turn and a click never starts one', () => {
  const gate = new SpeechGate({ endSilenceMs: 200, frameMs: 20 });
  gate.push(0.2);
  assert.equal(gate.push(0.2), 'start');
  for (let index = 0; index < 9; index += 1) assert.equal(gate.push(0), null);
  assert.equal(gate.push(0), 'end');
  assert.equal(gate.open, false);

  const click = new SpeechGate();
  assert.equal(click.push(0.5), null);
  assert.equal(click.push(0), null);
  assert.equal(click.open, false);
});
