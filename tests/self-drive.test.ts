import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  selfDriveAllows,
  selfDriveDriving,
  selfDriveLeaseMs,
  selfDriveControlRefusal,
  selfDriveRefusal,
  selfDriveRefused,
  selfDriveRefusedControl,
  selfDriveRefusedLabels,
  selfDriveRefusedName,
} from '../src/shared/self-drive.ts';

test('the ordinary settings are the ones Mute may drive', () => {
  for (const section of [
    'agents',
    'skills',
    'general',
    'notifications',
    'models',
    'voice',
    'memory',
    'connections',
    'about',
  ])
    assert.equal(selfDriveAllows(section), true, `${section} is refused`);
});

test('the three permission surfaces are refused, and each says why', () => {
  assert.deepEqual([...selfDriveRefused], ['rules', 'computer', 'privacy']);
  for (const section of selfDriveRefused) {
    assert.equal(selfDriveAllows(section), false, `${section} is allowed`);
    const reason = selfDriveRefusal(section);
    assert.match(reason, /never changes/);
    assert.ok(reason.includes(selfDriveRefusedLabels[section]), `${section} is not named`);
    assert.match(reason, /did not run/);
  }
});

test('a section Mute cannot name is not a section it drives', () => {
  assert.equal(selfDriveAllows(null), false);
  assert.equal(selfDriveAllows(undefined), false);
  assert.equal(selfDriveAllows(''), false);
  assert.match(selfDriveRefusal(null), /only while Settings is open/);
});

test('the list is allow-by-default nowhere: a section nobody named is refused', () => {
  for (const section of ['apps', 'onboarding', 'a-section-added-later', 'MODELS', ' models'])
    assert.equal(selfDriveAllows(section), false, `${section} is allowed`);
  assert.match(selfDriveRefusal('a-section-added-later'), /not a settings section Mute drives/);
});

test('the three surfaces are recognised by the name a driver would click', () => {
  assert.equal(selfDriveRefusedName('Rules'), 'rules');
  assert.equal(selfDriveRefusedName(' Computer use '), 'computer');
  assert.equal(selfDriveRefusedName('Privacy & data'), 'privacy');
  assert.equal(selfDriveRefusedName('Models'), null);
  assert.equal(selfDriveRefusedName('Memory'), null);
});

test('a driven step counts for the lease and not a moment longer', () => {
  const now = 1_000_000;
  assert.equal(selfDriveDriving(0, now), false);
  assert.equal(selfDriveDriving(now - 1, now), true);
  assert.equal(selfDriveDriving(now - selfDriveLeaseMs + 1, now), true);
  assert.equal(selfDriveDriving(now - selfDriveLeaseMs, now), false);
  assert.equal(selfDriveDriving(now - selfDriveLeaseMs - 1, now), false);
});
