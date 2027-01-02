// Run 572 (2027-01-02): the chat window was created, the engine served the document, a renderer
// process existed, and 121 seconds later the app failed the window for silence - and no log said
// whether the document was ever parsed or what the page said. The engine runs Fastify with
// `logger: false`, so no request is recorded; `page-errors.log` can only speak once the page's own
// script runs; and nothing captured the renderer's console. These cases hold the three stamps that
// separate "handed over and never parsed" from "parsed", and the console line with its bounds.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHAT_CONSOLE_CAP,
  CHAT_CONSOLE_CHARS,
  consoleCapLine,
  consoleDetails,
  consoleLine,
  navigationDetails,
  navigationLine,
} from '../main/chat-window-events.mjs';

test('a main-frame navigation is stamped, and a subframe one is not', () => {
  const main = navigationDetails([{ url: 'http://x/', isMainFrame: true, isSameDocument: false }]);
  assert.match(navigationLine('started', main), /navigation started\. sameDocument=false/);
  const sub = navigationDetails([{ url: 'http://x/frame', isMainFrame: false }]);
  assert.equal(navigationLine('started', sub), undefined, 'a subframe is not the window moving');
});

test('the old positional shape is read as well as the details object', () => {
  const old = navigationDetails([{}, 'http://x/', false, true]);
  assert.deepEqual(old, { url: 'http://x/', isMainFrame: true, isSameDocument: false });
  const modern = navigationDetails([{ url: 'http://x/', isMainFrame: true, isSameDocument: true }]);
  assert.equal(modern.isSameDocument, true);
  assert.match(navigationLine('started', modern), /sameDocument=true/);
});

test('parsed and finished are the two stamps that tell a parsed document from a handed-over one', () => {
  assert.equal(navigationLine('parsed', { isMainFrame: true }), 'Chat window document parsed.');
  assert.equal(navigationLine('finished', { isMainFrame: true }), 'Chat window finished loading.');
});

test('an unknown navigation kind is a mistake, not a silent line', () => {
  assert.throws(() => navigationLine('somewhere', { isMainFrame: true }), TypeError);
});

test('only the error and warning levels are written', () => {
  assert.match(consoleLine({ level: 'error', message: 'boom' }), /console error: boom/);
  assert.match(consoleLine({ level: 'warning', message: 'careful' }), /console warning: careful/);
  for (const level of ['info', 'debug', 'log'])
    assert.equal(consoleLine({ level, message: 'anything' }), undefined, `${level} is not written`);
});

test('a console.log argument is never written, because it can be what a person typed', () => {
  assert.equal(
    consoleLine({ level: 'log', message: 'my card number is 4111 1111 1111 1111' }),
    undefined,
  );
});

test('both Electron console shapes are read', () => {
  assert.deepEqual(
    consoleDetails([{ level: 'error', message: 'x', lineNumber: 7, sourceId: 'a.js' }]),
    {
      level: 'error',
      message: 'x',
      lineNumber: 7,
      sourceId: 'a.js',
    },
  );
  const positional = consoleDetails([{}, 3, 'y', 12, 'b.js']);
  assert.equal(positional.level, 'error', 'the numeric level 3 is an error');
  assert.equal(positional.lineNumber, 12);
  assert.match(consoleLine(positional), /console error: y b\.js:12/);
});

test('a message is one line and bounded, and the source is named beside it', () => {
  const long = 'a'.repeat(CHAT_CONSOLE_CHARS + 200);
  const line = consoleLine({
    level: 'error',
    message: `first\nsecond ${long}`,
    sourceId: 'x.js',
    lineNumber: 3,
  });
  assert.doesNotMatch(line, /\n/);
  assert.ok(line.length <= CHAT_CONSOLE_CHARS + 80, `line is ${line.length} characters`);
  assert.match(line, /x\.js:3$/);
});

test('the cap is a count, and reaching it writes one line instead of going quiet', () => {
  for (let index = 0; index < CHAT_CONSOLE_CAP; index += 1)
    assert.notEqual(consoleLine({ level: 'error', message: `e${index}` }, index), undefined);
  assert.equal(
    consoleLine({ level: 'error', message: 'one too many' }, CHAT_CONSOLE_CAP),
    undefined,
    'past the cap nothing is written',
  );
  assert.match(consoleCapLine(), new RegExp(`first ${CHAT_CONSOLE_CAP} messages`));
});

test('the details object is read from the second argument, which is where the listener puts it', () => {
  const details = consoleDetails([
    {},
    { level: 'error', message: 'boom', lineNumber: 7, sourceId: 'a.js' },
  ]);
  assert.equal(details.level, 'error', 'the event is not the details');
  assert.equal(details.message, 'boom');
  assert.match(consoleLine(details, 0), /console error: boom a\.js:7/);
});

test('a navigation keeps its url and its same-document flag from the second argument', () => {
  const details = navigationDetails([
    {},
    { url: 'http://x/a', isSameDocument: true, isMainFrame: true },
  ]);
  assert.deepEqual(details, { url: 'http://x/a', isMainFrame: true, isSameDocument: true });
  assert.match(navigationLine('started', details), /sameDocument=true/);
});

test('a subframe in the second argument is not the window moving', () => {
  const details = navigationDetails([{}, { url: 'http://x/c', isMainFrame: false }]);
  assert.equal(navigationLine('started', details), undefined);
});
