// Engine-connect tests. Stand-in kernel only: no accounts, no
// sending, no money, no publishing, no network.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createEngineConnect } from '../src/server/engine-connect.ts';

function fakeKernel(replies: Array<Record<string, unknown>>) {
  return () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let index = 0;
    stdin.on('data', () => {
      const reply = replies[Math.min(index, replies.length - 1)];
      index += 1;
      stdout.write(`${JSON.stringify(reply)}\n`);
    });
    return Object.assign(new PassThrough(), {
      stdin,
      stdout,
      stderr,
      killed: false,
      kill() {
        this.killed = true;
        return true;
      },
    }) as never;
  };
}

const msg = { channel: 'whatsapp', sender: 'owner', messageId: '1', text: 'ايش الحالة؟' };

test('flag off is literal legacy: no kernel, null reply, no browser opinion', async () => {
  const engine = createEngineConnect({ enabled: false });
  assert.equal(engine.active, false);
  assert.equal(await engine.directReply(msg), null);
  assert.equal(engine.browserGate('pay now'), null);
});

test('kill switch wins over enable', async () => {
  const engine = createEngineConnect({ enabled: true, killSwitch: true });
  assert.equal(engine.active, false);
  assert.equal(await engine.directReply(msg), null);
});

test('cheap answer replies, duplicate is refused, danger and strong go legacy', async () => {
  const engine = createEngineConnect({
    enabled: true,
    spawnKernel: fakeKernel([
      { outcome: 'answered', route: 'cheap', text: 'تمام', lane: 'local' },
      { outcome: 'duplicate', route: 'local', text: '', lane: 'cache' },
      { outcome: 'approval_hold', route: 'approval_hold', text: 'held', lane: 'local' },
      { outcome: 'answered', route: 'strong', text: 'deep', lane: 'local' },
    ]),
  });
  // EngineDirectReply declares ack and instantRoute as required fields, and
  // the adapter fills them on every reply; this expectation predates that.
  assert.deepEqual(await engine.directReply(msg), {
    kind: 'reply',
    text: 'تمام',
    route: 'cheap',
    lane: 'local',
    ack: 'تمام، بدأت.',
    instantRoute: 'cheap',
  });
  assert.deepEqual(await engine.directReply(msg), { kind: 'duplicate' });
  assert.equal(await engine.directReply({ ...msg, text: 'ادفع وانشر' }), null);
  assert.equal(await engine.directReply({ ...msg, text: 'compare and decide' }), null);
  assert.equal(engine.stats.heldForApproval, 1);
  assert.equal(engine.stats.strongToLegacy, 1);
});

test('a kernel abstain is answered from the record when the record has it', async () => {
  const asked: string[] = [];
  const engine = createEngineConnect({
    enabled: true,
    spawnKernel: fakeKernel([
      { outcome: 'abstained', route: 'cheap', text: '', lane: '', instant_route: 'known_no_model' },
    ]),
    knownSearch: async (input) => {
      asked.push(input.text);
      return { text: 'the last thing I did', lane: 'episodic-full-text' };
    },
  });
  assert.deepEqual(await engine.directReply({ ...msg, text: 'حالة الشغل' }), {
    kind: 'reply',
    text: 'the last thing I did',
    route: 'cheap',
    lane: 'episodic-full-text',
    ack: 'تمام، بدأت.',
    instantRoute: 'known_no_model',
  });
  assert.deepEqual(asked, ['حالة الشغل']);
  assert.equal(engine.stats.knownFromRecord, 1);
  assert.equal(engine.stats.abstainedToLegacy, 0);
});

test('a kernel abstain with nothing in the record falls through to the existing path', async () => {
  const logs: string[] = [];
  const engine = createEngineConnect({
    enabled: true,
    log: (event) => logs.push(event),
    spawnKernel: fakeKernel([
      { outcome: 'abstained', route: 'cheap', text: '', lane: '', instant_route: 'known_no_model' },
    ]),
    knownSearch: async () => null,
  });
  // Nothing is answered here, and the kernel's sentence is never shown.
  assert.equal(await engine.directReply({ ...msg, text: 'حالة الشغل' }), null);
  assert.equal(engine.stats.abstainedToLegacy, 1);
  assert.equal(engine.stats.knownFromRecord, 0);
  assert.deepEqual(logs, ['engine_abstained']);
});

test('an abstain is not shown to the person even with no record search wired', async () => {
  const engine = createEngineConnect({
    enabled: true,
    spawnKernel: fakeKernel([
      { outcome: 'abstained', route: 'cheap', text: 'Not in known memory yet.', lane: '' },
    ]),
  });
  assert.equal(await engine.directReply({ ...msg, text: 'حالة الشغل' }), null);
});

test('kernel failure is declared fallback to legacy', async () => {
  const logs: string[] = [];
  const engine = createEngineConnect({
    enabled: true,
    timeoutMs: 50,
    log: (event) => logs.push(event),
    spawnKernel: () => {
      throw new Error('no binary');
    },
  });
  assert.equal(await engine.directReply(msg), null);
  assert.equal(engine.stats.fallbacks, 1);
  assert.deepEqual(logs, ['engine_fallback']);
});

test('browser danger wording forces existing approval path', () => {
  const engine = createEngineConnect({ enabled: true });
  assert.equal(engine.browserGate('click pay now'), 'confirm');
  assert.equal(engine.browserGate('click ادفع'), 'confirm');
  assert.equal(engine.browserGate('click read more'), null);
});
