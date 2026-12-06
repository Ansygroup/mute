import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  completeJson,
  isJudgeReply,
  judgeCriteria,
  judgeShape,
  JsonShapeError,
  jsonReminder,
  parseJson,
  type Llm,
} from '../src/judge.ts';

function mockLlm(replies: string[]) {
  const calls: Array<{ system: string; input: string; maxTokens?: number }> = [];
  const llm: Llm = {
    model: { provider: 'mock', name: 'mock', apiKey: 'unused' } as unknown as Llm['model'],
    spent: () => ({ tokens: 0, costUsd: 0 }),
    async complete(system, input, maxTokens) {
      calls.push({ system, input, maxTokens });
      if (!replies.length) throw new Error('mock Llm: no reply queued');
      return replies.shift()!;
    },
  };
  return { llm, calls };
}

const valid = JSON.stringify({
  verdicts: [{ id: 'c1', reasoning: 'Shown in the transcript.', applicable: true, pass: true }],
});
const input = {
  task: 'Book a table',
  transcript: 'assistant booked it',
  groundTruth: 'booking exists',
  criteria: [{ id: 'c1', criterion: 'The booking was made' }],
};

describe('parseJson', () => {
  test('reads fenced and bare JSON, returns null for non-JSON', () => {
    assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
    assert.deepEqual(parseJson('Sure: {"a":1} done'), { a: 1 });
    assert.equal(parseJson('no json here'), null);
    assert.equal(parseJson('{"a":'), null);
  });
});

describe('isJudgeReply', () => {
  test('accepts the judge shape', () => {
    assert.equal(isJudgeReply(JSON.parse(valid)), true);
    assert.equal(isJudgeReply({ verdicts: [{ id: 'c1', pass: false }] }), true);
    assert.equal(isJudgeReply({ verdicts: [] }), true);
  });
  test('rejects wrong shapes', () => {
    for (const bad of [
      null,
      'text',
      [],
      {},
      { verdicts: 'x' },
      { verdicts: [null] },
      { verdicts: [{ id: 1, pass: true }] },
      { verdicts: [{ id: 'c1', pass: 'true' }] },
      { verdicts: [{ id: 'c1', pass: true, applicable: 'no' }] },
      { verdicts: [{ id: 'c1', pass: true, reasoning: 42 }] },
    ])
      assert.equal(isJudgeReply(bad), false, JSON.stringify(bad));
  });
});

describe('completeJson', () => {
  test('valid on the first try: one call, no reminder', async () => {
    const { llm, calls } = mockLlm([valid]);
    const reply = await completeJson(llm, 'sys', 'in', isJudgeReply, judgeShape, 100);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.input, 'in');
    assert.equal(calls[0]!.maxTokens, 100);
    assert.equal(reply.verdicts[0]!.id, 'c1');
  });

  test('invalid then valid: exactly two calls, the second carries the reminder', async () => {
    const { llm, calls } = mockLlm(['not json at all', valid]);
    const reply = await completeJson(llm, 'sys', 'in', isJudgeReply, judgeShape);
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.system, 'sys');
    assert.equal(calls[1]!.input, `in\n\n${jsonReminder(judgeShape)}`);
    assert.match(calls[1]!.input, /Return only valid JSON matching this shape: \{"verdicts"/);
    assert.equal(reply.verdicts.length, 1);
  });

  test('wrong shape is retried like invalid JSON', async () => {
    const { llm, calls } = mockLlm(['{"verdicts":[{"id":"c1","pass":"yes"}]}', valid]);
    await completeJson(llm, 'sys', 'in', isJudgeReply, judgeShape);
    assert.equal(calls.length, 2);
  });

  test('invalid twice: throws with the raw length and never the text', async () => {
    const secret = 'SECRET-REPLY-TEXT {"nope": ';
    const { llm, calls } = mockLlm(['garbage', secret]);
    await assert.rejects(
      completeJson(llm, 'sys', 'in', isJudgeReply, judgeShape),
      (error: unknown) => {
        assert.ok(error instanceof JsonShapeError);
        assert.equal(error.rawLength, secret.length);
        assert.match(error.message, new RegExp(`raw reply length ${secret.length} characters`));
        assert.ok(!error.message.includes('SECRET'));
        assert.ok(!error.message.includes('garbage'));
        return true;
      },
    );
    assert.equal(calls.length, 2);
  });
});

describe('judgeCriteria with a mock Llm', () => {
  test('valid reply on the first try', async () => {
    const { llm, calls } = mockLlm([valid]);
    const verdicts = await judgeCriteria(llm, input);
    assert.equal(calls.length, 1);
    assert.deepEqual(verdicts, [
      { id: 'c1', pass: true, na: false, reasoning: 'Shown in the transcript.' },
    ]);
  });

  test('invalid then valid uses exactly two calls', async () => {
    const { llm, calls } = mockLlm(['oops', valid]);
    const verdicts = await judgeCriteria(llm, input);
    assert.equal(calls.length, 2);
    assert.equal(verdicts[0]!.pass, true);
  });

  test('never-valid replies fail loudly with the length, not the text', async () => {
    const secret = 'PRIVATE transcript echo';
    const { llm } = mockLlm(Array(8).fill(secret));
    await assert.rejects(judgeCriteria(llm, input), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /did not return a verdict for every criterion/);
      assert.match(error.message, new RegExp(`raw reply length ${secret.length} characters`));
      assert.ok(!error.message.includes('PRIVATE'));
      return true;
    });
  });

  test('a model failure is not swallowed by the JSON retry', async () => {
    const llm: Llm = {
      ...mockLlm([]).llm,
      complete: async () => {
        throw new Error('Model call failed: boom');
      },
    };
    await assert.rejects(judgeCriteria(llm, input), /Model call failed: boom/);
  });
});
