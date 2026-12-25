import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import test from 'node:test';
import { createHttpAnswerVerifier, spansPath } from '../src/server/answer-verifier.ts';
import { createReplyGate, ReplyNotVerified } from '../src/server/reply-gate.ts';
import { renderContexts, verifierRefusal } from '../src/shared/turn-gates.ts';

/*
 * The sixth gate is the first one that asks something outside the turn: a sentence about to be
 * called verified goes to the answer verifier with the rows it claims to come from, and a span the
 * rows do not support refuses the word. The sidecar is LettuceDetect on the loopback address; the
 * model is not run here, so the scores below are the ones it was measured at on 2026-12-24 (a
 * fabricated sentence at 0.95-0.98, formatting noise at 0.57-0.75) and the server is a stand-in
 * that answers in the shape it answers in.
 */
const rows = [
  {
    tool: 'bash',
    command: 'invoice list --paid',
    output: 'INV-1  1,240.00  paid\nINV-2  980.00  paid\nINV-3  1,500.00  open',
  },
];

async function sidecar(answer: (body: { answer: string }) => { spans: unknown[] }) {
  const seen: Array<{ contexts: string[]; answer: string; question: string }> = [];
  const server: Server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => (raw += chunk));
    request.on('end', () => {
      const body = JSON.parse(raw) as { contexts: string[]; answer: string; question: string };
      seen.push(body);
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(answer(body)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise((r) => server.close(r)),
  };
}

const fabricated = 'Verified: the fourth invoice, INV-4 for 1,240.00, is already paid.';
const trueNarration = 'Verified: INV-1, INV-2 and INV-3 are the invoices this turn listed.';

test('a narration that claims a fourth invoice the rows do not have is refused', async (t) => {
  const stub = await sidecar(({ answer }) => ({
    spans: answer.includes('INV-4')
      ? [
          {
            start: 10,
            end: 60,
            text: 'the fourth invoice, INV-4 for 1,240.00, is already paid',
            score: 0.96,
          },
        ]
      : [],
  }));
  t.after(() => stub.close());

  const gate = createReplyGate(undefined, createHttpAnswerVerifier({ url: stub.url }));
  gate.record(rows[0]!.tool, rows[0]!.output, rows[0]!.command);
  await assert.rejects(
    gate.check(fabricated, true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified &&
      /the fourth invoice, INV-4 for 1,240\.00, is already paid/.test(error.feedback) &&
      /0\.96/.test(error.feedback),
  );
});

test('the same rows carry a true narration', async (t) => {
  const stub = await sidecar(() => ({ spans: [] }));
  t.after(() => stub.close());

  const gate = createReplyGate(undefined, createHttpAnswerVerifier({ url: stub.url }));
  gate.record(rows[0]!.tool, rows[0]!.output, rows[0]!.command);
  assert.equal(await gate.check(trueNarration, true, true), trueNarration);
});

test('the rows reach the verifier with the numbers written the way the answer writes them', async (t) => {
  const stub = await sidecar(() => ({ spans: [] }));
  t.after(() => stub.close());

  const gate = createReplyGate(undefined, createHttpAnswerVerifier({ url: stub.url }));
  gate.record('bash', 'INV-1  1240.00  paid', 'invoice list --paid');
  await gate.check('Verified: INV-1 is 1,240.00 and paid.', true, true);
  assert.equal(stub.seen.length, 1);
  assert.match(stub.seen[0]!.contexts.join('\n'), /1,240\.00/);
});

test('formatting noise below the threshold does not refuse the sentence', () => {
  assert.equal(verifierRefusal([{ start: 0, end: 5, text: 'the row', score: 0.74 }]), undefined);
});

test('a verifier that was asked and did not answer is not a pass', async (t) => {
  const server = createServer((_request, response) => {
    response.statusCode = 500;
    response.end('no model loaded');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;

  const gate = createReplyGate(
    undefined,
    createHttpAnswerVerifier({ url: `http://127.0.0.1:${port}` }),
  );
  gate.record('bash', 'INV-1  1,240.00  paid', 'invoice list --paid');
  await assert.rejects(
    gate.check('Verified: INV-1 is paid.', true, true),
    (error: unknown) =>
      error instanceof ReplyNotVerified && /could not be reached/.test(error.feedback),
  );
});

test('with no verifier configured the row rule still holds and nothing is asked', async () => {
  const gate = createReplyGate();
  gate.record('bash', 'INV-1  1,240.00  paid', 'invoice list --paid');
  assert.equal(
    await gate.check('Verified: INV-1 is paid.', true, true),
    'Verified: INV-1 is paid.',
  );
});

test('the spans are posted to the path the sidecar serves', () => {
  assert.equal(spansPath, '/v1/lettucedetect/spans');
  assert.deepEqual(renderContexts(rows, 'Verified: INV-1 is 1,240.00.'), [
    'INV-1  1,240.00  paid\nINV-2  980.00  paid\nINV-3  1,500.00  open',
  ]);
});
