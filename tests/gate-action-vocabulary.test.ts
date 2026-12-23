import assert from 'node:assert/strict';
import test from 'node:test';
import { isKnownRead, privacyGate } from '../src/server/gates.ts';

type Effect = 'read' | 'outbound';

// Every entry is a decision. `why` marks the ones that are not obvious from the name, so the next
// person changing the verb lists can see what they would be overruling.
const actions: Array<{ name: string; effect: Effect; why?: string }> = [
  { name: 'GMAIL_GET_MESSAGE', effect: 'read', why: 'message names the object of the read' },
  {
    name: 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
    effect: 'read',
    why: 'same object noun; this is the read a Gmail deletion needs to name its target',
  },
  { name: 'GMAIL_FETCH_EMAILS', effect: 'read', why: 'email is the object of the fetch' },
  { name: 'GMAIL_LIST_MESSAGES', effect: 'read' },
  { name: 'GMAIL_LIST_LABELS', effect: 'read' },
  { name: 'GMAIL_GET_PROFILE', effect: 'read' },
  { name: 'GMAIL_GET_DRAFT', effect: 'read' },
  { name: 'GMAIL_SEND_EMAIL', effect: 'outbound' },
  {
    name: 'GMAIL_REPLY_TO_THREAD',
    effect: 'outbound',
    why: 'a reply goes to everyone on the thread',
  },
  {
    name: 'GMAIL_CREATE_EMAIL_DRAFT',
    effect: 'outbound',
    why: 'a draft writes to the mailbox even though nobody receives it yet',
  },
  {
    name: 'GMAIL_DELETE_MESSAGE',
    effect: 'outbound',
    why: 'deletion has no read verb, and the gate refuses anything it cannot call a read',
  },
  { name: 'GMAIL_DELETE_DRAFT', effect: 'outbound', why: 'same as message deletion' },
  { name: 'SLACK_SEND_MESSAGE', effect: 'outbound' },
  { name: 'SLACK_FETCH_CONVERSATION_HISTORY', effect: 'read' },
  {
    name: 'SLACK_DOWNLOAD_SLACK_FILE',
    effect: 'read',
    why: 'the file lands in Mute’s own workspace, not on another host',
  },
  { name: 'GOOGLECALENDAR_EVENTS_GET', effect: 'read' },
  { name: 'GOOGLECALENDAR_EVENTS_LIST', effect: 'read' },
  { name: 'GOOGLECALENDAR_CREATE_EVENT', effect: 'outbound' },
  { name: 'GOOGLECALENDAR_PATCH_EVENT', effect: 'outbound' },
  { name: 'GOOGLECALENDAR_UPDATE_EVENT', effect: 'outbound' },
  { name: 'GOOGLECALENDAR_DELETE_EVENT', effect: 'outbound' },
  {
    name: 'GOOGLEDRIVE_MOVE_FILE',
    effect: 'outbound',
    why: 'a move has no read verb, so the default refuses it',
  },
  {
    name: 'GOOGLEDRIVE_CREATE_PERMISSION',
    effect: 'outbound',
    why: 'granting access shares the file with someone else',
  },
  { name: 'NOTION_UPDATE_PAGE', effect: 'outbound' },
  { name: 'GITHUB_LIST_REPOSITORIES', effect: 'read' },
  { name: 'get_file_contents', effect: 'read' },
  { name: 'list_issues', effect: 'read' },
  { name: 'web_search', effect: 'read' },
  { name: 'notion-search', effect: 'read' },
  { name: 'get_workflow_details', effect: 'read' },
  {
    name: 'retrieval-tool',
    effect: 'read',
    why: 'declared a read by its contract in this repository; listed by hand because the name carries no verb the gate knows',
  },
  {
    name: 'resolve-library-id',
    effect: 'read',
    why: 'same: declared a read, no recognisable verb',
  },
  {
    name: 'GMAIL_GET_MESSAGE_TO',
    effect: 'outbound',
    why: 'the name carries a destination, which makes it a send',
  },
  {
    name: 'SLACK_MESSAGE',
    effect: 'outbound',
    why: 'an object with no read verb is refused, which is what keeps the narrowed verb list safe',
  },
  {
    name: 'ACME_DO_SOMETHING',
    effect: 'outbound',
    why: 'nothing classified this name, so the default refuses it',
  },
];

test('every action name the product uses is classified on purpose', () => {
  for (const { name, effect, why } of actions) {
    assert.equal(
      Boolean(privacyGate(name, {})),
      effect === 'outbound',
      `${name}${why ? ` — ${why}` : ''}`,
    );
    assert.equal(isKnownRead(name, {}), effect === 'read', `${name} knownRead`);
  }
});

test('a declared app is classified by the tool or method it calls, not by its envelope', () => {
  const cases: Array<[string, Record<string, unknown>, Effect, string?]> = [
    [
      'CONNECTED_MCP_CALL',
      { tool: 'get_workflow_execution' },
      'read',
      'the envelope name says nothing; the tool inside it is the read',
    ],
    ['CONNECTED_MCP_CALL', { tool: 'create_workflow' }, 'outbound'],
    ['CONNECTED_MCP_CALL', { tool: 'retrieval-tool' }, 'read'],
    [
      'CONNECTED_MCP_CALL',
      {},
      'outbound',
      'no tool named, so there is nothing to classify and the default refuses',
    ],
    ['CONNECTED_HTTP', { method: 'GET' }, 'read'],
    ['CONNECTED_HTTP', { method: 'POST' }, 'outbound'],
    [
      'CONNECTED_CLI',
      { command: 'ls' },
      'outbound',
      'a shell command can do anything, so the envelope is never a read',
    ],
  ];
  for (const [name, args, effect, why] of cases) {
    assert.equal(
      Boolean(privacyGate(name, args)),
      effect === 'outbound',
      `${name} ${JSON.stringify(args)}${why ? ` — ${why}` : ''}`,
    );
    assert.equal(isKnownRead(name, args), effect === 'read', `${name} knownRead`);
  }
});

test('a destination argument still makes a read a send', () => {
  assert.equal(Boolean(privacyGate('CONNECTED_HTTP', { method: 'GET', to: 'a@b.test' })), true);
  assert.equal(isKnownRead('CONNECTED_HTTP', { method: 'GET', to: 'a@b.test' }), false);
});
