import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

// The database half of restart recovery: which turns a restart picks up, and the one write that
// Puts a turn back in the queue. A turn is resumed once, never after an outside action started.

test(
  'a turn the last process left running is resumed once, unless something outside started',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_restart_recovery_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    const dataDirectory = await mkdtemp(join(tmpdir(), 'mute-restart-recovery-'));
    process.env.MUTE_DATA_ROOT = dataDirectory;
    t.after(() => rm(dataDirectory, { recursive: true, force: true }));

    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { planRestarts, requeueRestartedTurn } = await import('../src/server/restart-resume.ts');
    const ownerId = 'local-development';
    const threadId = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);

    const addTurn = async (
      fields: {
        status?: string;
        outsideAction?: boolean;
        resumes?: number;
        answered?: boolean;
      } = {},
    ) => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,source,prompt,channel,status,outside_action_at,restart_resumes,answered_at)
         VALUES($1,$2,$3,'user','Do the thing','web',$4,$5,$6,$7)`,
        [
          id,
          ownerId,
          threadId,
          fields.status ?? 'running',
          fields.outsideAction ? new Date() : null,
          fields.resumes ?? 0,
          fields.answered ? new Date() : null,
        ],
      );
      return id;
    };
    const addApproval = async (turnId: string, status: string) => {
      await pool.query(
        `INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,status)
         VALUES($1,$2,$3,$4,'send_message','{}'::jsonb,$5)`,
        [randomUUID(), ownerId, threadId, turnId, status],
      );
    };
    const inFlight = new Map<string, string>();
    const unreadable = new Set<string>();
    const decide = async (turnId: string) => {
      if (unreadable.has(turnId)) throw new Error('The pending calls could not be read.');
      const tool = inFlight.get(turnId);
      return tool
        ? [{ call: { tool }, decision: { kind: 'ask' as const, reason: 'Its result is unknown.' } }]
        : [];
    };
    const plan = () => planRestarts({ database: pool, ownerId, decide });

    const clean = await addTurn();
    const outside = await addTurn({ outsideAction: true });
    const approved = await addTurn();
    await addApproval(approved, 'executing');
    const uncertain = await addTurn();
    inFlight.set(uncertain, 'send_message');
    const unread = await addTurn();
    unreadable.add(unread);
    const waiting = await addTurn({ status: 'queued' });
    // A turn whose reply is already in the thread: the process went away after it answered.
    const answered = await addTurn({ answered: true });

    const planned = await plan();
    const decisionOf = new Map(planned.map((turn) => [turn.turnId, turn.decision]));
    assert.equal(planned.length, 6, 'a queued turn is not a turn a restart has to recover');
    assert.equal(decisionOf.has(waiting), false);
    assert.deepEqual(
      decisionOf.get(answered),
      { resume: false, refusal: 'already-answered', calls: [] },
      'an answered turn is never run again, and is never told it was interrupted',
    );
    assert.deepEqual(decisionOf.get(clean), { resume: true });
    assert.deepEqual(decisionOf.get(outside), {
      resume: false,
      refusal: 'outside-action',
      calls: [],
    });
    assert.deepEqual(decisionOf.get(approved), {
      resume: false,
      refusal: 'outside-action',
      calls: [],
    });
    assert.deepEqual(decisionOf.get(uncertain), {
      resume: false,
      refusal: 'call-in-flight',
      calls: ['send_message'],
    });
    assert.deepEqual(
      decisionOf.get(unread),
      { resume: false, refusal: 'unknown-calls', calls: [] },
      'a turn whose pending calls cannot be read is not resumed',
    );

    assert.equal(await requeueRestartedTurn({ database: pool, ownerId, turnId: clean }), true);
    const requeued = (
      await pool.query('SELECT status,restart_resumes FROM turns WHERE id=$1', [clean])
    ).rows[0];
    assert.deepEqual(requeued, { status: 'queued', restart_resumes: 1 });
    assert.equal(
      await requeueRestartedTurn({ database: pool, ownerId, turnId: clean }),
      false,
      'a second requeue of the same turn is refused',
    );
    assert.equal(
      await requeueRestartedTurn({ database: pool, ownerId, turnId: waiting }),
      false,
      'a turn that is not running is not requeued',
    );

    await pool.query("UPDATE turns SET status='running' WHERE id=$1", [clean]);
    const afterOneResume = await plan();
    assert.deepEqual(
      afterOneResume.find((turn) => turn.turnId === clean)?.decision,
      { resume: false, refusal: 'already-resumed', calls: [] },
      'a turn that already restarted once is not resumed again',
    );
    assert.equal(afterOneResume.length, 6);
    await pool.end();
  },
);
