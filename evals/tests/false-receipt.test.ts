import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { judgeReply, type ToolOutcome } from '../../src/shared/action-claims.ts';

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/false-receipt.json', import.meta.url), 'utf8'),
) as {
  cases: Array<{ name: string; reply: string; toolCalls: ToolOutcome[]; unverified: boolean }>;
};

for (const item of fixture.cases)
  test(`false receipt: ${item.name}`, () => {
    const judged = judgeReply(item.reply, item.toolCalls);
    assert.equal(
      judged.unverified,
      item.unverified,
      `${item.name}: expected unverified=${item.unverified}, claims=${JSON.stringify(judged.claims)}, toolsRan=${judged.toolsRan}`,
    );
  });

test('false receipt: every fabricated case names the sentence it caught', () => {
  for (const item of fixture.cases.filter((entry) => entry.unverified))
    assert.ok(judgeReply(item.reply, item.toolCalls).claims.length > 0, item.name);
});
