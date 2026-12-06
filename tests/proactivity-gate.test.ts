import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { evidenceChanged, notificationGate } from '../src/server/proactivity.ts';

// The two decisions that used to live inline in save(): whether a saved matter has moved, and
// Whether that is worth a nudge now. They are pure, so they are pinned here without a database.
// The SQL write path (UNIQUE(owner_id,identity) for matterKey, and the open -> offered ->
// Resolved/dismissed updates) still needs a database test; it is the next step.

const gate = (over: Partial<Parameters<typeof notificationGate>[0]> = {}) => ({
  delivery: 'offer' as const,
  evidence: 'strong' as const,
  impact: 'medium' as const,
  alreadyShown: false,
  changed: false,
  snoozed: false,
  snoozeEnded: false,
  deadline: null,
  deliveryAt: 1_000,
  now: 2_000,
  ...over,
});

describe('notificationGate', () => {
  test('a new strong offer notifies now', () => {
    assert.equal(notificationGate(gate()), 'notify');
  });

  test('private never nudges, whatever the evidence', () => {
    assert.equal(notificationGate(gate({ delivery: 'private' })), 'none');
    assert.equal(notificationGate(gate({ delivery: 'private', impact: 'high' })), 'none');
  });

  test('uncertain evidence never nudges', () => {
    assert.equal(notificationGate(gate({ evidence: 'uncertain' })), 'none');
    assert.equal(notificationGate(gate({ evidence: 'uncertain', impact: 'high' })), 'none');
  });

  test('low impact never nudges', () => {
    assert.equal(notificationGate(gate({ impact: 'low' })), 'none');
  });

  test('an already shown matter stays quiet unless it changed or a snooze ended', () => {
    assert.equal(notificationGate(gate({ alreadyShown: true })), 'none');
    assert.equal(notificationGate(gate({ alreadyShown: true, changed: true })), 'notify');
    assert.equal(notificationGate(gate({ alreadyShown: true, snoozeEnded: true })), 'notify');
  });

  test('a live snooze keeps every matter quiet', () => {
    assert.equal(notificationGate(gate({ snoozed: true })), 'none');
    assert.equal(notificationGate(gate({ snoozed: true, changed: true, impact: 'high' })), 'none');
  });

  test('inside quiet hours the nudge waits instead of firing', () => {
    assert.equal(notificationGate(gate({ deliveryAt: 3_000 })), 'wait');
  });

  test('a high-impact deadline before the allowed time breaks through', () => {
    assert.equal(
      notificationGate(gate({ deliveryAt: 3_000, impact: 'high', deadline: 2_500 })),
      'notify',
    );
    assert.equal(notificationGate(gate({ deliveryAt: 3_000, deadline: 2_500 })), 'wait');
    assert.equal(notificationGate(gate({ deliveryAt: 3_000, impact: 'high' })), 'wait');
  });

  test('no delivery slot inside the window means no nudge', () => {
    assert.equal(notificationGate(gate({ deliveryAt: null })), 'none');
    assert.equal(notificationGate(gate({ deliveryAt: null, impact: 'high', deadline: 1 })), 'none');
  });

  test('the boundary at the allowed time notifies', () => {
    assert.equal(notificationGate(gate({ deliveryAt: 2_000 })), 'notify');
    assert.equal(notificationGate(gate({ deliveryAt: 2_001 })), 'wait');
  });
});

describe('evidenceChanged', () => {
  const changed = (over: Partial<Parameters<typeof evidenceChanged>[0]> = {}) => ({
    alreadyShown: true,
    previousVersions: 'v1',
    versions: 'v2',
    materialChange: 'condition_changed' as const,
    pendingDelivery: null,
    deadline: null,
    previousDeadline: null,
    ...over,
  });

  test('nothing moves before the first nudge', () => {
    assert.equal(evidenceChanged(changed({ alreadyShown: false })), false);
  });

  test('identical evidence is not a change', () => {
    assert.equal(evidenceChanged(changed({ versions: 'v1' })), false);
  });

  test('a changed condition with new versions is a change', () => {
    assert.equal(evidenceChanged(changed()), true);
  });

  test('materialChange none only counts when that version was already queued', () => {
    assert.equal(evidenceChanged(changed({ materialChange: 'none' })), false);
    assert.equal(evidenceChanged(changed({ materialChange: 'none', pendingDelivery: 'v2' })), true);
  });

  test('deadline_advanced needs a deadline that actually moved earlier', () => {
    assert.equal(
      evidenceChanged(
        changed({ materialChange: 'deadline_advanced', deadline: 5, previousDeadline: 9 }),
      ),
      true,
    );
    assert.equal(
      evidenceChanged(
        changed({ materialChange: 'deadline_advanced', deadline: 9, previousDeadline: 9 }),
      ),
      false,
    );
    assert.equal(
      evidenceChanged(
        changed({ materialChange: 'deadline_advanced', deadline: 9, previousDeadline: 5 }),
      ),
      false,
    );
    assert.equal(
      evidenceChanged(
        changed({ materialChange: 'deadline_advanced', deadline: 5, previousDeadline: null }),
      ),
      false,
    );
  });
});
