import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import pg from 'pg';
import { createLoopbackTelephony } from '../src/providers/telephony/loopback.ts';
import { outboundCallDecision } from '../src/server/calls.ts';
import type { ProviderUsageEvent } from '../src/ports/provider-usage.ts';
import { createVoiceCalls, voiceCallDigest, type VoiceCallPlan } from '../src/server/voice-call.ts';
import { createServerVoiceCalls, voiceCallsEnabled } from '../src/server/voice-call-service.ts';
import { callDisclosureLine } from '../src/server/gates.ts';
import { businessFactsSchema, receptionistReply } from '../src/server/receptionist.ts';
import { registerReceptionistDemo } from '../src/server/receptionist-demo.ts';
import { SpeechProviderError } from '../src/ports/speech.ts';

const facts = businessFactsSchema.parse({
  name: 'Sample Harbor Dental',
  hours: ['Monday to Friday 9:00 to 17:00'],
  services: [{ name: 'Cleaning', price: '$90' }],
  address: '200 Oak Avenue, Anytown',
  handoff: { contact: 'the front desk' },
});

const answering = (value: unknown) => async () => value;

test('receptionist answers only from cited business facts', async () => {
  const reply = await receptionistReply(
    facts,
    'How much is a cleaning?',
    answering({ topic: 'facts', answer: 'A cleaning is $90.', factKeys: ['services.0'] }),
  );
  assert.equal(reply.text, 'A cleaning is $90.');
  assert.equal(reply.handoff, undefined);
});

test('receptionist hands off instead of passing on invented details', async () => {
  const cases = [
    { topic: 'facts', answer: 'A cleaning is $75.', factKeys: ['services.0'] },
    { topic: 'facts', answer: 'We open at 8 on Saturdays.', factKeys: ['hours.0'] },
    { topic: 'facts', answer: 'Yes, we take walk-ins.', factKeys: [] },
    { topic: 'facts', answer: 'Parking is free.', factKeys: ['parking'] },
    { topic: 'unknown', answer: 'Probably yes.', factKeys: ['name'] },
    { answer: 'Not JSON the guard expects' },
  ];
  for (const value of cases) {
    const reply = await receptionistReply(facts, 'Question?', answering(value));
    assert.ok(reply.handoff, JSON.stringify(value));
    assert.ok(!reply.text.includes(String(value.answer)), JSON.stringify(value));
  }
});

test('receptionist refuses restricted topics and survives model failures', async () => {
  const restricted = await receptionistReply(
    facts,
    'Should I take antibiotics?',
    answering({ topic: 'restricted', answer: 'Yes, take them.', factKeys: ['name'] }),
  );
  assert.equal(restricted.handoff?.reason, 'restricted');
  assert.ok(!restricted.text.includes('take them'));
  const failed = await receptionistReply(facts, 'Are you open?', async () => {
    throw new Error('model offline');
  });
  assert.equal(failed.handoff?.reason, 'unavailable');
});

test('outbound calls reach real numbers only with an exact unused confirmation', () => {
  const policy = { enabled: true, allowlist: ['+1 202 555 0143'], testNumbers: ['+15555550199'] };
  const request = { to: '+12025550143', from: '+15555550100', purpose: 'Confirm booking' };
  assert.deepEqual(outboundCallDecision({ ...policy, enabled: false }, request), {
    allowed: false,
    reason: 'disabled',
  });
  assert.deepEqual(
    outboundCallDecision(policy, { ...request, to: '+12025550111' }, { ...request, used: false }),
    { allowed: false, reason: 'not_allowlisted' },
  );
  assert.deepEqual(outboundCallDecision(policy, request), {
    allowed: false,
    reason: 'needs_confirmation',
  });
  assert.deepEqual(
    outboundCallDecision(policy, request, { ...request, purpose: 'Sell upgrade', used: false }),
    { allowed: false, reason: 'confirmation_mismatch' },
  );
  assert.deepEqual(outboundCallDecision(policy, request, { ...request, used: true }), {
    allowed: false,
    reason: 'confirmation_used',
  });
  assert.deepEqual(outboundCallDecision(policy, request, { ...request, used: false }), {
    allowed: true,
    test: false,
    to: '+12025550143',
  });
  assert.deepEqual(outboundCallDecision(policy, { ...request, to: '+1 555 555 0199' }), {
    allowed: true,
    test: true,
    to: '+15555550199',
  });
});

test('loopback telephony reaches only its echo line and echoes audio until hangup', async () => {
  const telephony = createLoopbackTelephony();
  const [line] = await telephony.numbers();
  await assert.rejects(telephony.dial({ to: '+12025550143', from: line!.e164 }), /echo line/);
  const call = await telephony.dial({ to: '+15555550199', from: line!.e164 });
  call.send(new Uint8Array([1, 2]));
  call.send(new Uint8Array([3]));
  const received: number[] = [];
  const done = (async () => {
    for await (const frame of call.frames()) received.push(...frame);
  })();
  await new Promise((resolve) => setTimeout(resolve, 10));
  await call.hangup();
  await done;
  assert.deepEqual(received, [1, 2, 3]);
  assert.equal(call.state(), 'ended');
  assert.throws(() => call.send(new Uint8Array([4])), /ended/);
});

function loopbackCalls(policy?: Partial<{ enabled: boolean; allowlist: string[] }>) {
  const telephony = createLoopbackTelephony();
  const approvals = new Set<string>();
  const claimed = new Set<string>();
  const usage: ProviderUsageEvent[] = [];
  const calls = createVoiceCalls({
    telephony,
    policy: { enabled: true, allowlist: [], testNumbers: telephony.testNumbers, ...policy },
    from: '+15555550100',
    approved: async (digest) => approvals.has(digest),
    claim: async (digest) => !claimed.has(digest) && Boolean(claimed.add(digest)),
    report: (event) => usage.push(event),
    pricePerMinuteUsd: () => 0.01,
  });
  const approve = (plan: VoiceCallPlan) => approvals.add(voiceCallDigest(plan));
  return { calls, approve, usage };
}

const echoCall = {
  to: '+15555550199',
  purpose: 'Test the call path',
  script: 'Say hello and end the call.',
  maxMinutes: 2,
};

test('one call path: approval, policy, single use, then dial on loopback', async () => {
  const { calls, approve, usage } = loopbackCalls();
  const asked = await calls.place(echoCall);
  assert.equal(asked.status, 'needs_approval');
  approve(asked.plan);
  assert.equal(asked.plan.opening, callDisclosureLine.en);
  assert.equal(asked.plan.from, '+15555550100');
  const placed = await calls.place(echoCall);
  assert.equal(placed.status, 'started');
  if (placed.status !== 'started') return;
  placed.call.session.send(new Uint8Array([7]));
  const heard: number[] = [];
  const reading = (async () => {
    for await (const frame of placed.call.session.frames()) heard.push(...frame);
  })();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(await placed.call.hangup(), 'completed');
  await reading;
  assert.deepEqual(heard, [7]);
  assert.deepEqual(await calls.place(echoCall), {
    status: 'refused',
    plan: asked.plan,
    reason: 'confirmation_used',
  });
  assert.equal(usage.length, 1);
  assert.equal(usage[0]!.operation, 'voice_call');
  assert.equal(usage[0]!.provider, 'loopback');
  assert.equal(usage[0]!.status, 'succeeded');
  assert.equal(usage[0]!.costUsd, 0);
  assert.equal(usage[0]!.pricing, 'reported');
  assert.equal(usage[0]!.estimateUsd, 0.02);
});

test('call policy refuses disabled calls and numbers off the allowlist before dialing', async () => {
  const off = loopbackCalls({ enabled: false });
  off.approve((await off.calls.place(echoCall)).plan);
  assert.equal(((await off.calls.place(echoCall)) as { reason?: string }).reason, 'disabled');
  const strict = loopbackCalls();
  const real = { ...echoCall, to: '+12025550143' };
  strict.approve((await strict.calls.place(real)).plan);
  assert.equal(((await strict.calls.place(real)) as { reason?: string }).reason, 'not_allowlisted');
  assert.equal(off.usage.length + strict.usage.length, 0);
});

test('a call hangs up at its time limit and logs its duration', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { calls, approve, usage } = loopbackCalls();
  approve((await calls.place(echoCall)).plan);
  const placed = await calls.place(echoCall);
  assert.equal(placed.status, 'started');
  if (placed.status !== 'started') return;
  t.mock.timers.tick(2 * 60_000 - 1);
  assert.equal(placed.call.session.state(), 'answered');
  t.mock.timers.tick(1);
  assert.equal(await placed.call.ended, 'time_limit');
  assert.equal(placed.call.session.state(), 'ended');
  assert.equal(usage.length, 1);
  assert.equal(usage[0]!.durationMs, 2 * 60_000);
});

test('a stopped call hangs up and is logged as cancelled', async () => {
  const { calls, approve, usage } = loopbackCalls();
  approve((await calls.place(echoCall)).plan);
  const stop = new AbortController();
  const placed = await calls.place(echoCall, stop.signal);
  assert.equal(placed.status, 'started');
  if (placed.status !== 'started') return;
  stop.abort();
  assert.equal(await placed.call.ended, 'cancelled');
  assert.equal(placed.call.session.state(), 'ended');
  assert.equal(usage[0]!.status, 'cancelled');
});

function stoppableServerCalls() {
  const usage: ProviderUsageEvent[] = [];
  const approved = new Set<string>();
  const claimed = new Set<string>();
  let held = 0;
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.startsWith('SELECT id,args FROM approvals'))
        return {
          rows: approved.has(String(params[1]))
            ? [{ id: `approval-${params[1]}`, args: echoCall }]
            : [],
        };
      if (sql.startsWith('UPDATE approvals')) {
        const fresh = !claimed.has(String(params[0]));
        claimed.add(String(params[0]));
        return { rows: [], rowCount: fresh ? 1 : 0 };
      }
      return assert.fail(`unexpected query: ${sql}`);
    },
  } as unknown as pg.Pool;
  const calls = createServerVoiceCalls({
    telephony: createLoopbackTelephony(),
    pool,
    ownerId: 'voice-owner',
    review: async () => ({ truthful: true }),
    record: (event) => usage.push(event),
    lane: async () => {
      if (held >= 1) return undefined;
      held += 1;
      return async () => {
        held -= 1;
      };
    },
  });
  const turn = () => {
    const ref = { turnId: randomUUID(), sourceMessageId: null };
    approved.add(ref.turnId);
    return ref;
  };
  return { calls, usage, turn, held: () => held };
}

test('stopping the turn that placed a call hangs it up, frees the lane and logs it once', async () => {
  const { calls, usage, turn, held } = stoppableServerCalls();
  const first = turn();
  const stopFirst = new AbortController();
  const placed = await calls.place(echoCall, first, stopFirst.signal);
  assert.equal(placed.status, 'started');
  if (placed.status !== 'started') return;
  assert.equal(held(), 1);
  assert.equal(await calls.hangup([randomUUID()]), 0);
  assert.equal(placed.call.session.state(), 'answered');
  stopFirst.abort();
  assert.equal(await placed.call.ended, 'cancelled');
  assert.equal(placed.call.session.state(), 'ended');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(held(), 0);
  assert.equal(usage.length, 1);
  assert.equal(usage[0]!.status, 'cancelled');
  assert.equal(usage[0]!.turnId, first.turnId);
  assert.ok(usage[0]!.durationMs < echoCall.maxMinutes * 60_000);
  assert.equal(await calls.hangup(), 0);
  assert.equal(usage.length, 1);
});

test('the owner Stop hangs up a call that outlived its turn, and a finished call stays as it was', async () => {
  const { calls, usage, turn, held } = stoppableServerCalls();
  const first = turn();
  const placed = await calls.place(echoCall, first, new AbortController().signal);
  assert.equal(placed.status, 'started');
  if (placed.status !== 'started') return;
  assert.equal(await calls.hangup([randomUUID()]), 0);
  assert.equal(placed.call.session.state(), 'answered');
  assert.equal(await calls.hangup(), 1);
  assert.equal(await placed.call.ended, 'cancelled');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(held(), 0);
  assert.equal(usage.length, 1);
  assert.equal(usage[0]!.status, 'cancelled');

  const second = turn();
  const done = await calls.place(echoCall, second);
  assert.equal(done.status, 'started');
  if (done.status !== 'started') return;
  assert.equal(await done.call.hangup(), 'completed');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await calls.hangup([second.turnId]), 0);
  assert.equal(held(), 0);
  assert.equal(usage.length, 2);
  assert.equal(usage[1]!.status, 'succeeded');
});

test('server voice calls stay off unless MUTE_VOICE_CALLS is on and wire only the loopback line', async () => {
  assert.equal(voiceCallsEnabled({}), false);
  assert.equal(voiceCallsEnabled({ MUTE_VOICE_CALLS: 'true' }), false);
  assert.equal(voiceCallsEnabled({ MUTE_VOICE_CALLS: 'on' }), true);
  const pool = {
    query: async () => assert.fail('no database use without a wired line'),
  } as unknown as pg.Pool;
  const usage: ProviderUsageEvent[] = [];
  const base = {
    pool,
    ownerId: 'voice-owner',
    review: async () => assert.fail('no review without a wired line'),
    record: (event: ProviderUsageEvent) => usage.push(event),
  };
  const loopback = createLoopbackTelephony();
  const paid = {
    ...loopback,
    id: 'paid-line',
    dial: async () => assert.fail('only the loopback line may dial'),
  };
  for (const calls of [
    createServerVoiceCalls(base),
    createServerVoiceCalls({ ...base, telephony: paid }),
  ]) {
    assert.equal(calls.enabled, false);
    const turn = { turnId: randomUUID(), sourceMessageId: null };
    assert.equal((await calls.place(echoCall, turn)).status, 'unavailable');
    await assert.rejects(calls.execute(echoCall, turn), (error: Error & { notRun?: boolean }) => {
      assert.match(error.message, /off/);
      return error.notRun === true;
    });
    assert.throws(() => calls.preflight({ ...echoCall, to: '12345' }));
  }
  assert.equal(createServerVoiceCalls({ ...base, telephony: loopback }).enabled, true);
  assert.equal(usage.length, 0);
});

test(
  'server voice calls use one approval row once and log the call in the usage ledger',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const { createLedger } = await import('../src/server/ledger.ts');
    const schema = `test_voice_calls_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const pool = new pg.Pool({ connectionString: url.toString() });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    await pool.query(`CREATE TABLE turns (id uuid PRIMARY KEY, owner_id text NOT NULL, started_at timestamptz, first_token_at timestamptz);
      CREATE TABLE messages (id uuid PRIMARY KEY, owner_id text NOT NULL, role text NOT NULL, text text NOT NULL);
      CREATE TABLE approvals (
        id uuid PRIMARY KEY, owner_id text NOT NULL, execution_turn_id uuid REFERENCES turns(id),
        action text NOT NULL, args jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', details jsonb
      );`);
    const ownerId = 'voice-owner';
    const ledger = createLedger({ pool, ownerId });
    await ledger.initialize();
    const dialed: string[] = [];
    const loopback = createLoopbackTelephony();
    const reviewed: unknown[] = [];
    let truthful = true;
    const calls = createServerVoiceCalls({
      telephony: {
        ...loopback,
        dial: async (request, signal) => {
          dialed.push(request.to);
          return loopback.dial(request, signal);
        },
      },
      pool,
      ownerId,
      review: async (_instructions, input) => {
        reviewed.push(input);
        return truthful ? { truthful: true } : { truthful: false, problem: 'Unsupported claim.' };
      },
      record: ledger.recordUsage,
    });
    const approvedTurn = async (args: Record<string, unknown>) => {
      const turnId = randomUUID();
      const messageId = randomUUID();
      const approvalId = randomUUID();
      await pool.query('INSERT INTO turns(id,owner_id) VALUES($1,$2)', [turnId, ownerId]);
      await pool.query("INSERT INTO messages(id,owner_id,role,text) VALUES($1,$2,'user',$3)", [
        messageId,
        ownerId,
        'Call the loopback echo line to test the call path.',
      ]);
      await pool.query(
        "INSERT INTO approvals(id,owner_id,execution_turn_id,action,args,status) VALUES($1,$2,$3,'NOD_voice_call',$4,'executing')",
        [approvalId, ownerId, turnId, args],
      );
      return { turnId, sourceMessageId: messageId, approvalId };
    };

    const stranger = { turnId: randomUUID(), sourceMessageId: null };
    assert.equal((await calls.place(echoCall, stranger)).status, 'needs_approval');
    const turn = await approvedTurn(echoCall);
    assert.equal(
      (await calls.place({ ...echoCall, script: 'Ask for a refund.' }, turn)).status,
      'needs_approval',
    );
    assert.equal(dialed.length, 0);

    const results = await Promise.all([calls.place(echoCall, turn), calls.place(echoCall, turn)]);
    assert.deepEqual(results.map((result) => result.status).sort(), ['refused', 'started']);
    assert.deepEqual(
      results.flatMap((result) => (result.status === 'refused' ? [result.reason] : [])),
      ['confirmation_used'],
    );
    assert.deepEqual(dialed, ['+15555550199']);
    const placed = results.find((result) => result.status === 'started');
    if (placed?.status !== 'started') return assert.fail('one call should start');
    assert.equal(placed.plan.opening, callDisclosureLine.en);
    assert.equal(placed.plan.from, '+15555550100');
    assert.ok(
      reviewed.some((input) =>
        JSON.stringify(input).includes('Call the loopback echo line to test the call path.'),
      ),
    );
    assert.equal(await placed.call.hangup(), 'completed');
    await ledger.flush();
    const { rows: claimed } = await pool.query('SELECT details FROM approvals WHERE id=$1', [
      turn.approvalId,
    ]);
    assert.equal(claimed[0].details.voiceCallClaim, voiceCallDigest(placed.plan));
    const { rows: logged } = await pool.query(
      'SELECT cost_usd,details FROM model_usage WHERE owner_id=$1 AND turn_id=$2',
      [ownerId, turn.turnId],
    );
    assert.equal(logged.length, 1);
    assert.equal(logged[0].cost_usd, 0);
    assert.equal(logged[0].details.operation, 'voice_call');
    assert.equal(logged[0].details.provider, 'loopback');
    assert.equal(logged[0].details.status, 'succeeded');

    await pool.query("UPDATE approvals SET status='completed' WHERE id=$1", [turn.approvalId]);
    assert.equal((await calls.place(echoCall, turn)).status, 'needs_approval');

    truthful = false;
    const doubted = await approvedTurn(echoCall);
    await assert.rejects(
      calls.execute(echoCall, doubted),
      (error: Error & { gate?: string; notRun?: boolean }) =>
        error.gate === 'honesty' && error.notRun === true,
    );
    const { rows: unused } = await pool.query('SELECT details FROM approvals WHERE id=$1', [
      doubted.approvalId,
    ]);
    assert.equal(unused[0].details, null);
    assert.equal(dialed.length, 1);
  },
);

function demoApp(
  enabled: boolean,
  review = answering({ topic: 'unknown', answer: null, factKeys: [] }),
) {
  const spoken: string[] = [];
  const app = Fastify();
  registerReceptionistDemo(app, {
    enabled,
    review,
    facts,
    speech: {
      configured: true,
      transcriptionConfigured: false,
      remoteTranscriptionConfigured: false,
      transcribe: async () => '',
      synthesize: async (text) => {
        spoken.push(text);
        return { bytes: Buffer.from('RIFF'), mimeType: 'audio/wav', fileName: 'reply.wav' };
      },
    },
  });
  return { app, spoken };
}

test('receptionist demo stays off unless enabled', async () => {
  const { app, spoken } = await demoApp(false);
  const view = await app.inject({ method: 'GET', url: '/api/receptionist-demo' });
  assert.equal(view.json().enabled, false);
  for (const url of ['/api/receptionist-demo/ask', '/api/receptionist-demo/speak']) {
    const response = await app.inject({ method: 'POST', url, payload: { text: 'Hello' } });
    assert.equal(response.statusCode, 404);
  }
  assert.deepEqual(spoken, []);
});

test('receptionist demo speaks only replies it gave', async () => {
  const { app, spoken } = await demoApp(true);
  const asked = await app.inject({
    method: 'POST',
    url: '/api/receptionist-demo/ask',
    payload: { text: 'Do you do braces?' },
  });
  const answer = asked.json();
  assert.equal(answer.handoff, true);
  const refused = await app.inject({
    method: 'POST',
    url: '/api/receptionist-demo/speak',
    payload: { text: 'Your appointment is free today.' },
  });
  assert.equal(refused.statusCode, 400);
  const played = await app.inject({
    method: 'POST',
    url: '/api/receptionist-demo/speak',
    payload: { text: answer.text },
  });
  assert.equal(played.statusCode, 200);
  assert.deepEqual(spoken, [answer.text]);
});

test('receptionist demo answers a visitor in plain words when audio fails', async () => {
  const app = Fastify();
  await app.register(multipart);
  registerReceptionistDemo(app, {
    enabled: true,
    review: answering({ topic: 'unknown', answer: null, factKeys: [] }),
    facts,
    speech: {
      configured: true,
      transcriptionConfigured: true,
      remoteTranscriptionConfigured: true,
      transcribe: async () => {
        throw new SpeechProviderError(
          'whisper-cli failed: OpenAI returned 401 unauthorized for gpt-4o-transcribe',
        );
      },
      synthesize: async () => {
        throw new SpeechProviderError(
          'elevenlabs failed: 429 too many requests for eleven_multilingual_v2',
        );
      },
    },
  });
  const boundary = 'fixture-boundary';
  const payload = Buffer.from(
    [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="question.webm"',
      'Content-Type: audio/webm',
      '',
      'fixture-audio',
      `--${boundary}--`,
      '',
    ].join('\r\n'),
  );
  const listened = await app.inject({
    method: 'POST',
    url: '/api/receptionist-demo/listen',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  assert.equal(listened.statusCode, 503);
  assert.equal(
    listened.json().error,
    'Voice input is not available right now. Type your question instead.',
  );
  const asked = await app.inject({
    method: 'POST',
    url: '/api/receptionist-demo/ask',
    payload: { text: 'Are you open on Sunday?' },
  });
  const failed = await app.inject({
    method: 'POST',
    url: '/api/receptionist-demo/speak',
    payload: { text: asked.json().text },
  });
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.json().error, 'Voice answers are not available right now.');
  for (const body of [listened.body, failed.body])
    for (const leak of [
      'whisper',
      'OpenAI',
      'elevenlabs',
      'gpt-4o',
      'eleven_multilingual',
      'Settings',
    ])
      assert.ok(!body.includes(leak), `${leak} reached a visitor: ${body}`);
});

test('the demo switch and its environment name stay off the visitor surface', async () => {
  const app = Fastify();
  registerReceptionistDemo(app, {
    enabled: false,
    review: answering({ topic: 'unknown', answer: null, factKeys: [] }),
    facts,
  });
  const asked = await app.inject({
    method: 'POST',
    url: '/api/receptionist-demo/ask',
    payload: { text: 'Hello' },
  });
  assert.equal(asked.statusCode, 404);
  assert.equal(asked.json().error, 'The receptionist demo is off.');
});
