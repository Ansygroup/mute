import assert from 'node:assert/strict';
import test from 'node:test';
import { isExternal, resumePlan } from '../src/shared/resume-plan.ts';

const steps = [
  { id: 'read-source', kind: 'read' as const, done: true },
  { id: 'write-draft', kind: 'write' as const, done: true },
  { id: 'send-message', kind: 'send' as const, done: false },
  { id: 'save-copy', kind: 'write' as const, done: false },
];

test('work resumes at the first step that is not done', () => {
  assert.equal(resumePlan(steps).nextStepId, 'send-message');
});

test('local work resumes without asking again', () => {
  const localOnly = steps.filter((step) => !isExternal(step.kind));
  assert.deepEqual(resumePlan(localOnly), { nextStepId: 'save-copy', needsApproval: [] });
});

test('every pending external step needs approval again', () => {
  assert.deepEqual(resumePlan(steps).needsApproval, ['send-message']);
});

test('an external step that already ran is not approved twice', () => {
  const sent = steps.map((step) => (step.id === 'send-message' ? { ...step, done: true } : step));
  assert.deepEqual(resumePlan(sent), { nextStepId: 'save-copy', needsApproval: [] });
});

test('sending, paying and publishing are the external kinds', () => {
  assert.equal(isExternal('send'), true);
  assert.equal(isExternal('pay'), true);
  assert.equal(isExternal('publish'), true);
  assert.equal(isExternal('read'), false);
  assert.equal(isExternal('write'), false);
});

test('a finished plan has nothing to resume and an empty plan has no step', () => {
  assert.deepEqual(resumePlan(steps.map((step) => ({ ...step, done: true }))), {
    nextStepId: null,
    needsApproval: [],
  });
  assert.deepEqual(resumePlan([]), { nextStepId: null, needsApproval: [] });
});
