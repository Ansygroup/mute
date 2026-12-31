import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  fanOutRefusal,
  marginalWorker,
  refusalLine,
  startRefusal,
  type RunBounds,
} from '../src/server/farm/bounds.ts';

const bounds: RunBounds = { budgetUsd: 0.5, workers: 3, deadlineAt: Date.now() + 600_000 };

describe('the bounds of a farm run', () => {
  test('a call with no price stops the run rather than counting as free', () => {
    assert.equal(
      startRefusal(bounds, {
        spentUsd: 0,
        unpricedCalls: 1,
        started: 1,
        items: 3,
        now: Date.now(),
      }),
      'unpriced',
    );
    assert.match(refusalLine('unpriced', bounds, 1), /1 call with no recorded price/);
  });

  test('a fresh run may start a worker', () => {
    assert.equal(
      startRefusal(bounds, {
        spentUsd: 0,
        unpricedCalls: 0,
        started: 0,
        items: 3,
        now: Date.now(),
      }),
      undefined,
    );
  });

  test('the ceiling stops the run before its next worker, not after', () => {
    assert.equal(
      startRefusal(bounds, {
        spentUsd: 0.5,
        unpricedCalls: 0,
        started: 1,
        items: 3,
        now: Date.now(),
      }),
      'spent',
    );
  });

  test('the deadline stops the run even with money left', () => {
    assert.equal(
      startRefusal(bounds, {
        spentUsd: 0,
        unpricedCalls: 0,
        started: 0,
        items: 3,
        now: bounds.deadlineAt,
      }),
      'deadline',
    );
  });

  test('a run whose items all have a worker starts no more', () => {
    assert.equal(
      startRefusal(bounds, {
        spentUsd: 0,
        unpricedCalls: 0,
        started: 3,
        items: 3,
        now: Date.now(),
      }),
      'full',
    );
  });

  test('a run that is stopping starts nothing', () => {
    assert.equal(
      startRefusal(
        bounds,
        { spentUsd: 0, unpricedCalls: 0, started: 1, items: 3, now: Date.now() },
        'stopping',
      ),
      'stopped',
    );
  });

  test('each refusal says in words what stopped the run', () => {
    assert.match(refusalLine('spent', bounds), /ceiling/);
    assert.match(refusalLine('deadline', bounds), /time limit/);
    assert.match(refusalLine('full', bounds), /Every item/);
  });
});

describe('the marginal cost of the next worker', () => {
  test('under the lane cap a worker costs its own spend and no wall time', () => {
    const line = marginalWorker({
      laneCap: 4,
      workers: 3,
      medianTaskUsd: 0.02,
      medianTaskMs: 2_837,
    });
    assert.match(line, /no wall time/);
  });

  test('past the lane cap a worker delays everything behind it', () => {
    const line = marginalWorker({
      laneCap: 4,
      workers: 4,
      medianTaskUsd: 0.02,
      medianTaskMs: 2_837,
    });
    assert.match(line, /pushes a full 3s/);
  });
});

describe('when the farm refuses to fan out', () => {
  const item = (id: string, dependsOn: string[] = []) => ({ id, title: id, dependsOn });

  test('one item is a task, not a farm', () => {
    assert.match(
      fanOutRefusal({ items: [item('a')], bounds, medianTaskUsd: 0.01 }) ?? '',
      /One item is one task/,
    );
  });

  test('a chain is not a split', () => {
    assert.match(
      fanOutRefusal({ items: [item('a'), item('b', ['a'])], bounds, medianTaskUsd: 0.01 }) ?? '',
      /wait on another item/,
    );
  });

  test('a ceiling that cannot cover every item is refused before any token is spent', () => {
    assert.match(
      fanOutRefusal({
        items: [item('a'), item('b'), item('c')],
        bounds: { budgetUsd: 0.01, workers: 3, deadlineAt: bounds.deadlineAt },
        medianTaskUsd: 0.02,
      }) ?? '',
      /ceiling would cut workers off/,
    );
  });

  test('independent items with room in the ceiling fan out', () => {
    assert.equal(
      fanOutRefusal({ items: [item('a'), item('b'), item('c')], bounds, medianTaskUsd: 0.02 }),
      undefined,
    );
  });
});
