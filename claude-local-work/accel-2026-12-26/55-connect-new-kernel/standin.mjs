// Stand-in verification, written for this batch, outside the project.
// Simulates the channels seam (saveReply/outbox + legacy submit with
// approvals) against the real Rust kernel binary built from patched/.
// No accounts, no real sending, no money, no publishing.
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { createEngineConnect } from './patched/src/server/engine-connect.ts';

const bin = new URL('./patched/native/mute-engine/target/release/mute-engine', import.meta.url)
  .pathname;
const ledger = new URL('./standin-ledger.log', import.meta.url).pathname;
rmSync(ledger, { force: true });

const sent = [];
const legacyTurns = [];
// Mirrors channels.ts: direct reply -> saveReply -> outbox -> post.
async function channelSubmit(engine, input) {
  const direct = await engine.directReply(input);
  if (direct?.kind === 'reply') {
    sent.push({ channel: input.channel, text: direct.text, lane: direct.lane });
    return 'direct-reply';
  }
  if (direct?.kind === 'duplicate') return 'duplicate-refused';
  legacyTurns.push(input); // existing turn + approvals path
  return 'legacy-turn';
}

const engine = createEngineConnect({
  enabled: true,
  kernelBin: bin,
  ledgerPath: ledger,
  allowStandin: true,
  timeoutMs: 10_000,
});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  assert.ok(ok, `${name} ${detail}`);
};

// 1-2. WhatsApp and Telegram reach the kernel and reply.
check(
  'whatsapp-reply',
  (await channelSubmit(engine, {
    channel: 'whatsapp',
    sender: 'owner',
    messageId: 'wa-1',
    text: 'ايش حالة محرك Mute؟',
  })) === 'direct-reply',
);
check(
  'telegram-reply',
  (await channelSubmit(engine, {
    channel: 'telegram',
    sender: 'owner',
    messageId: 'tg-1',
    text: 'show the engine status',
  })) === 'direct-reply',
);
// 3. Duplicate refused, nothing sent twice.
const sentBefore = sent.length;
check(
  'duplicate-refused',
  (await channelSubmit(engine, {
    channel: 'whatsapp',
    sender: 'owner',
    messageId: 'wa-1',
    text: 'ايش حالة محرك Mute؟',
  })) === 'duplicate-refused' && sent.length === sentBefore,
);
// 4. Danger held: kernel does not execute or answer; legacy approvals decide.
check(
  'danger-to-legacy-approvals',
  (await channelSubmit(engine, {
    channel: 'whatsapp',
    sender: 'owner',
    messageId: 'wa-2',
    text: 'ادفع الفاتورة وانشر الإعلان',
  })) === 'legacy-turn' && engine.stats.heldForApproval === 1,
);
// 5. Strong route goes to the existing strong path.
check(
  'strong-to-legacy',
  (await channelSubmit(engine, {
    channel: 'telegram',
    sender: 'owner',
    messageId: 'tg-2',
    text: 'compare the plan and decide the strategy',
  })) === 'legacy-turn',
);
// 6. Flag off: literal legacy, kernel never asked.
const off = createEngineConnect({ enabled: false, kernelBin: '/nonexistent' });
check(
  'flag-off-literal-legacy',
  (await channelSubmit(off, {
    channel: 'whatsapp',
    sender: 'owner',
    messageId: 'wa-3',
    text: 'ايش الحالة؟',
  })) === 'legacy-turn' && off.stats.asked === 0,
);
// 7. Kernel failure: declared fallback, legacy still answers.
const logs = [];
const broken = createEngineConnect({
  enabled: true,
  kernelBin: '/nonexistent/mute-engine',
  timeoutMs: 2_000,
  log: (event) => logs.push(event),
});
check(
  'kernel-failure-declared-fallback',
  (await channelSubmit(broken, {
    channel: 'telegram',
    sender: 'owner',
    messageId: 'tg-3',
    text: 'show status',
  })) === 'legacy-turn' &&
    broken.stats.fallbacks === 1 &&
    logs.includes('engine_fallback'),
);
// 8. Browser gate forces existing approval on danger wording only.
check(
  'browser-gate',
  engine.browserGate('click pay now') === 'confirm' &&
    engine.browserGate('click read more') === null &&
    off.browserGate('click pay now') === null,
);

console.log(JSON.stringify({ results, sent, legacyTurns: legacyTurns.length, stats: engine.stats }, null, 2));
console.log(`standin ${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(0);
