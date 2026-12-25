import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { createWidenRequests } from '../src/server/widen-requests.ts';
import { selfDriveRefused } from '../src/shared/self-drive.ts';
import {
  widenAnswerForMute,
  widenApprovalLimits,
  widenAskMinutes,
  widenConsequence,
  widenDeclineMinutes,
  widenGrantLive,
  widenGrantMinutes,
  widenSectionLabels,
  widenSections,
  widenStatusAt,
  type WidenRequestRecord,
} from '../src/shared/widen-requests.ts';

/**
 * The request-and-approve path, against the real store with a table that lives in memory.
 *
 * The fake covers exactly the statements the store issues: create, insert, the two selects, the
 * decision update and the close update. It is not a database and does not pretend to be one; what it
 * lets these tests do is run every rule without a Postgres, including the one that matters most,
 * which is that a request stays pending until the owner answers it.
 */

interface Row {
  id: string;
  owner_id: string;
  section: string;
  reason: string;
  asked_by: string;
  asked_at: Date;
  status: string;
  decided_at: Date | null;
  decided_by: string | null;
  closed_at: Date | null;
  expires_at: Date;
}

const start = Date.parse('2026-12-23T13:00:00Z');

function store(options: { driving?: () => boolean } = {}) {
  const rows: Row[] = [];
  const clock = { at: start };
  const database = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.startsWith('CREATE')) return { rows: [] };
      if (sql.includes('INSERT INTO widen_requests')) {
        const [id, owner_id, section, reason, asked_by, asked_at, expires_at] = params as [
          string,
          string,
          string,
          string,
          string,
          Date,
          Date,
        ];
        const row: Row = {
          id,
          owner_id,
          section,
          reason,
          asked_by,
          asked_at,
          status: 'pending',
          decided_at: null,
          decided_by: null,
          closed_at: null,
          expires_at,
        };
        rows.push(row);
        return { rows: [{ ...row }] };
      }
      if (sql.includes('UPDATE widen_requests SET status=')) {
        const [id, owner, status, at] = params as [string, string, string, Date];
        const row = rows.find(
          (entry) =>
            entry.id === id &&
            entry.owner_id === owner &&
            entry.status === 'pending' &&
            entry.expires_at > at,
        );
        if (!row) return { rows: [] };
        row.status = status;
        row.decided_at = at;
        row.decided_by = 'owner';
        return { rows: [{ ...row }] };
      }
      if (sql.includes('UPDATE widen_requests SET closed_at=')) {
        const [id, owner, at] = params as [string, string, Date];
        const row = rows.find(
          (entry) =>
            entry.id === id &&
            entry.owner_id === owner &&
            entry.status === 'approved' &&
            entry.closed_at === null,
        );
        if (!row) return { rows: [] };
        row.closed_at = at;
        return { rows: [{ ...row }] };
      }
      if (sql.includes('AND section=$2')) {
        const [owner, section] = params as [string, string];
        const found = rows
          .filter((entry) => entry.owner_id === owner && entry.section === section)
          .sort((a, b) => b.asked_at.getTime() - a.asked_at.getTime());
        return { rows: found[0] ? [{ ...found[0] }] : [] };
      }
      if (sql.includes('AND id=$2')) {
        const [owner, id] = params as [string, string];
        const found = rows.find((entry) => entry.owner_id === owner && entry.id === id);
        return { rows: found ? [{ ...found }] : [] };
      }
      const [owner] = params as [string];
      const found = rows
        .filter((entry) => entry.owner_id === owner)
        .sort((a, b) => b.asked_at.getTime() - a.asked_at.getTime());
      return { rows: found.map((entry) => ({ ...entry })) };
    },
  } as unknown as Pick<Pool, 'query'>;
  const requests = createWidenRequests(database, 'owner-1', {
    now: () => clock.at,
    ...(options.driving ? { driving: options.driving } : {}),
  });
  return { requests, rows, clock };
}

const ask = (requests: ReturnType<typeof store>['requests'], section = 'rules') =>
  requests.ask({
    section,
    reason: 'I would add a rule so I stop asking you before every git status.',
    askedBy: 'turn-42',
  });

test('Mute can ask for one of the three surfaces, and the ask is kept', async () => {
  const { requests, clock } = store();
  const asked = await ask(requests);
  assert.equal(asked.status, 'pending');
  assert.equal(asked.section, 'rules');
  assert.equal(asked.askedBy, 'turn-42');
  assert.equal(asked.askedAt, new Date(clock.at).toISOString());
  assert.equal(Date.parse(asked.expiresAt), clock.at + widenAskMinutes * 60_000);
  const listed = await requests.current();
  assert.equal(listed.length, 1);
  assert.match(listed[0]!.reason, /git status/);
});

test('a surface Mute may drive is not a widening', async () => {
  const { requests } = store();
  await assert.rejects(
    requests.ask({ section: 'general', reason: 'I want to change the theme.', askedBy: 'turn-1' }),
    /Only Rules, Computer use and Privacy & data/,
  );
  await assert.rejects(
    requests.ask({ section: 'anything', reason: 'I want to change the theme.', askedBy: 'turn-1' }),
    /Only Rules, Computer use and Privacy & data/,
  );
});

test('an ask with no reason is refused', async () => {
  const { requests } = store();
  await assert.rejects(
    requests.ask({ section: 'rules', reason: '   ', askedBy: 'turn-1' }),
    /Say what you would change and why/,
  );
});

test('a second ask does not stack while the first is unanswered', async () => {
  const { requests } = store();
  await ask(requests);
  await assert.rejects(ask(requests), /already asked to widen Rules/);
});

test('nothing is approved without the owner answering', async () => {
  const { requests, clock } = store();
  const asked = await ask(requests);
  assert.equal(asked.status, 'pending');
  assert.equal(requests.granted('rules'), false);
  assert.equal(widenGrantLive(asked, clock.at), false);
  clock.at += 6 * 60 * 60 * 1000;
  assert.equal(requests.granted('rules'), false);
  const [current] = await requests.current();
  assert.equal(widenStatusAt(current!, clock.at), 'pending');
});

test('one tap approves, only that surface opens, and it ends by itself', async () => {
  const { requests, clock } = store();
  const asked = await ask(requests);
  const approved = await requests.decide(asked.id, 'approved');
  assert.equal(approved.status, 'approved');
  assert.equal(approved.decidedBy, 'owner');
  assert.equal(requests.granted('rules'), true);
  assert.equal(requests.granted('computer'), false);
  assert.equal(requests.granted('privacy'), false);
  clock.at += (widenGrantMinutes - 1) * 60_000;
  assert.equal(requests.granted('rules'), true);
  clock.at += 2 * 60_000;
  assert.equal(requests.granted('rules'), false);
});

test('the owner can close an approval before it ends', async () => {
  const { requests, clock } = store();
  const asked = await ask(requests);
  await requests.decide(asked.id, 'approved');
  assert.equal(requests.granted('rules'), true);
  const closed = await requests.close(asked.id);
  assert.ok(closed.closedAt);
  assert.equal(requests.granted('rules'), false);
  assert.equal(widenGrantLive(closed, clock.at), false);
});

test('a decline stands, and Mute is told plainly what it was', async () => {
  const { requests, clock } = store();
  const asked = await ask(requests);
  const declined = await requests.decide(asked.id, 'declined');
  assert.equal(declined.status, 'declined');
  assert.equal(requests.granted('rules'), false);
  const told = widenAnswerForMute(declined, clock.at);
  assert.match(told, /declined widening Rules/);
  assert.match(told, /Rules stays closed/);
  assert.match(told, /cannot ask again/);
  await assert.rejects(ask(requests), /declined widening Rules/);
  clock.at += (widenDeclineMinutes + 1) * 60_000;
  const again = await ask(requests);
  assert.equal(again.status, 'pending');
});

test('an unanswered ask lapses, and a lapsed ask cannot be approved late', async () => {
  const { requests, clock } = store();
  const asked = await ask(requests);
  clock.at += (widenAskMinutes + 1) * 60_000;
  const [current] = await requests.current();
  assert.equal(widenStatusAt(current!, clock.at), 'expired');
  assert.equal(requests.granted('rules'), false);
  await assert.rejects(requests.decide(asked.id, 'approved'), /lapsed before it was answered/);
  assert.equal(requests.granted('rules'), false);
});

test('a request cannot be answered twice', async () => {
  const { requests } = store();
  const asked = await ask(requests);
  await requests.decide(asked.id, 'declined');
  await assert.rejects(requests.decide(asked.id, 'approved'), /already answered/);
  assert.equal(requests.granted('rules'), false);
});

test('an answer given while Mute is driving the window is refused', async () => {
  const { requests } = store({ driving: () => true });
  const asked = await ask(requests);
  await assert.rejects(
    requests.decide(asked.id, 'approved'),
    /Mute was driving this window moments ago/,
  );
  assert.equal(requests.granted('rules'), false);
});

test('the three surfaces are the driver refusals, not a second list', () => {
  assert.deepEqual([...widenSections], [...selfDriveRefused]);
});

test('the approval says what becomes possible, in words that are not the section name', () => {
  for (const section of widenSections) {
    const text = widenConsequence(section);
    assert.ok(text.length > 120, `${section} says too little`);
    assert.notEqual(text.trim(), widenSectionLabels[section]);
  }
  assert.match(widenConsequence('rules'), /standing rules/);
  assert.match(widenConsequence('rules'), /without asking/);
  assert.match(widenConsequence('computer'), /kept out/);
  assert.match(widenConsequence('privacy'), /leaves this computer/);
  assert.equal(new Set(widenSections.map(widenConsequence)).size, widenSections.length);
  assert.match(widenApprovalLimits('rules'), /30 minutes/);
  assert.match(widenApprovalLimits('rules'), /Computer use and Privacy & data stay closed/);
});

test('the record says who asked, and the plain answer never reads as permission', async () => {
  const { requests, clock } = store();
  const asked: WidenRequestRecord = await ask(requests);
  const pending = widenAnswerForMute(asked, clock.at);
  assert.match(pending, /has not answered/);
  assert.match(pending, /Do not ask again/);
  assert.doesNotMatch(pending, /approved/);
});
