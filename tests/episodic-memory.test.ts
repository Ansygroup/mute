import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import {
  createEpisodicMemory,
  episodeRecallBudget,
  episodesSchema,
  projectOf,
} from '../src/server/episodic-memory.ts';

const url = process.env.TEST_DATABASE_URL;

function fixtureTables() {
  return `
    CREATE TABLE turns (
      id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid, session_id uuid,
      source text NOT NULL, prompt text NOT NULL, message_id uuid, status text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
    );
    CREATE TABLE messages (
      id uuid PRIMARY KEY, owner_id text NOT NULL, role text NOT NULL, text text NOT NULL,
      thread_id uuid, turn_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
      hidden_at timestamptz
    );
    CREATE TABLE tool_usage (
      id uuid PRIMARY KEY, owner_id text NOT NULL, turn_id uuid, name text NOT NULL,
      arguments_chars integer NOT NULL DEFAULT 0, result_chars integer NOT NULL DEFAULT 0,
      paths text[], created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
}

async function fixture() {
  const schema = `test_episodes_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const admin = new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({
    connectionString: url,
    options: `-c search_path=${schema}`,
  });
  await pool.query(fixtureTables());
  await pool.query(episodesSchema);
  const close = async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  };
  return { pool, close, ownerId: 'local-development' };
}

async function turn(
  pool: pg.Pool,
  ownerId: string,
  input: {
    asked: string;
    answered: string;
    thread?: string;
    paths?: string[];
    tools?: string[];
    at?: string;
    status?: string;
  },
) {
  const threadId = input.thread ?? randomUUID();
  const turnId = randomUUID();
  const askedId = randomUUID();
  const replyId = randomUUID();
  await pool.query(
    `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,message_id,status,created_at,finished_at)
     VALUES($1,$2,$3,$3,'user',$4,$5,$7,COALESCE($6::timestamptz,now()),COALESCE($6::timestamptz,now()))`,
    [
      turnId,
      ownerId,
      threadId,
      input.asked,
      askedId,
      input.at ?? null,
      input.status ?? 'succeeded',
    ],
  );
  await pool.query(
    `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,created_at)
     VALUES($1,$2,'user',$3,$4,$5,COALESCE($6::timestamptz,now()))`,
    [askedId, ownerId, input.asked, threadId, turnId, input.at ?? null],
  );
  await pool.query(
    `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,created_at)
     VALUES($1,$2,'assistant',$3,$4,$5,COALESCE($6::timestamptz,now()))`,
    [replyId, ownerId, input.answered, threadId, turnId, input.at ?? null],
  );
  for (const name of input.tools ?? [])
    await pool.query(
      `INSERT INTO tool_usage(id,owner_id,turn_id,name,paths) VALUES($1,$2,$3,$4,$5::text[])`,
      [randomUUID(), ownerId, turnId, name, input.paths ?? null],
    );
  return { turnId, threadId, askedId, replyId };
}

test('the project is the slug of the project file a turn touched most', () => {
  assert.equal(
    projectOf(['/data/projects/mute.md', '/data/projects/mute.md', '/x/projects/nexus.md']),
    'mute',
  );
  assert.equal(projectOf(['/workspace/mute/src/server/memory.ts']), '');
  assert.equal(projectOf([]), '');
});

test('a turn is recorded once, with its citations and its project', { skip: !url }, async () => {
  const { pool, close, ownerId } = await fixture();
  try {
    const written = await turn(pool, ownerId, {
      asked: 'What did we decide about the memory store?',
      answered: 'The record lives in Postgres, one row per turn.',
      paths: ['/data/projects/mute.md'],
      tools: ['files'],
    });
    const episodes = createEpisodicMemory({ pool, ownerId });
    assert.equal(await episodes.record(written.turnId), true);

    const rows = await pool.query('SELECT * FROM memory_episodes');
    assert.equal(rows.rowCount, 1);
    assert.equal(rows.rows[0].project, 'mute');
    assert.equal(rows.rows[0].source_message_id, written.askedId);
    assert.equal(rows.rows[0].reply_message_id, written.replyId);
    assert.deepEqual(rows.rows[0].tools, ['files']);
    assert.deepEqual(rows.rows[0].files, ['/data/projects/mute.md']);

    // A retry, a second worker or a backfill writes the same turn again: still one row.
    assert.equal(await episodes.record(written.turnId), true);
    assert.equal((await pool.query('SELECT * FROM memory_episodes')).rowCount, 1);
  } finally {
    await close();
  }
});

test(
  'recall finds a turn from another thread by words, with its citation',
  { skip: !url },
  async () => {
    const { pool, close, ownerId } = await fixture();
    try {
      const episodes = createEpisodicMemory({ pool, ownerId });
      const old = await turn(pool, ownerId, {
        asked: 'Switch the memory work onto its own branch',
        answered: 'Done: feat/memory carries the record and the proof.',
        paths: ['/data/projects/mute.md'],
      });
      await episodes.record(old.turnId);
      const other = await turn(pool, ownerId, {
        asked: 'Draft the launch note',
        answered: 'Drafted and saved.',
      });
      await episodes.record(other.turnId);

      const found = await episodes.recall({ query: 'which branch has the memory work' });
      assert.equal(found.matched, 'full-text');
      assert.equal(found.episodes.length, 1);
      assert.equal(found.episodes[0].turnId, old.turnId);
      assert.equal(found.episodes[0].threadId, old.threadId);
      assert.equal(found.episodes[0].messageId, old.askedId);
      assert.match(found.episodes[0].answered, /feat\/memory/);
      assert.equal(found.complete, true);
    } finally {
      await close();
    }
  },
);

test(
  'recall answers with the newest turns when the request shares no word',
  { skip: !url },
  async () => {
    const { pool, close, ownerId } = await fixture();
    try {
      const episodes = createEpisodicMemory({ pool, ownerId });
      const first = await turn(pool, ownerId, {
        asked: 'Book the dentist',
        answered: 'Booked.',
        at: '2026-12-01T10:00:00Z',
      });
      const second = await turn(pool, ownerId, {
        asked: 'Order the cable',
        answered: 'Ordered.',
        at: '2026-12-02T10:00:00Z',
      });
      await episodes.record(first.turnId);
      await episodes.record(second.turnId);

      const found = await episodes.recall({ query: 'kumquat' });
      assert.equal(found.matched, 'recent');
      assert.equal(
        found.episodes.length,
        2,
        'an unrelated request still sees the record, newest first',
      );
      assert.equal(found.episodes[0].turnId, second.turnId);
    } finally {
      await close();
    }
  },
);

test(
  'a word the search does not stem is still found, and the match says so',
  { skip: !url },
  async () => {
    const { pool, close, ownerId } = await fixture();
    try {
      const episodes = createEpisodicMemory({ pool, ownerId });
      const written = await turn(pool, ownerId, {
        asked: 'Reindexed the searchcorpus overnight',
        answered: 'The index is warm.',
      });
      await episodes.record(written.turnId);
      const found = await episodes.recall({ query: 'searchcorp' });
      assert.equal(found.matched, 'words');
      assert.equal(found.episodes[0].turnId, written.turnId);
    } finally {
      await close();
    }
  },
);

test('the slice is bounded by characters and says when it was cut', { skip: !url }, async () => {
  const { pool, close, ownerId } = await fixture();
  try {
    const episodes = createEpisodicMemory({ pool, ownerId });
    for (let index = 0; index < 6; index++) {
      const written = await turn(pool, ownerId, {
        asked: `Budget question ${index}: how long may the memory slice be`,
        answered: 'The slice is bounded by characters, not by rows.'.repeat(4),
      });
      await episodes.record(written.turnId);
    }
    const found = await episodes.recall({ query: 'budget memory slice', budget: 600 });
    assert.ok(found.episodes.length >= 1, 'at least one episode fits');
    assert.ok(JSON.stringify(found.episodes).length <= 600, 'the slice stays inside the budget');
    assert.equal(found.complete, false);
    assert.equal(found.totalMatches, 6);
  } finally {
    await close();
  }
});

test('a turn missed by a stopped process is recorded by the next one', { skip: !url }, async () => {
  const { pool, close, ownerId } = await fixture();
  try {
    const episodes = createEpisodicMemory({ pool, ownerId });
    const missed = await turn(pool, ownerId, {
      asked: 'Finish the memory branch before the process stops',
      answered: 'Written but not recorded.',
    });
    assert.equal((await pool.query('SELECT * FROM memory_episodes')).rowCount, 0);

    assert.equal(await episodes.recordPending(), 1);
    const found = await episodes.recall({ query: 'memory branch process' });
    assert.equal(found.episodes[0].turnId, missed.turnId);
    assert.equal(await episodes.recordPending(), 0, 'the backfill is idempotent');
  } finally {
    await close();
  }
});

test('a turn that touched no project file takes the thread’s project', { skip: !url }, async () => {
  const { pool, close, ownerId } = await fixture();
  try {
    const episodes = createEpisodicMemory({ pool, ownerId });
    const thread = randomUUID();
    const first = await turn(pool, ownerId, {
      asked: 'Open the mute project',
      answered: 'Opened.',
      thread,
      paths: ['/data/projects/mute.md'],
      tools: ['files'],
    });
    const second = await turn(pool, ownerId, {
      asked: 'What did we change there?',
      answered: 'The memory record.',
      thread,
    });
    await episodes.record(first.turnId);
    await episodes.record(second.turnId);

    const rows = await pool.query('SELECT project FROM memory_episodes WHERE turn_id=$1', [
      second.turnId,
    ]);
    assert.equal(rows.rows[0].project, 'mute');
  } finally {
    await close();
  }
});

test('a turn killed while running is recorded on the next boot', { skip: !url }, async () => {
  const { pool, close, ownerId } = await fixture();
  try {
    const episodes = createEpisodicMemory({ pool, ownerId });
    const killed = await turn(pool, ownerId, {
      asked: 'Long task the process died under',
      answered: '',
      at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    });
    await pool.query("UPDATE turns SET status='running',finished_at=NULL WHERE id=$1", [
      killed.turnId,
    ]);
    assert.equal(await episodes.recordPending(), 1);
    const found = await episodes.recall({ query: 'process died' });
    assert.equal(found.episodes[0].turnId, killed.turnId);
  } finally {
    await close();
  }
});

test('the same request asked twice is one entry in the slice', { skip: !url }, async () => {
  const { pool, close, ownerId } = await fixture();
  try {
    const episodes = createEpisodicMemory({ pool, ownerId });
    const first = await turn(pool, ownerId, {
      asked: 'Where is the memory record kept',
      answered: 'In Postgres.',
    });
    const second = await turn(pool, ownerId, {
      asked: 'Where is the memory record kept',
      answered: 'In memory_episodes.',
    });
    await episodes.record(first.turnId);
    await episodes.record(second.turnId);

    const found = await episodes.recall({ query: 'where is the memory record kept' });
    assert.equal(found.episodes.length, 1, 'one piece of history, not two');
    assert.equal(found.complete, false, 'the slice says it left a duplicate out');
  } finally {
    await close();
  }
});

test(
  'a turn that gave up is recorded, so the agent can recall that it could not do the thing',
  { skip: !url },
  async () => {
    const { pool, close, ownerId } = await fixture();
    try {
      const episodes = createEpisodicMemory({ pool, ownerId });
      const gaveUp = await turn(pool, ownerId, {
        asked: 'Rename the release workflow to match the new repository name',
        answered: 'I could not rename it: the token cannot edit workflow files.',
        status: 'gave_up',
        at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      });
      // A newer turn that shares no word with the request: the recent fallback would answer with
      // This one, so finding the give-up first is the search finding it, not the row being newest.
      const newer = await turn(pool, ownerId, {
        asked: 'Book the dentist',
        answered: 'Booked.',
        at: new Date(Date.now() - 3_600_000).toISOString(),
      });
      await episodes.record(newer.turnId);

      await episodes.recordPending();
      // The bar is that the give-up is recallable, not that a query returns rows: the words of the
      // Request find the turn that could not do it, ahead of a newer turn the request never mentions.
      const found = await episodes.recall({ query: 'rename the release workflow' });
      assert.equal(found.matched, 'full-text');
      assert.equal(found.episodes[0]?.turnId, gaveUp.turnId);
      assert.match(found.episodes[0].answered, /could not rename/);
      assert.equal(await episodes.recordPending(), 0, 'the give-up is recorded once');
    } finally {
      await close();
    }
  },
);
