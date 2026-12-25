import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actionNameVariants,
  actionNamesMatch,
  browserToolName,
  canonicalActionName,
  canonicalToolName,
  isOwnActionName,
  legacyActionName,
  ownActionSuffix,
} from '../src/shared/action-names.ts';
import { hardGates, isKnownRead, isOutboundCommunication } from '../src/server/gates.ts';
import { matchPermissionRule } from '../src/server/permission-rules.ts';
import { approvalTitle, recordedTitle } from '../src/server/action-presentation.ts';
import { validTrustSources } from '../src/server/trust-basis.ts';

test('a legacy stored action name canonicalizes, and only that shape does', () => {
  assert.equal(canonicalActionName('NOD_browser'), 'MUTE_browser');
  assert.equal(canonicalActionName('MUTE_browser'), 'MUTE_browser');
  assert.equal(
    canonicalActionName('NOD_notification_preferences_update'),
    'MUTE_notification_preferences_update',
  );
  // An uppercase suffix is an environment variable, not an action name.
  assert.equal(canonicalActionName('NOD_UNRESTRICTED'), 'NOD_UNRESTRICTED');
  assert.equal(canonicalActionName('GMAIL_SEND_EMAIL'), 'GMAIL_SEND_EMAIL');
  assert.equal(canonicalActionName('schedule_create'), 'schedule_create');
  assert.equal(legacyActionName('MUTE_browser'), 'NOD_browser');
  assert.equal(isOwnActionName('NOD_browser'), true);
  assert.equal(isOwnActionName('MUTE_browser'), true);
  assert.equal(isOwnActionName('GMAIL_SEND_EMAIL'), false);
  assert.equal(ownActionSuffix('NOD_schedule_pause'), 'schedule_pause');
  assert.equal(ownActionSuffix('MUTE_schedule_pause'), 'schedule_pause');
});

test('a lookup covers both spellings a stored row may carry', () => {
  assert.deepEqual(actionNameVariants('MUTE_browser'), ['MUTE_browser', 'NOD_browser']);
  assert.deepEqual(actionNameVariants('NOD_browser'), ['MUTE_browser', 'NOD_browser']);
  assert.deepEqual(actionNameVariants('GMAIL_SEND_EMAIL'), ['GMAIL_SEND_EMAIL']);
  assert.equal(actionNamesMatch('NOD_browser', 'MUTE_browser'), true);
  assert.equal(actionNamesMatch('NOD_browser', 'MUTE_vault_allow'), false);
});

test('the gates classify a legacy name exactly as the canonical one', () => {
  for (const action of ['NOD_voice_call', 'MUTE_voice_call'])
    assert.deepEqual(
      hardGates(action, {}).map((hit) => hit.gate),
      ['money', 'privacy'],
      action,
    );
  for (const action of ['NOD_browser', 'MUTE_browser']) {
    assert.equal(isOutboundCommunication(action, { control: 'Send' }), true, action);
    assert.equal(isKnownRead(action, {}), false, action);
  }
  assert.equal(isKnownRead('NOD_read_source', {}), true);
  assert.equal(isKnownRead('MUTE_read_source', {}), true);
  // An own action in either spelling is not an unclassified vendor action.
  assert.deepEqual(hardGates('NOD_schedule_pause', {}), []);
  assert.deepEqual(hardGates('MUTE_schedule_pause', {}), []);
});

test('a standing rule saved under either spelling matches the other', () => {
  const legacy = [
    { id: 'a', effect: 'ask' as const, action: 'NOD_browser', qualifier: '', note: '' },
  ];
  assert.equal(matchPermissionRule(legacy, 'MUTE_browser', {})?.id, 'a');
  const canonical = [{ ...legacy[0]!, action: 'MUTE_browser' }];
  assert.equal(matchPermissionRule(canonical, 'NOD_browser', {})?.id, 'a');
  // An excluded action stays excluded under its legacy spelling.
  const allow = [{ id: 'b', effect: 'allow' as const, action: 'any', qualifier: '', note: '' }];
  assert.equal(matchPermissionRule(allow, 'NOD_voice_call', {}), undefined);
  assert.equal(matchPermissionRule(allow, 'MUTE_voice_call', {}), undefined);
});

test('titles read a legacy row the same as a canonical one', () => {
  assert.equal(approvalTitle('NOD_browser').title, approvalTitle('MUTE_browser').title);
  assert.equal(recordedTitle('NOD_browser'), 'Browser');
  assert.equal(recordedTitle('MUTE_browser'), 'Browser');
  assert.equal(recordedTitle('NOD_schedule_pause'), recordedTitle('MUTE_schedule_pause'));
});

test('trust sources treat a legacy settings action as settings', () => {
  const words = {
    userMessages: [{ id: 'm1', at: '2026-12-25T00:00:00Z', text: 'pause it' }],
    standingInstruction: 'always pause schedules',
  };
  for (const name of ['NOD_schedule_pause', 'MUTE_schedule_pause']) {
    const sources = validTrustSources({ ...words, action: { name, arguments: {} } });
    assert.ok(!sources.includes('read'), name);
    assert.ok(!sources.includes('standing'), name);
  }
});

test('the browser tool declares the canonical name and accepts the legacy load', () => {
  assert.equal(browserToolName, 'mute_browser');
  assert.equal(canonicalToolName('nod_browser'), 'mute_browser');
  assert.equal(canonicalToolName('mute_browser'), 'mute_browser');
  assert.equal(canonicalToolName('browser'), 'browser');
});
