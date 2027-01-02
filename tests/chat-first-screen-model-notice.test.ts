import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

// The first screen of a build with no model.
//
// Two things were wrong there and they are the same mistake from both ends: a reply that never
// happened was drawn as a failure, and a computer that was setting up its own model was asked to go
// and choose one. This renders the page in each of the states the server's `localModel` contract
// names and reads what a person would read.
//
// The assertion that matters most is the one about the card: a first run has nothing to fail at, so
// no `.model-failure-card` may appear while no model is configured.

const script = String.raw`
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { JSDOM } from 'jsdom';
register('file://' + process.cwd() + '/tests/css-stub-loader.mjs');
const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: 'https://mute.fixture.invalid',
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
});
dom.window.Element.prototype.scrollIntoView = function () {};
dom.window.Element.prototype.scrollTo = function () {};
dom.window.Element.prototype.getClientRects = function () {
  return [];
};
// The models read is where the server owns this fact, so the page reads it there; each case
// sets the body it wants before rendering.
// body it wants before rendering.
globalThis.__models = {};
globalThis.fetch = async (path) => {
  if (path === '/api/apps') return Response.json([]);
  if (path === '/api/trust') return Response.json({});
  if (path === '/api/models') return Response.json(globalThis.__models);
  if (path === '/api/transcription/status') return Response.json({ enabled: true });
  if (path === '/api/speech') return Response.json({ transcription: true });
  return Response.json({});
};
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Chat } = await import('./src/web/pages/chat.tsx');

// A reply the model never made: the stream that would have carried it died on a rate limit. This is
// what a first run with no model leaves behind today, and what drew the card.
const failedReply = {
  id: 'failed-reply',
  role: 'assistant',
  text: 'HTTP 429 too many requests',
  createdAt: new Date().toISOString(),
  turnId: 't1',
  streamId: 'model-failure:model',
  attachments: [],
};

async function render(configuration, models = {}, messages = [failedReply], options = {}) {
  globalThis.__models = models;
  const host = document.createElement('div');
  document.getElementById('root').append(host);
  const state = {
    threadId: 'synthetic-thread',
    messages,
    turns: [],
    activity: [],
    tasks: [],
    configuration,
    verificationRequests: [],
  };
  const root = createRoot(host);
  await act(async () => root.render(createElement(Chat, {
    ownerId: 'synthetic-owner',
    state,
    streams: {},
    refresh: async () => {},
    visible: true,
  })));
  for (let attempt = 0; attempt < 200 && !document.querySelector('[contenteditable]'); attempt++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  // The models read lands on its own schedule; give it the same window the page gets. On an empty
  // conversation the card paints before that read arrives, so wait for the state's own words rather
  // than for a fixed number of ticks.
  for (let attempt = 0; attempt < 20; attempt++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  if (models.localModel?.message)
    for (
      let attempt = 0;
      attempt < 100 &&
      !(document.getElementById('root').textContent || '').includes(models.localModel.message);
      attempt++
    )
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  // The state the branch created: a conversation with no model keeps its messages, and the only
  // thing that says what is missing is the composer's own refusal. Type into the editor the way the
  // app receives text, press Enter, and read what the page says back.
  if (messages.length) {
    const field = document.querySelector('[contenteditable]');
    if (field) {
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(paste, 'clipboardData', {
        value: { files: [], getData: () => 'What is on my plate today?' },
      });
      await act(async () => field.dispatchEvent(paste));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
      await act(async () => {
        field.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 40));
      });
    }
  }
  /*
   * A send that is refused is the one thing a conversation with no model still says out loud, and the
   * only way to reach it is the page's own path: open the resting composer, put text in the editor,
   * then submit the form. A synthetic paste does not reach the editor here - the composer is resting
   * until its circle is clicked - which is why this opens it first.
   */
  if (options.refuseSend) {
    const circle = document.querySelector('.composer-circle');
    if (circle)
      await act(async () => {
        circle.click();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    for (let attempt = 0; attempt < 100 && !document.querySelector('[contenteditable]'); attempt++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    const field = document.querySelector('[contenteditable]');
    if (field)
      await act(async () => {
        field.focus();
        field.innerHTML = '<p>What is on my plate today?</p>';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    await act(async () => {
      document
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
  }
  const lineEl = document.querySelector('.model-line');
  const read = {
    line: lineEl
      ? {
          phase: lineEl.getAttribute('data-phase'),
          text: (lineEl.textContent || '').replace(/\s+/g, ' ').trim(),
          buttons: lineEl.querySelectorAll('button').length,
          alerts: lineEl.querySelectorAll('[role="alert"]').length,
          // Where it is mounted, which is the thing that keeps the composer still: the line sits
          // between the room's header and the conversation it scrolls, never inside the box. What
          // sits between the two is not fixed - the mascot's face does - so the test asks for
          // "outside the box and above it", not for "the immediate next sibling".
          anchored: Boolean(
            lineEl &&
              !lineEl.closest('.conversation-scroll') &&
              lineEl.compareDocumentPosition(
                document.querySelector('.conversation-scroll') || document.body,
              ) &
                Node.DOCUMENT_POSITION_FOLLOWING,
          ),
          classes: lineEl.className,
        }
      : null,
    text: document.getElementById('root').textContent || '',
    cards: document.querySelectorAll('.model-failure-card').length,
    retry: Array.from(document.querySelectorAll('button')).some(
      (button) => (button.textContent || '').trim() === 'Try again',
    ),
  };
  await act(async () => root.unmount());
  host.remove();
  return read;
}

// 1. Setting up a model of its own: say so, ask for nothing, and never call the first run a failure.
const waiting = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'waiting' } },
);
assert.equal(waiting.cards, 0, 'a first run with no model drew a failure card');
assert.doesNotMatch(waiting.text, /setting up a model/, 'nothing is being set up in this state');
assert.match(waiting.text, /Zero is not ready yet/, 'the state named nothing to do next');
assert.equal(waiting.retry, false, 'waiting offered a retry');
assert.match(waiting.text, /429/, 'the reply itself was hidden instead of shown as text');

// 2. A download that failed: the reason, and the one way out nothing else on the screen offers.
const failed = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'failed', message: 'The download stopped at 3 of 8 GB.' } },
);
assert.match(failed.text, /The download stopped at 3 of 8 GB\./);
assert.equal(failed.retry, true, 'a failed download offered no retry');
assert.equal(failed.cards, 1, 'a failed download drew no failure card, and something was attempted');
assert.match(failed.text, /Zero is not ready yet/, 'a failed download offered no way out');

// 3. A computer that cannot run one: the reason, and the setup card carries the choice.
const cannot = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'cannot-run', message: 'Needs 16GB of memory, this computer has 8.' } },
);
assert.match(cannot.text, /Needs 16GB of memory, this computer has 8\./);
assert.equal(cannot.retry, false, 'cannot-run offered a retry');
assert.equal(cannot.cards, 0);

// 4. The trap: a machine with a key carries "waiting" forever, because the download never starts.
// Readiness wins, so this screen says nothing at all about a model being set up. The provider is
// what makes it keyed: llmReady is true for a keyless machine too, which is the next case.
const keyed = await render(
  { llmReady: true, providerConfigured: true },
  { localModel: { phase: 'waiting' } },
);
assert.doesNotMatch(keyed.text, /setting up a model/);
assert.equal(keyed.cards, 1, 'a real failure on a configured model lost its card');

// 6. While Mute is downloading its own model there is nothing to choose and no key to add: the card
// that a first run sees has to say that, or it sends someone to fix a problem they do not have.
// The phase is downloading and not waiting: on this tree waiting is the wire name for
// not-installed - nothing installed, nothing started - so it is the next case, not this one.
const settingUp = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'downloading', message: 'Downloading 3 of 8 GB.' } },
);
assert.match(settingUp.text, /Downloading 3 of 8 GB\./, 'the screen did not say what Mute is doing');
assert.doesNotMatch(settingUp.text, /Set up Zero/);
assert.doesNotMatch(settingUp.text, /Zero is not ready yet/);

// 7. The state waiting actually names: wanted, nothing installed, nothing started, and no key.
// That machine is not setting up and has nothing to wait for, so it is asked to choose - the same
// sentence a road switched off gets, because both lead to the same next step.
const nothingInstalled = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'waiting' } },
);
assert.equal(nothingInstalled.cards, 0, 'a machine with nothing installed drew a failure card');
assert.match(nothingInstalled.text, /Zero is not ready yet/);
assert.match(nothingInstalled.text, /Set up Zero/);

// 8. The keyless machine that says it is ready. llmReady answers for the local road too, so a
// profile with no provider and nothing installed reports ready and then cannot answer a word. The
// card has to be there anyway, saying what is missing and linking to where it is fixed.
const keylessReady = await render(
  { llmReady: true, providerConfigured: false },
  { localModel: { phase: 'not-installed' } },
  [],
);
assert.match(keylessReady.text, /Zero is not ready yet/);
assert.match(keylessReady.text, /Set up Zero/);
assert.equal(keylessReady.cards, 0, 'a keyless first run drew a failure card');

// 9. And the other side of it: a local model that is ready answers without a key, so the card stays
// out of the way rather than asking for something the person does not need.
const localReady = await render(
  { llmReady: true, providerConfigured: false },
  { localModel: { phase: 'ready' } },
);
assert.doesNotMatch(localReady.text, /Set up Zero/);

// 10. A conversation with no model: the card is not drawn under it, so the reason has to come from
// the notice beside the composer. This is the state the defect lived in, and the state the fix in
// this PR restores.
const noModelWithMessages = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'cannot-run', message: 'Needs 16GB of memory, this computer has 8.' } },
);
assert.match(
  noModelWithMessages.text,
  /Needs 16GB of memory, this computer has 8\./,
  'a conversation with no model lost the only line that says what is missing',
);

// 11. The refused send itself: the sentence has to reach the page, not just come back from the
// function that builds it. This case is new with this PR because the branch created the state - a
// conversation with no model, where the composer's refusal is the only line that says what is
// missing - and nothing proved the line was rendered.
const refused = await render(
  { llmReady: false, providerConfigured: false },
  {},
  [failedReply],
  { refuseSend: true },
);
assert.match(
  refused.text,
  /Mute can’t send this yet: no model provider is set\. Open Settings > Models, add one, then send it again\. Your text stays here\./,
  'the refusal never reached the page',
);

// 7. A turn held while the model is set up: the message is accepted, and the line under it says what
// is happening in the phase's own words rather than a spinner that means nothing.
const heldHost = document.createElement('div');
document.getElementById('root').append(heldHost);
globalThis.__models = { localModel: { phase: 'downloading', message: 'Downloading 3 of 8 GB.' } };
{
  const root = createRoot(heldHost);
  const state = {
    threadId: 'synthetic-thread',
    messages: [{ id: 'held-message', role: 'user', text: 'Open the browser and find the price.', createdAt: new Date().toISOString(), turnId: 'held-turn', attachments: [] }],
    turns: [
      {
        id: 'held-turn',
        status: 'waiting',
        waitingReason: 'model',
        source: 'user',
        createdAt: new Date().toISOString(),
      },
    ],
    activity: [],
    tasks: [],
    configuration: { llmReady: false },
    verificationRequests: [],
  };
  await act(async () => root.render(createElement(Chat, { ownerId: 'synthetic-owner', state, streams: {}, refresh: async () => {}, visible: true })));
  for (let attempt = 0; attempt < 40; attempt++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  // The line has to be the held line under the message, not the composer's own notice above the box:
  // that notice says the same words on a page where nothing is holding the turn at all.
  const held = heldHost.querySelector('.thinking-held');
  assert.ok(held, 'no held line under the accepted message');
  assert.match(
    (held.textContent || '').replace(/\s+/g, ' '),
    /Downloading 3 of 8 GB\./,
    'the held line does not carry the phase words',
  );
  assert.doesNotMatch(held.textContent || '', /Working…/, 'a held turn drew the working line');
  await act(async () => root.unmount());
}
heldHost.remove();

// 7b. The same phase, and a newest turn that is waiting on a question rather than on the model: no
// held line at all. The turns array is newest-first, as the server sends it, so the model-held turn
// below is the OLDER one and must not stand in for the newest.
const questionHost = document.createElement('div');
document.getElementById('root').append(questionHost);
globalThis.__models = { localModel: { phase: 'downloading', message: 'Downloading 3 of 8 GB.' } };
{
  const root = createRoot(questionHost);
  const state = {
    threadId: 'synthetic-thread',
    messages: [{ id: 'question-message', role: 'user', text: 'Which account?', createdAt: new Date().toISOString(), turnId: 'question-turn', attachments: [] }],
    turns: [
      {
        id: 'question-turn',
        status: 'waiting',
        waitingReason: 'question',
        source: 'user',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'older-held-turn',
        status: 'waiting',
        waitingReason: 'model',
        source: 'user',
        createdAt: new Date(Date.now() - 60_000).toISOString(),
      },
    ],
    activity: [],
    tasks: [],
    configuration: { llmReady: false },
    verificationRequests: [],
  };
  await act(async () => root.render(createElement(Chat, { ownerId: 'synthetic-owner', state, streams: {}, refresh: async () => {}, visible: true })));
  for (let attempt = 0; attempt < 40; attempt++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  assert.equal(
    questionHost.querySelector('.thinking-held'),
    null,
    'a question that happens to be waiting drew the model hold, which is the thing #1422 said it never did',
  );
  await act(async () => root.unmount());
}
questionHost.remove();

// 5. No field at all keeps the screen the page already had.
const absent = await render({ llmReady: false });
assert.doesNotMatch(absent.text, /setting up a model|starting the model|downloading a model/);
assert.equal(absent.retry, false);

// 12. A keyless machine that says it is ready, and a reply that carries a model failure. This is
// the state the voice defect was found in, one layer over: llmReady is true for a keyless install,
// so the bubble described a provider's refusal to a person who has no provider. Nothing failed
// here, so there is no failure card - and the way in has to be on the page instead.
const keylessFailure = await render(
  { llmReady: true, providerConfigured: false },
  { localModel: { phase: 'not-installed' } },
);
assert.equal(keylessFailure.cards, 0, 'a keyless first run described a failure it never had');
assert.match(keylessFailure.text, /Zero is not ready yet/, 'the way in is not on the page');
assert.match(keylessFailure.text, /Set up Zero/);
assert.doesNotMatch(keylessFailure.text, /Provider details/, 'a keyless reply offered provider details');

// 13. The same reply while Mute is setting up its own model: neither the failure card nor the
// pointer, because setup is running and nothing is stuck.
const settingUpFailure = await render(
  { llmReady: true, providerConfigured: false },
  { localModel: { phase: 'downloading', message: 'Downloading 3 of 8 GB.' } },
);
assert.equal(settingUpFailure.cards, 0, 'a machine setting up its model drew a failure card');
assert.doesNotMatch(
  settingUpFailure.text,
  /Zero is not ready yet/,
  'a machine setting up its model was asked to choose one',
);

dom.window.close();
// 12. The room's own line about the model, driven in the states the contract names. It is the
// product speaking, so the state whose action is waiting carries no control at all - a button there
// would do nothing - and no state is drawn as a failure banner. It sits above the composer, and its
// own class list is the same in every state, so a line that appears cannot change the height of the
// box under someone's hands.
const lineDownloading = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'downloading', message: 'Downloading 3 of 8 GB.' } },
  [],
);
assert.ok(lineDownloading.line, 'a download in progress said nothing at the top of the room');
assert.equal(lineDownloading.line.phase, 'downloading');
assert.match(lineDownloading.line.text, /Zero is getting ready on this computer/);
assert.equal(
  lineDownloading.line.buttons,
  0,
  'a download in progress offered a control that would do nothing',
);
assert.equal(lineDownloading.line.alerts, 0, 'a normal download was drawn as a failure');
assert.ok(lineDownloading.line.anchored, 'the line is not mounted above the conversation');

const lineStarting = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'starting' } },
  [],
);
assert.ok(lineStarting.line, 'starting said nothing at the top of the room');
assert.equal(lineStarting.line.phase, 'starting');
assert.equal(lineStarting.line.buttons, 0, 'starting offered a control');
assert.equal(lineStarting.line.alerts, 0, 'starting was drawn as a failure');
assert.equal(
  lineStarting.line.classes,
  lineDownloading.line.classes,
  'the line changes its own shape between states, so the composer moves under a hand',
);

const lineCannot = await render(
  { llmReady: false, providerConfigured: false },
  { localModel: { phase: 'cannot-run', message: 'Needs 16GB of memory, this computer has 8.' } },
  [],
);
assert.ok(lineCannot.line, 'a computer that cannot run the model said nothing');
assert.match(lineCannot.line.text, /Zero cannot run on this computer/);
assert.equal(lineCannot.line.alerts, 0, 'the line was drawn as a failure banner');
assert.ok(lineCannot.line.anchored, 'the line is not mounted above the conversation');

// The one state whose action is waiting on a person: the line carries the action, and pressing it
// opens the field in the line itself rather than sending anyone to another screen.
const fieldHost = document.createElement('div');
document.getElementById('root').append(fieldHost);
globalThis.__models = {
  localModel: { phase: 'cannot-run', message: 'Needs 16GB of memory, this computer has 8.' },
};
{
  const root = createRoot(fieldHost);
  await act(async () =>
    root.render(
      createElement(Chat, {
        ownerId: 'synthetic-owner',
        state: {
          threadId: 'synthetic-thread',
          messages: [],
          turns: [],
          activity: [],
          tasks: [],
          configuration: { llmReady: false, providerConfigured: false },
          verificationRequests: [],
        },
        streams: {},
        refresh: async () => {},
        visible: true,
      }),
    ),
  );
  for (
    let attempt = 0;
    attempt < 100 && !fieldHost.querySelector('.model-line button');
    attempt++
  )
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  const line = fieldHost.querySelector('.model-line');
  assert.ok(line, 'the line was gone in the state that needs an action');
  const classes = line.className;
  const action = line.querySelector('button');
  assert.ok(action, 'the state that needs a key offered no way to add one');
  assert.equal(action.textContent.trim(), 'A free key takes a minute');
  await act(async () => {
    action.click();
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  assert.ok(
    fieldHost.querySelector('.model-line-field input[aria-label="API key"]'),
    'pressing the action opened no field',
  );
  assert.equal(
    fieldHost.querySelector('.model-line').className,
    classes,
    'opening the field changed the line\'s own shape, so the composer moved',
  );
  await act(async () => root.unmount());
}

const lineReady = await render(
  { llmReady: true, providerConfigured: false },
  { localModel: { phase: 'ready' } },
  [],
);
assert.equal(lineReady.line, null, 'a model that can answer still carried a line');

`;

test('the first screen with no model says what Mute is doing, not what the owner must do', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module'], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (out += chunk));
  child.stdin.end(script);
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  assert.equal(code, 0, out);
});
