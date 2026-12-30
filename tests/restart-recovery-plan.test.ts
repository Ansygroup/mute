import assert from 'node:assert/strict';
import test from 'node:test';
import { restartDecision } from '../src/shared/auto-resume.ts';
import { resumeCall, type CallStatus } from '../src/shared/pending-call.ts';
import type { StepKind } from '../src/shared/resume-plan.ts';

// What a turn left running when the process stopped decides whether it continues by itself.
// A turn that started something outside does not: its result is unknown, so the owner checks it.

const call = (tool: string, kind: StepKind, status: CallStatus) => ({
  call: { tool },
  decision: resumeCall({ id: tool, tool, kind, status }),
});

test('a turn with nothing in flight continues by itself', () => {
  assert.deepEqual(
    restartDecision({ resumedAfterRestart: false, outsideAction: 'none', decisions: [] }),
    { resume: true },
  );
});

test('a turn is never resumed twice for the same interruption', () => {
  assert.deepEqual(
    restartDecision({ resumedAfterRestart: true, outsideAction: 'none', decisions: [] }),
    { resume: false, refusal: 'already-resumed', calls: [] },
  );
});

test('a turn that started an outside action is left for the owner', () => {
  assert.deepEqual(
    restartDecision({ resumedAfterRestart: false, outsideAction: 'unknown', decisions: [] }),
    { resume: false, refusal: 'outside-action', calls: [] },
  );
});

test('a call whose result is unknown stops the resume and names the tool', () => {
  assert.deepEqual(
    restartDecision({
      resumedAfterRestart: false,
      outsideAction: 'none',
      decisions: [call('send_message', 'send', 'started'), call('read', 'read', 'done')],
    }),
    { resume: false, refusal: 'call-in-flight', calls: ['send_message'] },
  );
});

test('a write that started before the stop is not re-run automatically', () => {
  assert.deepEqual(
    restartDecision({
      resumedAfterRestart: false,
      outsideAction: 'none',
      decisions: [call('bash', 'write', 'started')],
    }),
    { resume: false, refusal: 'call-in-flight', calls: ['bash'] },
  );
});

test('calls that finished or never left do not stop the resume', () => {
  assert.deepEqual(
    restartDecision({
      resumedAfterRestart: false,
      outsideAction: 'none',
      decisions: [
        call('read', 'read', 'done'),
        call('read', 'read', 'pending'),
        call('bash', 'write', 'pending'),
        call('send_message', 'send', 'done'),
      ],
    }),
    { resume: true },
  );
});

test('every blocked tool is named, not only the first', () => {
  const decision = restartDecision({
    resumedAfterRestart: false,
    outsideAction: 'none',
    decisions: [call('pay', 'pay', 'started'), call('share_file', 'send', 'started')],
  });
  assert.equal(decision.resume, false);
  assert.deepEqual(decision.resume === false ? decision.calls : [], ['pay', 'share_file']);
});

test('a turn that already answered is not continued, whatever it had in flight', () => {
  assert.deepEqual(
    restartDecision({
      answered: true,
      resumedAfterRestart: false,
      outsideAction: 'none',
      decisions: [],
    }),
    { resume: false, refusal: 'already-answered', calls: [] },
  );
  // The answer went out; a tool whose result is unknown cannot make a second answer right.
  assert.deepEqual(
    restartDecision({
      answered: true,
      resumedAfterRestart: false,
      outsideAction: 'none',
      decisions: [call('send_message', 'send', 'started')],
    }),
    { resume: false, refusal: 'already-answered', calls: [] },
  );
  assert.deepEqual(
    restartDecision({
      answered: true,
      resumedAfterRestart: true,
      outsideAction: 'unknown',
      decisions: [],
    }),
    { resume: false, refusal: 'already-answered', calls: [] },
  );
});
