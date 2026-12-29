import assert from 'node:assert/strict';
import test from 'node:test';
import { actReceipt } from '../src/runtime/desktop-receipt.ts';
import { desktopTools } from '../src/runtime/desktop-tools.ts';
import type { DesktopAsk } from '../src/runtime/desktop-gate.ts';

// The receipt on a desktop act. The hand checks a click itself: it takes a fresh frame, compares it
// against the target region and the action's expected effect, and asks a verifier. These cases hold
// the reading of that answer, which is the whole of Mute's side of it.
//
// The reply's shape is the hand's own, from its suite: status "verified", a verdict that is one key
// naming the variant with the reason inside it, elapsed_ms, an integer observation id, and timings.

const click = { action: { click: { target: { ref: 'e12' } } } };

const verified = (kind: string, reason: string) => ({
  status: 'verified',
  verdict: { [kind]: { reason } },
  elapsed_ms: 412,
  observation_id: 91,
  timings: { queued_ms: 3, grounding_ms: null, execution_ms: 220 },
});

test('a confirmed verdict is a change, with the verifier reason kept', () => {
  const receipt = actReceipt('desktop_act', click, verified('confirmed', 'the dialog is gone'));
  assert.equal(receipt?.outcome, 'changed');
  assert.match(receipt!.line, /landed/);
  assert.match(receipt!.line, /the dialog is gone/);
});

test('a contradicted verdict is not a change, and says repeating it will not help', () => {
  const receipt = actReceipt(
    'desktop_act',
    click,
    verified('contradicted', 'the dialog is still open'),
  );
  assert.equal(receipt?.outcome, 'unchanged');
  assert.match(receipt!.line, /did not do what it was for/);
  assert.match(receipt!.line, /Saying the same thing again will not change that/);
  assert.match(receipt!.line, /the dialog is still open/);
});

test('an uncertain verdict is unknown, and unknown is the only answer worth another look', () => {
  const receipt = actReceipt('desktop_act', click, verified('uncertain', 'the region moved'));
  assert.equal(receipt?.outcome, 'unknown');
  assert.match(receipt!.line, /could not tell/);
  assert.match(receipt!.line, /the region moved/);
});

test('the verdict is one key naming the variant, and no other shape is read', () => {
  // A flat label beside a reason exists in the hand's tree as the verifier model's own text, not as
  // a tool reply. Parsing it would be reading a shape the tool never sends, so it comes back unknown.
  assert.equal(
    actReceipt('desktop_act', click, {
      status: 'verified',
      verdict: { kind: 'confirmed', reason: 'the frame says so' },
    })?.outcome,
    'unknown',
  );
  assert.equal(
    actReceipt('desktop_act', click, {
      status: 'verified',
      verdict: { confirmed: { reason: 'a' }, uncertain: { reason: 'b' } },
    })?.outcome,
    'unknown',
  );
  assert.equal(
    actReceipt('desktop_act', click, { status: 'verified', verdict: 'confirmed' })?.outcome,
    'unknown',
  );
});

test('the second builder sends no timings, so only status and verdict are required', () => {
  const receipt = actReceipt('desktop_act', click, {
    status: 'verified',
    observation_id: 91,
    verdict: { contradicted: { reason: 'nothing moved' } },
    elapsed_ms: 88,
  });
  assert.equal(receipt?.outcome, 'unchanged');
  assert.match(receipt!.line, /nothing moved/);
});

test('an applied but unverified act is unknown, and says the hand did not check', () => {
  for (const status of ['executed', 'applied_unverified']) {
    const receipt = actReceipt('desktop_act', click, {
      status,
      observation_id: 90,
      timings: { queued_ms: 1, grounding_ms: null, execution_ms: 40 },
    });
    assert.equal(receipt?.outcome, 'unknown', status);
    assert.match(receipt!.line, /applied it without checking/);
  }
});

test('a key or text act is unknown because the hand does not verify those, and says so', () => {
  const receipt = actReceipt(
    'desktop_act',
    { action: { text: { text: 'hello' } } },
    { status: 'executed', observation_id: 90 },
  );
  assert.equal(receipt?.outcome, 'unknown');
  assert.match(receipt!.line, /does not check key and text acts/);
});

test('an observation id is never read as the result: a reply without a verdict is unknown', () => {
  const receipt = actReceipt('desktop_act', click, { status: 'executed', observation_id: 90 });
  assert.equal(receipt?.outcome, 'unknown');
  // The id on this reply is the frame from before the act. Nothing here may read as "it landed".
  assert.doesNotMatch(receipt!.line, /and the action landed/);
  assert.match(receipt!.line, /without checking/);
});

test('a reply that says nothing at all is unknown rather than assumed to have worked', () => {
  assert.equal(actReceipt('desktop_act', click, {})?.outcome, 'unknown');
  assert.equal(actReceipt('desktop_act', click, null)?.outcome, 'unknown');
  assert.equal(actReceipt('desktop_act', click, 'ok')?.outcome, 'unknown');
});

test('the five tools that are not acts carry no receipt', () => {
  for (const name of [
    'desktop_observe',
    'overlay_annotate',
    'session_status',
    'session_resume',
    'session_stop',
  ])
    assert.equal(actReceipt(name, {}, verified('confirmed', 'x')), undefined, name);
});

test('the act tool returns the receipt in the same result the model reads', async () => {
  const tools = desktopTools(
    { call: async () => verified('confirmed', 'the button is gone') },
    { ask: async () => ({ allow: true }) as const, now: () => 1_000 },
  );
  const act = tools.find((tool) => tool.name === 'desktop_act');
  assert.ok(act);
  const result = (await act.execute(click)) as {
    status: string;
    verdict: unknown;
    receipt: { outcome: string; line: string };
  };
  assert.equal(result.status, 'verified');
  assert.deepEqual(result.verdict, { confirmed: { reason: 'the button is gone' } });
  assert.equal(result.receipt.outcome, 'changed');
  assert.match(result.receipt.line, /the button is gone/);
});

test('an observation keeps its own result and is given no receipt', async () => {
  const tools = desktopTools({ call: async () => ({ app: 'Finder', window: 'Desktop' }) });
  const observe = tools.find((tool) => tool.name === 'desktop_observe');
  assert.ok(observe);
  const result = await observe.execute({});
  assert.deepEqual(result, { app: 'Finder', window: 'Desktop' });
});

/*
 * The hand answers in the MCP envelope, and this repo's own fixture says so:
 * tests/deskdive-session.test.ts asserts a real call resolves with
 * {content:[{type:'text',text:'screen'}]}. Every case above hands the payload straight to the
 * Receipt, so the envelope never appeared in a fixture and both readers were passing tests while
 * Finding nothing in production: the receipt said the reply never said whether the action landed,
 * While the hand's verdict sat in the text beside it, and the approval card lost the application
 * And window it was asking about.
 */
const envelope = (payload: unknown) => ({
  content: [{ type: 'text', text: JSON.stringify(payload) }],
});

test('a verdict inside the envelope is read, not missed', () => {
  assert.equal(
    actReceipt('desktop_act', click, envelope(verified('confirmed', 'the dialog is gone')))
      ?.outcome,
    'changed',
  );
  assert.equal(
    actReceipt('desktop_act', click, envelope(verified('contradicted', 'still there')))?.outcome,
    'unchanged',
  );
  assert.equal(
    actReceipt('desktop_act', click, { structuredContent: verified('uncertain', 'too dim') })
      ?.outcome,
    'unknown',
  );
});

test('an observation in the envelope names the app and window the approval asks about', async () => {
  let asked: DesktopAsk | undefined;
  const tools = desktopTools(
    {
      call: async (name: string) =>
        name === 'desktop_observe'
          ? envelope({ app: 'Finder', window: 'Desktop' })
          : envelope(verified('confirmed', 'the dialog is gone')),
    },
    {
      ask: async (ask) => {
        asked = ask;
        return { allow: true } as const;
      },
      now: () => 2_000,
    },
  );
  await tools.find((tool) => tool.name === 'desktop_observe')!.execute({});
  const result = (await tools.find((tool) => tool.name === 'desktop_act')!.execute(click)) as {
    receipt: { outcome: string };
  };
  assert.equal(result.receipt.outcome, 'changed', 'the act read its verdict from the envelope');
  assert.equal(asked?.seen?.app, 'Finder');
  assert.equal(asked?.seen?.window, 'Desktop');
});
