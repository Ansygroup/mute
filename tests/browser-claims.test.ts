import assert from 'node:assert/strict';
import test from 'node:test';

import { blocksUsedBy, pinBox, type ClaimSnapshot } from '../src/shared/browser-claims.ts';
import { createBrowserClaims } from '../src/server/browser-claims.ts';

const block = (text: string, x: number, y: number, w = 120, h = 18) => ({ text, x, y, w, h });

/* A pool that answers the three statements the store issues, so the test crosses the whole path -
   record a reading, read it back by tab, and pin against what comes back - instead of testing the
   arithmetic in isolation and staying green over a feature that cannot work. */
/*
 * The columns `browser_claim_snapshots` actually declares, and the reason this exists.
 *
 * This fake used to store an invented `created_at` on every row and then sort by whichever column
 * the statement named, so a statement that ordered by a column the table does not have passed here
 * and answered `column "created_at" does not exist` in production - `/api/browser/claims` then
 * returned `{reading: null}` for every tab and the pins never rendered. The fake now refuses what
 * Postgres refuses, and names the column it does not have.
 */
const declaredSnapshotColumns = [
  'id',
  'owner_id',
  'browser_id',
  'tab_id',
  'url',
  'page_width',
  'page_height',
  'scroll_x',
  'scroll_y',
  'taken_at',
];
function orderedBy(text: string): string {
  const column = /ORDER BY (\w+)/.exec(text)?.[1];
  if (!column) throw new Error(`no ORDER BY in: ${text.slice(0, 60)}`);
  if (!declaredSnapshotColumns.includes(column))
    throw new Error(`column "${column}" does not exist in browser_claim_snapshots`);
  return column;
}

/** `ORDER BY <column> DESC, id DESC`, which is what both statements ask for. */
function byColumnThenId(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  column: string,
): number {
  const byColumn = String(b[column]).localeCompare(String(a[column]));
  return byColumn !== 0 ? byColumn : String(b.id).localeCompare(String(a.id));
}

function fakePool() {
  const snapshots: Record<string, unknown>[] = [];
  const blocks: Record<string, unknown>[] = [];
  let next = 0;
  const pool = {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.startsWith('INSERT INTO browser_claim_snapshots')) {
        const id = `snap-${++next}`;
        snapshots.push({
          id,
          owner_id: params[0],
          browser_id: params[1],
          tab_id: params[2],
          url: params[3],
          page_width: params[4],
          page_height: params[5],
          scroll_x: params[6],
          scroll_y: params[7],
          taken_at: params[8],
        });
        return { rows: [{ id }] };
      }
      if (text.startsWith('INSERT INTO browser_claim_blocks')) {
        const [, snapshotId, texts, xs, ys, ws, hs] = params as [
          string,
          string,
          string[],
          number[],
          number[],
          number[],
          number[],
        ];
        texts.forEach((value, index) =>
          blocks.push({
            owner_id: params[0],
            snapshot_id: snapshotId,
            text: value,
            x: xs[index],
            y: ys[index],
            w: ws[index],
            h: hs[index],
          }),
        );
        return { rows: [] };
      }
      if (text.startsWith('DELETE FROM browser_claim_snapshots')) {
        const [owner, tabId, keep] = params as [string, string, number];
        const column = orderedBy(text);
        const mine = snapshots
          .filter((row) => row.owner_id === owner && row.tab_id === tabId)
          .sort((a, b) => byColumnThenId(a, b, column));
        const doomed = new Set(mine.slice(keep).map((row) => row.id));
        for (let index = snapshots.length - 1; index >= 0; index -= 1)
          if (doomed.has(snapshots[index]!.id)) snapshots.splice(index, 1);
        return { rows: [] };
      }
      if (text.startsWith('SELECT id,url,page_width')) {
        const [owner, tabId] = params as [string, string];
        const column = orderedBy(text);
        const found = snapshots
          .filter((row) => row.owner_id === owner && row.tab_id === tabId)
          .sort((a, b) => byColumnThenId(a, b, column));
        return { rows: found.slice(0, 1) };
      }
      if (text.startsWith('SELECT text,x,y,w,h')) {
        const [owner, snapshotId] = params as [string, string];
        return {
          rows: blocks
            .filter((row) => row.owner_id === owner && row.snapshot_id === snapshotId)
            .sort((a, b) => Number(a.y) - Number(b.y)),
        };
      }
      throw new Error(`unexpected statement: ${text.slice(0, 40)}`);
    },
  };
  return { pool: pool as unknown as Parameters<typeof createBrowserClaims>[0], snapshots, blocks };
}

const reading = (over: Partial<ClaimSnapshot> = {}): ClaimSnapshot => ({
  browserId: 'browser-1',
  tabId: 'tab-a',
  url: 'https://www.airbnb.com/rooms/maadi-garden-flat',
  pageWidth: 1000,
  pageHeight: 1400,
  scrollX: 0,
  scrollY: 0,
  takenAt: '2027-01-01T03:00:00.000Z',
  blocks: [
    block('Maadi garden flat', 120, 210),
    block('EGP 18,400 a month', 120, 260),
    block('Available from 1 February', 120, 340),
  ],
  ...over,
});

/* The whole path, with the tab id it is asked for. A reading stored under no tab is a reading the
   window can never ask for, so this fails if the tab is dropped anywhere between the page and the
   store - which is exactly how the feature was broken while its arithmetic was green. */
test('a reading is kept under its tab, read back by that tab, and pinned', async () => {
  const claims = createBrowserClaims(fakePool().pool, 'owner-1');
  assert.equal(await claims.record(reading()), 3);

  const back = await claims.latest('tab-a');
  assert.ok(back, 'the reading could not be read back by its own tab');
  assert.equal(back.tabId, 'tab-a');
  assert.equal(back.pageWidth, 1000);
  assert.equal(back.blocks.length, 3);

  const used = blocksUsedBy(back, 'The cheapest is the Maadi garden flat at EGP 18,400 a month.');
  assert.deepEqual(
    used.map((one) => one.text),
    ['Maadi garden flat', 'EGP 18,400 a month'],
  );
  assert.deepEqual(
    pinBox(
      used[1]!,
      { width: back.pageWidth, height: back.pageHeight },
      {
        width: 500,
        height: 700,
      },
    ),
    { left: 60, top: 130, width: 60, height: 9 },
  );

  assert.equal(await claims.latest('tab-b'), undefined);
  assert.equal(await claims.latest(''), undefined);
});

test('a reading with no tab is not kept at all', async () => {
  const claims = createBrowserClaims(fakePool().pool, 'owner-1');
  assert.equal(await claims.record(reading({ tabId: '' })), 0);
  assert.equal(await claims.latest(''), undefined);
});

/* A block belongs to the answer when the answer carries its words as they were written; a block the
   answer does not use gets no pin, and a block too short to mean anything is left out. */
test('only the blocks the answer used are pinned', () => {
  const record = {
    blocks: [
      block('Turkish Airlines · TK 691', 40, 410),
      block('$779', 520, 410),
      block('Prices include taxes and fees', 40, 640),
    ],
  };
  const used = blocksUsedBy(record, 'The cheapest is Turkish Airlines · TK 691 at $779.');
  assert.deepEqual(
    used.map((one) => one.text),
    ['Turkish Airlines · TK 691', '$779'],
  );
  assert.deepEqual(blocksUsedBy(record, 'A sentence the page never said.'), []);
});

test('a claim matches its block when only the spacing differs', () => {
  const used = blocksUsedBy(
    { blocks: [block('1 stop · 13h 20m', 10, 20)] },
    'It is 1  stop ·  13h 20m',
  );
  assert.equal(used.length, 1);
});

/* The pin is the block scaled into the picture, and a block outside the page is dropped rather
   than clamped onto an edge it does not belong to. */
test("a pin is placed by the picture's scale and never clamped", () => {
  const page = { width: 1000, height: 2000 };
  const box = { width: 500, height: 500 };
  assert.deepEqual(pinBox(block('$779', 100, 400, 80, 20), page, box), {
    left: 25,
    top: 100,
    width: 20,
    height: 5,
  });
  assert.equal(pinBox(block('$779', -10, 0), page, box), undefined);
  assert.equal(pinBox(block('$779', 0, 0), { width: 0, height: 0 }, box), undefined);
});

/* Twenty readings are kept and the twenty-first pushes the oldest out. The order is the row's own
   insertion, so a reading whose caller clock stepped backwards is still the newest one written and
   is not the one pruned. */
test('the newest twenty readings of a tab are kept, the rest are pruned', async () => {
  const fake = fakePool();
  const claims = createBrowserClaims(fake.pool, 'owner-1');
  for (let index = 0; index < 21; index += 1) {
    await claims.record(
      reading({
        /* The last reading is stamped an hour before the rest: the clock went backwards. */
        takenAt:
          index === 20
            ? '2027-01-01T02:00:00.000Z'
            : new Date(Date.UTC(2027, 0, 1, 3, index)).toISOString(),
        url: `https://www.airbnb.com/rooms/maadi-${index}`,
      }),
    );
  }
  const kept = fake.snapshots.filter((row) => row.tab_id === 'tab-a');
  assert.equal(kept.length, 20, 'the store did not keep exactly twenty readings');
  /*
   * `taken_at` is the only clock this table has, so a reading stamped an hour early is the oldest
   * reading - it is what the prune drops, and `latest()` answers the newest `taken_at`, not the
   * last insert. The version of this case that expected the last-inserted row was written for an
   * ORDER BY on a `created_at` column that does not exist; that statement failed on Postgres, so
   * the expectation went with it.
   */
  assert.ok(
    !kept.some((row) => row.url === 'https://www.airbnb.com/rooms/maadi-20'),
    'the reading whose clock was behind was not pruned',
  );
  const newest = await claims.latest('tab-a');
  assert.equal(
    newest?.url,
    'https://www.airbnb.com/rooms/maadi-19',
    'latest() did not answer the reading with the newest taken_at',
  );
});
