import assert from 'node:assert/strict';
import test from 'node:test';
import { completeGoal, completeMilestone, createGoal, goalProgress, nextMilestone, stalledGoals } from '../src/shared/goals.ts';
import { dueReminderNow, findDuplicateOpen, pendingReminders, sortByUrgency, urgency, type PlannedCommitment } from '../src/shared/commitment-plan.ts';
import { distanceMeters, formatDistance, rankPlaces, routeTotals } from '../src/shared/maps.ts';
import { decideCommand, devicesWithCapability, registerDevice, type Device } from '../src/shared/devices.ts';
import { HookGate, matchWatches, type HookWatch } from '../src/shared/hooks.ts';
import { planEpisode, publishDecision, qaEpisode } from '../src/shared/podcast.ts';

const H = 3_600_000;

test('goal completes only with evidence and all milestones done', () => {
  let g = createGoal({ id: 'g1', title: 'Ship Mute', milestones: [{ id: 'm1', title: 'Files' }, { id: 'm2', title: 'Design' }] }, 0);
  assert.equal(goalProgress(g).percent, 0);
  assert.equal(nextMilestone(g)?.id, 'm1');
  assert.throws(() => completeGoal(g, 'done', 1), /open milestone/);
  assert.throws(() => completeMilestone(g, 'm1', '  ', 1), /evidence/);
  g = completeMilestone(g, 'm1', 'CI green #1', 10);
  g = completeMilestone(g, 'm2', 'boards approved', 20);
  assert.equal(goalProgress(g).percent, 100);
  g = completeGoal(g, 'released', 30);
  assert.equal(g.status, 'completed');
});

test('goal without milestones has unknown progress; stalled surfaces active only', () => {
  const bare = createGoal({ id: 'g2', title: 'Vague' }, 0);
  assert.equal(goalProgress(bare).percent, null);
  assert.deepEqual(stalledGoals([bare], 10 * H, 5 * H).map((g) => g.id), ['g2']);
  assert.deepEqual(stalledGoals([bare], 4 * H, 5 * H), []);
});

const item = (p: Partial<PlannedCommitment>): PlannedCommitment => ({
  id: 'c1', title: 'Flight', state: 'open', dueAt: 100 * H, goalId: null, remindedAt: [], ...p,
});

test('commitment reminders, urgency, duplicate guard', () => {
  assert.deepEqual(pendingReminders(item({}), 0), [76 * H, 99 * H]);
  assert.equal(dueReminderNow(item({}), 80 * H), true);
  assert.equal(dueReminderNow(item({ remindedAt: [76 * H] }), 80 * H), false);
  assert.equal(urgency(item({}), 101 * H), 'overdue');
  assert.equal(urgency(item({}), 130 * H), 'overdue-critical');
  assert.equal(urgency(item({ state: 'resolved' }), 130 * H), 'none');
  assert.equal(findDuplicateOpen([item({})], { title: ' flight ', dueAt: 100 * H })?.id, 'c1');
  assert.equal(findDuplicateOpen([item({ state: 'resolved' })], { title: 'Flight', dueAt: 100 * H }), null);
  const sorted = sortByUrgency([item({ id: 'a', dueAt: 200 * H }), item({ id: 'b', dueAt: 50 * H })], 100 * H);
  assert.deepEqual(sorted.map((i) => i.id), ['b', 'a']);
});

test('maps distance, ranking keeps unknown open state, route unknown duration', () => {
  const cairo = { lat: 30.0444, lng: 31.2357 };
  const giza = { lat: 29.9792, lng: 31.1342 };
  const d = distanceMeters(cairo, giza);
  assert.ok(d > 10_000 && d < 16_000, `distance ${d}`);
  assert.equal(formatDistance(450), '450 m');
  const ranked = rankPlaces([
    { id: 'closed', name: 'Closed', at: cairo, rating: 5, openNow: false },
    { id: 'unknown', name: 'Unknown', at: giza, rating: null, openNow: null },
    { id: 'near', name: 'Near', at: cairo, rating: null, openNow: true },
  ], cairo);
  assert.deepEqual(ranked.map((p) => p.id), ['near', 'unknown']);
  assert.equal(ranked[1].openNow, null);
  assert.deepEqual(routeTotals([{ toId: 'x', distanceMeters: 100, durationSeconds: null }]),
    { distanceMeters: 100, durationSeconds: null, unknownDurationLegs: 1 });
  assert.throws(() => distanceMeters({ lat: 91, lng: 0 }, cairo), /latitude/);
});

const phone: Device = { id: 'd1', name: 'Phone', kind: 'phone', capabilities: ['notify', 'unlock'], lastSeenAt: 0, paired: true };

test('device gate: sensitive needs bound approval, stale/missing fail closed', () => {
  assert.deepEqual(decideCommand(phone, 'notify', { now: 1000, staleMs: H }), { allowed: true });
  assert.deepEqual(decideCommand(phone, 'unlock', { now: 1000, staleMs: H }), { allowed: false, reason: 'approval-required' });
  assert.deepEqual(decideCommand(phone, 'unlock', { now: 1000, staleMs: H, approved: { deviceId: 'd1', command: 'unlock' } }), { allowed: true });
  assert.deepEqual(decideCommand(phone, 'unlock', { now: 1000, staleMs: H, approved: { deviceId: 'other', command: 'unlock' } }), { allowed: false, reason: 'approval-required' });
  assert.deepEqual(decideCommand(phone, 'wipe', { now: 1000, staleMs: H }), { allowed: false, reason: 'capability-missing' });
  assert.deepEqual(decideCommand(phone, 'notify', { now: 2 * H, staleMs: H }), { allowed: false, reason: 'stale' });
  const devices = registerDevice([], phone);
  assert.throws(() => registerDevice(devices, phone), /duplicate/);
  assert.equal(devicesWithCapability(devices, 'notify', 1000, H).length, 1);
});

test('hooks match, dedupe, and rate-limit', () => {
  const watch: HookWatch = { id: 'w1', eventKind: 'delivery', contains: 'arrived', enabled: true, dedupeWindowMs: H, maxPerHour: 2 };
  assert.equal(matchWatches([watch], { kind: 'delivery', summary: 'Package arrived', at: 0 }).length, 1);
  assert.equal(matchWatches([watch], { kind: 'delivery', summary: 'Shipped', at: 0 }).length, 0);
  assert.equal(matchWatches([watch], { kind: '', summary: 'arrived', at: 0 }).length, 0);
  const gate = new HookGate();
  const ev = (at: number, sourceId: string) => ({ kind: 'delivery', summary: 'arrived', at, sourceId });
  assert.equal(gate.evaluate([watch], ev(0, 'a')).length, 1);
  assert.equal(gate.evaluate([watch], ev(1000, 'a')).length, 0); // duplicate
  assert.equal(gate.evaluate([watch], ev(2000, 'b')).length, 1);
  assert.equal(gate.evaluate([watch], ev(3000, 'c')).length, 0); // rate limit 2/hour
});

test('podcast plan, QA, and publish gate never auto-publishes', () => {
  const plan = planEpisode([
    { speaker: 'Host', text: '## Intro ' + 'word '.repeat(145) },
    { speaker: 'Guest', text: 'word '.repeat(150) },
  ]);
  assert.equal(plan.chapters[0].title.startsWith('Intro'), true);
  assert.ok(plan.totalSeconds >= 110 && plan.totalSeconds <= 125);
  assert.equal(qaEpisode({ loudnessLufs: -16, longestSilenceSeconds: 0.5, fileEvidence: 'ep.mp3 sha' }).pass, true);
  assert.equal(qaEpisode({ loudnessLufs: null, longestSilenceSeconds: null, fileEvidence: null }).pass, false);
  const good = { loudnessLufs: -16, longestSilenceSeconds: 0.5, fileEvidence: 'ep.mp3' };
  assert.equal(publishDecision({ qa: good, aiDisclosure: true, ownerApproved: false }).publish, false);
  assert.equal(publishDecision({ qa: good, aiDisclosure: false, ownerApproved: true }).publish, false);
  assert.equal(publishDecision({ qa: good, aiDisclosure: true, ownerApproved: true }).publish, true);
});
