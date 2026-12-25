import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  REPEATED_FAILURE_LIMIT,
  failureKey,
  localTable,
  type FailureTable,
} from '../src/runtime/repeated-failure.ts';
import { NativeTable, loadAddon } from '../src/runtime/repeated-failure-native.ts';

/**
 * The cases both tables read. This side derives the key from the error the way the turn does and
 * checks it against the key the case file records, then compares verdicts; the Rust side
 * (`crates/repeated-failure/tests/cases.rs`) takes the recorded key and compares the same verdicts.
 * A change to either table that the other does not share fails one of the two.
 */
interface CaseEvent {
  kind: 'fail' | 'ok';
  tool: string;
  key?: string;
  verdict?: 'continue' | 'stop';
  error?: { code?: string; message: string };
}

interface Case {
  name: string;
  events: CaseEvent[];
}

const file: { limit: number; cases: Case[] } = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('./fixtures/repeated-failure-cases.json', import.meta.url)),
    'utf8',
  ),
);

const cases = file.cases;

test('the case file states the threshold this build ships', () => {
  assert.equal(
    file.limit,
    REPEATED_FAILURE_LIMIT,
    'the shared cases and the TypeScript table disagree about how many repeats stop a turn',
  );
});

function errorOf(event: CaseEvent): Error {
  const message = event.error?.message ?? '';
  return Object.assign(new Error(message), event.error?.code ? { code: event.error.code } : {});
}

const verdictOf = (count: number) => (count >= REPEATED_FAILURE_LIMIT ? 'stop' : 'continue');

function verdicts(table: FailureTable, events: CaseEvent[]): string[] {
  const seen: string[] = [];
  for (const event of events) {
    if (event.kind === 'ok') {
      table.succeeded(event.tool);
      continue;
    }
    const key = failureKey(event.tool, errorOf(event));
    assert.equal(key, event.key, `${event.tool}: the key this case names`);
    seen.push(verdictOf(table.failed(key, event.tool).count));
  }
  return seen;
}

const addon = loadAddon();
const tables: Array<[string, () => FailureTable]> = [['typescript', localTable]];
if (addon) tables.push(['addon', () => new NativeTable(addon)]);

for (const [name, make] of tables) {
  describe(`the ${name} table`, () => {
    for (const one of cases) {
      test(one.name, () => {
        const expected = one.events
          .filter((event) => event.kind === 'fail')
          .map((event) => event.verdict);
        assert.deepEqual(verdicts(make(), one.events), expected);
      });
    }
  });
}

describe('the two tables agree', () => {
  test('the addon answers the same as the fallback, when this build has one', () => {
    if (!addon) return;
    for (const one of cases) {
      assert.deepEqual(
        verdicts(new NativeTable(addon), one.events),
        verdicts(localTable(), one.events),
        one.name,
      );
    }
  });
});

/*
 * A platform whose addon did not build must be a red, not a quiet TypeScript answer: a skip reads
 * as green, and this is the difference between a fast path and a lie. CI sets the variable on every
 * platform it builds the addon for.
 */
test('the addon is present where the build promised one', () => {
  if (process.env.MUTE_EXPECT_REPEATED_FAILURE_ADDON !== '1') return;
  assert.ok(
    addon,
    `this build promised a repeated-failure addon on ${process.platform} and none loaded from ${String(
      process.env.MUTE_REPEATED_FAILURE_ADDON ?? 'the default path',
    )}`,
  );
});
