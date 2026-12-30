import assert from 'node:assert/strict';
import { test } from 'node:test';
import { irreversibleGate, typedAnswerRefused } from '../src/server/gates.ts';

// The second layer: a call that cannot be undone is asked about because of what it is, not because
// of what the owner said or how sure the model is. It fails closed: a call nobody classified is
// treated as one that cannot be undone.

test('a destructive integration action is irreversible, through the wrapper that carries it', () => {
  assert.equal(irreversibleGate('apps', { tool: 'GMAIL_MESSAGES_DELETE' })?.gate, 'irreversible');
  assert.equal(irreversibleGate('apps', { tool: 'GMAIL_MESSAGES_GET' }), undefined);
});

test('a send is irreversible and a read is not', () => {
  assert.equal(irreversibleGate('apps', { tool: 'GMAIL_SEND_EMAIL' })?.gate, 'irreversible');
  assert.equal(irreversibleGate('apps', { tool: 'GOOGLECALENDAR_EVENTS_LIST' }), undefined);
});

test('a file action is judged by what it does, not by the tool name', () => {
  assert.equal(irreversibleGate('files', { action: 'delete', path: '/a' })?.gate, 'irreversible');
  assert.equal(irreversibleGate('files', { action: 'move', path: '/a' }), undefined);
});

test('a browser step that only looks is not irreversible, and a commit is', () => {
  assert.equal(irreversibleGate('browser', { action: 'snapshot' }), undefined);
  assert.equal(
    irreversibleGate('browser', { action: 'open', url: 'https://example.com' }),
    undefined,
  );
  assert.equal(
    irreversibleGate('browser', { action: 'upload', path: '/a.pdf' })?.gate,
    'irreversible',
  );
  /*
   * A click is left to the browser's own card: the tool checks every committing step it runs, so the
   * floor does not ask a second time - the same rule it already applies to the desktop hand. A click
   * at a point, which nobody labelled, is refused by the tool itself.
   */
  assert.equal(irreversibleGate('browser', { action: 'click', selector: '@e1' }), undefined);
  assert.equal(irreversibleGate('browser', { action: 'click', x: 0.5, y: 0.5 }), undefined);
});

test('Mute talking to its owner, and its own record, are never a risk', () => {
  for (const action of ['send_message', 'ask_user', 'task', 'memory', 'projects', 'mute'])
    assert.equal(irreversibleGate(action, {}), undefined, `${action} must not be a risk`);
});

test('the desktop hand is left to its own card, which already asks every time', () => {
  assert.equal(
    irreversibleGate('computer', { action: { COMPUTER_PRESS: { ref: '@1' } } }),
    undefined,
  );
});

test('a call nobody classified cannot be judged, and says so', () => {
  const hit = irreversibleGate('SOME_NEW_TOOL', {});
  assert.equal(hit?.gate, 'unjudgeable');
  assert.match(hit?.reason ?? '', /not declared reversible/);
});

test('a payment is a risk by name, and a merge is not', () => {
  assert.equal(irreversibleGate('NOD_pay', {})?.gate, 'irreversible');
  // A merge is undone by a revert, so it is the permission layer's business, not this one.
  assert.equal(irreversibleGate('NOD_merge_pull_request', {}), undefined);
});

// The rules page promises that an allow rule runs matching actions without asking. That promise is
// only worth something if the floor leaves Mute's own undoable actions alone.
test('the actions a standing rule is meant to cover are not risks', () => {
  for (const action of [
    // The product calls these by their bare names, not by the NOD_ spelling: personal.manage()
    // takes them that way, and a floor that only knew the prefix would ask on every one.
    'schedule_create',
    'schedule_pause',
    'memory_control',
    'model_select',
    'limits_update',
    'notification_preferences_update',
    'NOD_schedule_create',
    'NOD_schedule_update',
    'NOD_schedule_pause',
    'NOD_limits_update',
    'NOD_notification_preferences_update',
    'NOD_model_select',
    'NOD_memory_save',
    'NOD_vault_allow',
  ])
    assert.equal(irreversibleGate(action, {}), undefined, `${action} must stay coverable`);
});

test("a destructive command is a risk even though its action name is Mute's own", () => {
  assert.equal(
    irreversibleGate('NOD_workspace_command', { command: 'rm -rf ~/Documents' })?.gate,
    'irreversible',
  );
  assert.equal(irreversibleGate('NOD_workspace_command', { command: 'git status' }), undefined);
});

// Rule 2 cannot rot: an action carried inside a wrapper that nobody classified still asks.
test('an unclassified action inside a wrapper still asks', () => {
  assert.equal(irreversibleGate('apps', { tool: 'SOMESERVICE_FROBNICATE' })?.gate, 'unjudgeable');
  assert.equal(irreversibleGate('files', { action: 'frobnicate' })?.gate, 'unjudgeable');
});

// Rule 3, the residual: a top-level name nobody classified asks whatever grant covers the account.
test('a top-level action nobody classified asks', () => {
  const hit = irreversibleGate('ACME_SOMETHING_NEW', {});
  assert.equal(hit?.gate, 'unjudgeable');
  assert.match(hit?.reason ?? '', /not declared reversible/);
});

test('a move to the trash can be undone, so it is not a risk', () => {
  assert.equal(irreversibleGate('apps', { tool: 'GMAIL_MESSAGES_TRASH' }), undefined);
});

test('a browser click is judged by the control it presses, not by the word click', () => {
  assert.equal(irreversibleGate('browser', { action: 'click', control: 'Next' }), undefined);
  assert.equal(
    irreversibleGate('browser', { action: 'click', control: 'Delete this message' })?.gate,
    'irreversible',
  );
});

// A control arrives as an array of {role, name}: the label is what says what the click does.
test('a click is judged by the label recorded on its control, not by the word click', () => {
  const step = (name: string) => ({
    website: 'https://shop.example.test',
    page: 'https://shop.example.test/cart',
    step: 'click',
    control: [{ role: 'button', name }],
    command: { action: 'click', selector: '#synthetic-control' },
  });
  assert.equal(irreversibleGate('NOD_browser', step('Place order'))?.gate, 'irreversible');
  assert.equal(irreversibleGate('NOD_browser', step('Delete this message'))?.gate, 'irreversible');
  assert.equal(irreversibleGate('NOD_browser', step('Pay now'))?.gate, 'irreversible');
  // A gate that fires on every click is one people turn off: a label that names no risk is preparation.
  assert.equal(irreversibleGate('NOD_browser', step('Close')), undefined);
  assert.equal(irreversibleGate('NOD_browser', step('Next')), undefined);
});

test('a script, a keystroke and a dialog are commitments even when nothing else names one', () => {
  assert.equal(
    irreversibleGate('browser', { action: 'evaluate', script: 'document.body' })?.gate,
    'irreversible',
  );
  assert.equal(
    irreversibleGate('browser', { action: 'press', key: 'Enter' })?.gate,
    'irreversible',
  );
  assert.equal(irreversibleGate('browser', { action: 'accept_dialog' })?.gate, 'irreversible');
});

test('a draft is not a send', () => {
  assert.equal(irreversibleGate('apps', { tool: 'GMAIL_CREATE_DRAFT' }), undefined);
});

test('a typed yes is refused only where a card with answers was offered', () => {
  const args = { tool: 'GMAIL_MESSAGES_DELETE' };
  // A card was in front of him: the answer is the button.
  assert.equal(typedAnswerRefused('apps', args, { clicked: false, offered: true }), true);
  assert.equal(typedAnswerRefused('apps', args, { clicked: true, offered: true }), false);
  // A plain question on a text channel has no button: a reply is the only way to say yes, so it is
  // the answer, and refusing it would make the action impossible rather than guarded.
  assert.equal(typedAnswerRefused('apps', args, { clicked: false, offered: false }), false);
  // A call that can be undone is answered however he likes, card or not.
  assert.equal(
    typedAnswerRefused('apps', { tool: 'GMAIL_MESSAGES_GET' }, { clicked: false, offered: true }),
    false,
  );
});
