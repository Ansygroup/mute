import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The module is a script rather than a typed one, so its shape is named here.
type Records = { url: string; status?: number; failure?: string; finished?: boolean }[];
type Tree = { url: string; failed?: boolean; canceled?: boolean }[] | null;

const { scriptStates, describeScripts } = (await import('../scripts/lib/script-states.mjs')) as {
  scriptStates: (
    sources: string[],
    records: Records,
    tree?: Tree,
  ) => { src: string; state: string; detail: string }[];
  describeScripts: (sources: string[], records: Records, tree?: Tree) => string;
};

const setup = 'http://127.0.0.1:4310/setup.js';

// The line this replaces printed "setup.js -> Failed to fetch" for a script that had loaded, because
// the app's own Content-Security-Policy refuses the page's fetch of itself. Every case below is a
// state that line could not tell apart.
test('a script the browser answered 200 for is loaded', () => {
  const [only] = scriptStates([setup], [{ url: setup, status: 200, finished: true }]);
  assert.equal(only.state, 'loaded');
  assert.equal(only.detail, 'status 200');
});

test('a 404 is missing, not a fetch that failed', () => {
  const [only] = scriptStates([setup], [{ url: setup, status: 404, finished: true }]);
  assert.equal(only.state, 'missing');
  assert.equal(only.detail, 'status 404');
});

test('a file that is not there is missing, and the browser says which failure it was', () => {
  const file = 'file:///C:/Program%20Files/Mute/resources/app/setup.js';
  const [only] = scriptStates([file], [{ url: file, failure: 'net::ERR_FILE_NOT_FOUND' }]);
  assert.equal(only.state, 'missing');
  assert.equal(only.detail, 'net::ERR_FILE_NOT_FOUND');
});

test('a file:// load that finished carries no status, and none is invented for it', () => {
  const file = 'file:///C:/Program%20Files/Mute/resources/app/setup.js';
  const [only] = scriptStates([file], [{ url: file, finished: true }]);
  assert.equal(only.state, 'loaded');
  assert.equal(only.detail, 'no status on this scheme');
  assert.doesNotMatch(describeScripts([file], [{ url: file, finished: true }]), /status \d/);
});

test('a record that reports status zero and finished is loaded, not failed on status 0', () => {
  const file = 'file:///C:/Program%20Files/Mute/resources/app/setup.js';
  const [only] = scriptStates([file], [{ url: file, status: 0, finished: true }]);
  assert.equal(only.state, 'loaded');
  assert.equal(only.detail, 'no status on this scheme');
  assert.doesNotMatch(
    describeScripts([file], [{ url: file, status: 0, finished: true }]),
    /failed/,
  );
});

test('a script the page names that the browser never asked for is not attempted', () => {
  const other = 'http://127.0.0.1:4310/extra.js';
  const [only] = scriptStates([other], [{ url: setup, status: 200, finished: true }], []);
  assert.equal(only.state, 'not attempted');
  assert.equal(only.detail, 'the frame does not list it');
});

test('a load that was sent and neither finished nor failed says so instead of guessing', () => {
  const [only] = scriptStates([setup], [{ url: setup }]);
  assert.equal(only.state, 'no answer');
});

test('the last record for a url is the one the run ended on', () => {
  const [only] = scriptStates(
    [setup],
    [
      { url: setup, status: 500, finished: true },
      { url: setup, status: 200, finished: true },
    ],
  );
  assert.equal(only.state, 'loaded');
});

// This check attaches to a window that is often already up, and Network.enable does not replay what
// happened before it. The frame's resource tree answers for those loads, and says so in the line.
test('a load the Network domain never saw is answered by the frame resource tree', () => {
  const [loaded] = scriptStates([setup], [], [{ url: setup }]);
  assert.equal(loaded.state, 'loaded');
  assert.equal(loaded.detail, 'listed by the frame, no status');
  const [missing] = scriptStates([setup], [], [{ url: setup, failed: true }]);
  assert.equal(missing.state, 'missing');
  assert.equal(missing.detail, 'the frame says the load failed');
  const [never] = scriptStates([setup], [], [{ url: 'http://127.0.0.1:4310/other.js' }]);
  assert.equal(never.state, 'not attempted');
  assert.equal(never.detail, 'the frame does not list it');
});

// A tree that could not be read is not an empty tree, and neither is a reason to print a state.
test('no request and no readable tree says not observed, and names no state', () => {
  const line = describeScripts([setup], [], null);
  assert.match(
    line,
    /^not observed: the browser recorded no request and the frame tree could not be read/,
  );
  assert.doesNotMatch(line, /loaded|missing|not attempted/);
});

// A recorded request beats the tree: the browser sent a status, so the status is what is printed.
test('a recorded status wins over the frame resource tree', () => {
  const [only] = scriptStates(
    [setup],
    [{ url: setup, status: 404, finished: true }],
    [{ url: setup }],
  );
  assert.equal(only.state, 'missing');
  assert.equal(only.detail, 'status 404');
});

test('the three states are told apart in one line', () => {
  const missing = 'http://127.0.0.1:4310/gone.js';
  const never = 'http://127.0.0.1:4310/never.js';
  const line = describeScripts(
    [setup, missing, never],
    [
      { url: setup, status: 200, finished: true },
      { url: missing, status: 404, finished: true },
    ],
    [],
  );
  assert.match(line, /setup\.js loaded \(status 200\)/);
  assert.match(line, /gone\.js at http:\/\/127\.0\.0\.1:4310\/gone\.js missing \(status 404\)/);
  assert.match(line, /never\.js at http:\/\/127\.0\.0\.1:4310\/never\.js not attempted/);
});

// The unit cases above prove the states; this proves the check uses them. Without it the module
// could be right and the failure line could still be the old fetch that answered nothing.
test('the Windows check reads the scripts from the browser, not from the page', () => {
  const harness = readFileSync('scripts/first-run-chat-windows.mjs', 'utf8');
  assert.match(harness, /describeScripts\(/);
  assert.match(harness, /browser\.network\(\)/);
  assert.match(harness, /browser\.resources\(\)/);
  assert.doesNotMatch(harness, /fetch\(src/);
});
