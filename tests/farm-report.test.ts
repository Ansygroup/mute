import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  farmAnswerLines,
  farmReport,
  runTerminalState,
  type FarmRunFact,
  type WorkerFact,
} from '../src/server/farm/report.ts';

const run: FarmRunFact = {
  id: 'run-1',
  state: 'done',
  startedAt: 1_000,
  finishedAt: 7_000,
  budgetUsd: 1,
};

function worker(id: string, overrides: Partial<WorkerFact> = {}): WorkerFact {
  return {
    taskId: id,
    title: `Work ${id}`,
    taskState: 'done',
    result: `Result ${id}`,
    turn: {
      status: 'succeeded',
      startedAt: 1_000,
      finishedAt: 3_000,
      promptTokens: 100,
      completionTokens: 20,
    },
    costUsd: 0.01,
    ...overrides,
  };
}

describe('the one answer a farm gives', () => {
  test('ten workers come back as one answer with four sections', () => {
    const facts = [
      ...Array.from({ length: 6 }, (_, index) => worker(`a${index}`)),
      worker('failed', {
        taskState: 'cancelled',
        turn: {
          status: 'failed',
          startedAt: 1_000,
          finishedAt: 2_000,
          promptTokens: 50,
          completionTokens: 0,
          error: 'The site was down.',
        },
      }),
      worker('asking', {
        taskState: 'open',
        turn: {
          status: 'waiting',
          startedAt: 1_000,
          finishedAt: 2_500,
          promptTokens: 50,
          completionTokens: 5,
        },
      }),
      worker('stopped', {
        taskState: 'open',
        turn: {
          status: 'cancelled',
          startedAt: 1_000,
          finishedAt: 1_500,
          promptTokens: 10,
          completionTokens: 0,
        },
      }),
      worker('running', {
        taskState: 'open',
        turn: {
          status: 'running',
          startedAt: 6_000,
          finishedAt: null,
          promptTokens: null,
          completionTokens: null,
        },
      }),
    ];
    const answer = farmReport({ ...run, state: 'running' }, facts, 8_000);
    assert.equal(answer.totals.done, 6);
    assert.equal(answer.totals.failed, 1);
    assert.equal(answer.totals.needsYou, 2);
    assert.equal(answer.totals.running, 1);
    assert.match(answer.headline, /6 of 10 done/);
    assert.match(answer.headline, /1 failed/);
    assert.match(answer.headline, /1 still running/);
    assert.match(answer.headline, /2 need you/);
    assert.equal(answer.failed[0]?.why, 'The site was down.');
    assert.match(
      answer.needsYou.find((one) => one.taskId === 'stopped')?.why ?? '',
      /Stopped before it finished/,
    );
  });

  test('a worker whose turn ended without closing its task is a question, not a result', () => {
    const answer = farmReport(
      { ...run, state: 'running' },
      [worker('open', { taskState: 'open' })],
      7_000,
    );
    assert.equal(answer.finished.length, 0);
    assert.equal(answer.totals.needsYou, 1);
    assert.match(answer.needsYou[0]?.why ?? '', /without closing its task/);
  });

  test('a cancelled task is never finished, however its turn ended', () => {
    const answer = farmReport(
      { ...run, state: 'running' },
      [worker('a'), worker('gone', { taskState: 'cancelled' })],
      7_000,
    );
    assert.equal(answer.totals.done, 1);
    assert.equal(answer.totals.needsYou, 1);
    assert.match(answer.needsYou[0]?.why ?? '', /task was cancelled/);
  });

  test('a closed task with no recorded result is not evidence of finishing', () => {
    const answer = farmReport(
      { ...run, state: 'running' },
      [worker('empty', { result: undefined })],
      7_000,
    );
    assert.equal(answer.totals.done, 0);
    assert.equal(answer.totals.needsYou, 1);
    assert.match(answer.needsYou[0]?.why ?? '', /without recording a result/);
  });

  test('a fallen worker closes the run failed, never done', () => {
    const fallen = worker('fallen', {
      taskState: 'cancelled',
      turn: {
        status: 'failed',
        startedAt: 1_000,
        finishedAt: 2_000,
        promptTokens: 50,
        completionTokens: 0,
        error: 'The site was down.',
      },
    });
    assert.equal(
      runTerminalState({ ...run, state: 'running' }, [worker('a'), fallen], 7_000),
      'failed',
    );
    assert.equal(
      runTerminalState({ ...run, state: 'running' }, [worker('a'), worker('b')], 7_000),
      'done',
    );
    // The owner's stop outranks the outcome, and an item nobody started is not done.
    assert.equal(
      runTerminalState({ ...run, state: 'stopping' }, [worker('a'), fallen], 7_000),
      'stopped',
    );
    assert.equal(
      runTerminalState(
        { ...run, state: 'running' },
        [worker('a'), { taskId: 'b', title: 'Work b', taskState: 'open', costUsd: 0 }],
        7_000,
      ),
      'failed',
    );
  });

  test('a run that has stopped leaves no worker marked as still running', () => {
    const answer = farmReport(
      { ...run, state: 'stopped', stoppedBy: 'The run reached its ceiling.' },
      [
        worker('a'),
        worker('b', {
          taskState: 'open',
          turn: {
            status: 'cancelled',
            startedAt: 1,
            finishedAt: 2,
            promptTokens: 1,
            completionTokens: 1,
          },
        }),
      ],
      9_000,
    );
    assert.equal(answer.totals.running, 0);
    assert.equal(answer.totals.needsYou, 1);
    assert.match(answer.headline, /reached its ceiling/);
  });

  test('the answer counts what the workers spent and what the overlap saved', () => {
    const answer = farmReport(run, [worker('a'), worker('b'), worker('c')], 7_000);
    assert.equal(answer.totals.tokens, 360);
    assert.equal(answer.totals.workMs, 6_000);
    assert.equal(answer.totals.runMs, 6_000);
    assert.equal(answer.totals.savedMs, 0);
    const long = (id: string) =>
      worker(id, {
        turn: {
          status: 'succeeded',
          startedAt: 1_000,
          finishedAt: 41_000,
          promptTokens: 100,
          completionTokens: 20,
        },
      });
    const overlapped = farmReport(
      { ...run, startedAt: 1_000, finishedAt: 31_000 },
      [long('a'), long('b'), long('c')],
      30_000,
    );
    assert.equal(overlapped.totals.savedMs, 90_000);
    assert.match(overlapped.headline, /It took 30s for 2m 0s of work/);
  });

  test('the answer reads as one reply, not ten reports', () => {
    const answer = farmReport(run, [worker('a'), worker('b')], 7_000);
    const lines = farmAnswerLines(answer);
    assert.equal(lines.length, 3);
    assert.match(lines[0] ?? '', /2 of 2 done/);
  });
});
