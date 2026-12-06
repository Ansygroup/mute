import assert from 'node:assert/strict';
import test from 'node:test';
import { kindOfTool, knownToolKinds } from '../src/shared/call-kind.ts';
import { resumeCall, resumeCallNote } from '../src/shared/pending-call.ts';
import type { StepKind } from '../src/shared/resume-plan.ts';

// The wiring seam: a resumed turn asks about a call that was in flight instead of re-running it.
// A send that started before the turn stopped is the case that matters.
// Running it again is what would reach the owner twice.

const kinds: StepKind[] = ['read', 'write', 'send', 'pay', 'publish'];

test('every registered tool name maps to one kind and an unknown name is treated as external', () => {
  const counts = new Map<StepKind, number>(kinds.map((kind) => [kind, 0]));
  for (const kind of knownToolKinds().values()) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  assert.equal(knownToolKinds().size, 25);
  assert.equal(counts.get('read'), 4);
  assert.equal(counts.get('write'), 14);
  assert.equal(counts.get('send'), 6);
  assert.equal(counts.get('pay'), 1);
  assert.equal(kindOfTool('send_message'), 'send');
  assert.equal(kindOfTool('read_source'), 'read');
  assert.equal(kindOfTool('bash'), 'write');
  assert.equal(kindOfTool('some_future_tool'), 'send');
});

test('a resumed turn asks about an interrupted send', () => {
  const call = {
    id: 'call-1',
    tool: 'send_message',
    kind: 'send' as const,
    status: 'started' as const,
  };
  const decision = resumeCall(call);
  assert.equal(decision.kind, 'ask');
  const note = resumeCallNote([{ call, decision }]);
  assert.ok(note);
  assert.match(note, /send_message/);
  assert.match(note, /Ask the owner whether it went through/);
});

test('a resumed turn stays quiet about a call that already finished or never started', () => {
  const finished = {
    id: 'call-2',
    tool: 'send_message',
    kind: 'send' as const,
    status: 'done' as const,
  };
  const fresh = {
    id: 'call-3',
    tool: 'send_message',
    kind: 'send' as const,
    status: 'pending' as const,
  };
  const note = resumeCallNote([
    { call: finished, decision: resumeCall(finished) },
    { call: fresh, decision: resumeCall(fresh) },
  ]);
  assert.equal(note, undefined);
});

test('a resumed turn refuses to re-run a write that started, and says so', () => {
  const call = { id: 'call-4', tool: 'bash', kind: 'write' as const, status: 'started' as const };
  const decision = resumeCall(call);
  assert.equal(decision.kind, 'refuse');
  const note = resumeCallNote([{ call, decision }]);
  assert.ok(note);
  assert.match(note, /Check what landed/);
});
