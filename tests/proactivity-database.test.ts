import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

// The part of proactivity that needs a database: matterKey de-duplication through
// UNIQUE(owner_id,identity), the notification gate writing a message, and resolve.
// The pure decisions are pinned in tests/proactivity-gate.test.ts; this file proves the
// SQL path that the schema test cannot reach.

test(
  'a saved matter keeps one row, stays silent on uncertain evidence, and resolves',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_proactivity_db_${suffix}`;
    const bossSchema = `test_proactivity_db_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(
        `DROP SCHEMA IF EXISTS ${bossSchema} CASCADE; DROP SCHEMA ${schema} CASCADE`,
      );
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const dataDirectory = await mkdtemp(join(tmpdir(), 'mute-proactivity-db-'));
    process.env.MUTE_DATA_ROOT = dataDirectory;
    t.after(() => rm(dataDirectory, { recursive: true, force: true }));

    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { createProactivity } = await import('../src/server/proactivity.ts');
    const ownerId = 'local-development';

    // One owner message, one running turn it started, so save() accepts the caller.
    const threadId = randomUUID();
    const messageId = randomUUID();
    const turnId = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
    await pool.query(
      'INSERT INTO messages(id,owner_id,role,text,thread_id) VALUES($1,$2,$3,$4,$5)',
      [messageId, ownerId, 'user', 'check the invoices', threadId],
    );
    await pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,message_id,prompt,status)
       VALUES($1,$2,$3,$3,'user',$4,'check the invoices','running')`,
      [turnId, ownerId, threadId, messageId],
    );
    const { defaultPreferences } = await import('../src/server/preferences.ts');
    await pool.query(
      `INSERT INTO preferences(owner_id,notification_rule,rules,time_zone,proactive_paused)
       VALUES($1,$2,$3,$4,false) ON CONFLICT (owner_id) DO UPDATE
       SET notification_rule=EXCLUDED.notification_rule, rules=EXCLUDED.rules,
           time_zone=EXCLUDED.time_zone, proactive_paused=false`,
      [
        ownerId,
        defaultPreferences.notificationRule,
        defaultPreferences.rules,
        defaultPreferences.timeZone,
      ],
    );

    const revision = 'rev-1';
    const proactivity = createProactivity({
      pool,
      ownerId,
      sources: async () => [
        {
          id: 'gmail',
          label: 'Gmail',
          description: 'Email',
          revision,
          readable: true,
          mode: 'classic',
          tools: true,
        },
      ],
      read: async () => ({ records: [], nextCursor: null }),
    });
    await proactivity.initialize();
    // The registered source row and the evidence the reader would have recorded.
    await pool.query(
      `INSERT INTO proactive_sources(owner_id,source_id,label,revision,status,checked_at)
       VALUES($1,'gmail','Gmail',$2,'ready',now())
       ON CONFLICT (owner_id,source_id) DO UPDATE SET revision=EXCLUDED.revision,status='ready'`,
      [ownerId, revision],
    );
    await pool.query(
      `INSERT INTO proactive_evidence(owner_id,source_id,resource_id,source_revision,version,available,turn_id)
       VALUES($1,'gmail','msg-1',$2,$2,true,$3)`,
      [ownerId, revision, turnId],
    );

    const turn = { turnId, threadId } as Parameters<typeof proactivity.save>[0];
    // Save() answers with a status object for a write and with a list for a read.
    const outcome = (value: unknown) => {
      assert.ok(
        value !== null && typeof value === 'object' && !Array.isArray(value) && 'status' in value,
        'a write answers with a status',
      );
      return value as { status: string; issue?: { id: string; state: string } };
    };
    const signal = new AbortController().signal;
    const proposal = (over: Record<string, unknown> = {}) => ({
      action: 'save' as const,
      matterKey: 'invoice-2214',
      primary: { sourceId: 'gmail', id: 'msg-1' },
      category: 'billing',
      title: 'Invoice 2214 is due',
      summary: 'Invoice 2214 is due on the 9th.',
      benefit: 'Paying before the 9th avoids the late fee.',
      delayCost: 'A late fee after the 9th.',
      draft: 'Draft reply approving the invoice.',
      unknowns: ['whether finance approved it'],
      sources: [{ sourceId: 'gmail', id: 'msg-1', version: revision }],
      impact: 'medium' as const,
      evidence: 'strong' as const,
      delivery: 'offer' as const,
      deadline: null,
      nextCheck: null,
      materialChange: 'none' as const,
      ...over,
    });

    // 1. Uncertain evidence saves the matter and never nudges.
    const first = await proactivity.save(
      turn,
      proposal({ evidence: 'uncertain' }),
      undefined,
      signal,
    );
    assert.equal(outcome(first).status, 'prepared');
    const saved = await pool.query('SELECT id,state FROM proactive_issues WHERE owner_id=$1', [
      ownerId,
    ]);
    assert.equal(saved.rowCount, 1);
    assert.equal(saved.rows[0].state, 'open');
    const nudges = await pool.query(
      `SELECT count(*)::int AS n FROM messages WHERE owner_id=$1 AND role='assistant'`,
      [ownerId],
    );
    assert.equal(nudges.rows[0].n, 0, 'uncertain evidence must not write a nudge');

    // 2. The same matterKey updates the same row instead of adding one.
    const second = await proactivity.save(
      turn,
      proposal({ evidence: 'uncertain' }),
      undefined,
      signal,
    );
    assert.equal(outcome(second).status, 'prepared');
    const stillOne = await pool.query(
      'SELECT count(*)::int AS n FROM proactive_issues WHERE owner_id=$1',
      [ownerId],
    );
    assert.equal(stillOne.rows[0].n, 1, 'matterKey must hold one row');

    // 3. Resolve closes it.
    const resolved = await proactivity.save(
      turn,
      {
        action: 'resolve',
        id: outcome(first).issue!.id,
        sources: [{ sourceId: 'gmail', id: 'msg-1', version: revision }],
      },
      undefined,
      signal,
    );
    assert.equal(outcome(resolved).status, 'resolved');
    const closed = await pool.query('SELECT state FROM proactive_issues WHERE owner_id=$1', [
      ownerId,
    ]);
    assert.equal(closed.rows[0].state, 'resolved');
  },
);
