// Proves the memory record survives a restart: one process writes a turn, the process exits,
// a second process asks a new question and gets the earlier fact back with its citation.
//
//   DATABASE_URL=postgres://... tsx scripts/memory-restart-proof.mts write
//   DATABASE_URL=postgres://... tsx scripts/memory-restart-proof.mts ask "which branch"
//
// It runs the real modules: `initializeDatabase` creates the schema from `src/server/db.ts`,
// `createEpisodicMemory` writes and reads `memory_episodes`, and nothing here re-reads the
// conversation to answer the question.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { initializeDatabase } from '../src/server/db.ts';
import { createEpisodicMemory } from '../src/server/episodic-memory.ts';
import { memoryBlockForRequest } from '../src/runtime/prompt.ts';

const ownerId = 'local-development';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const episodic = createEpisodicMemory({ pool, ownerId });
const mode = process.argv[2];

if (mode === 'write') {
  await initializeDatabase();
  const threadId = randomUUID();
  const turnId = randomUUID();
  const askedId = randomUUID();
  const replyId = randomUUID();
  // One active thread per owner: the proof starts a new one, so the old one is archived first.
  await pool.query(
    `UPDATE threads SET archived_at=now() WHERE owner_id=$1 AND archived_at IS NULL`,
    [ownerId],
  );
  await pool.query(`INSERT INTO threads(id,owner_id) VALUES($1,$2)`, [threadId, ownerId]);
  await pool.query(
    `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,message_id,status,created_at,finished_at)
     VALUES($1,$2,$3,$3,'user',$4,$5,'succeeded',now(),now())`,
    [
      turnId,
      ownerId,
      threadId,
      'Move the memory work onto its own branch and prove it survives a restart.',
      askedId,
    ],
  );
  await pool.query(
    `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'user',$3,$4,$5)`,
    [
      askedId,
      ownerId,
      'Move the memory work onto its own branch and prove it survives a restart.',
      threadId,
      turnId,
    ],
  );
  await pool.query(
    `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'assistant',$3,$4,$5)`,
    [
      replyId,
      ownerId,
      'Done on branch feat/memory: the record is in memory_episodes and the proof is a second process.',
      threadId,
      turnId,
    ],
  );
  for (const [name, path] of [
    ['files', '/workspace/mute/src/server/episodic-memory.ts'],
    ['files', '/workspace/mute/projects/mute.md'],
  ] as const)
    await pool.query(
      `INSERT INTO tool_usage(id,owner_id,turn_id,name,arguments_chars,result_chars,paths)
       VALUES($1,$2,$3,$4,10,10,$5::text[])`,
      [randomUUID(), ownerId, turnId, name, [path]],
    );
  const written = await episodic.record(turnId);
  const rows = await pool.query(
    `SELECT id,project,asked,files FROM memory_episodes WHERE owner_id=$1 AND turn_id=$2`,
    [ownerId, turnId],
  );
  console.log(
    JSON.stringify(
      {
        process: process.pid,
        wrote: written,
        turnId,
        askedId,
        replyId,
        episode: rows.rows[0] ?? null,
      },
      null,
      2,
    ),
  );
} else if (mode === 'ask') {
  const query = process.argv[3] ?? 'which branch is the memory work on';
  const found = await episodic.recall({ query });
  // The block the model actually receives, built by the same code an owner turn uses.
  const block = memoryBlockForRequest({
    mode: 'recall',
    facts: [],
    messages: [],
    searches: [],
    episodes: found.episodes,
  });
  console.log(
    JSON.stringify(
      {
        process: process.pid,
        query,
        matched: found.matched,
        total: found.totalMatches,
        blockChars: block.length,
        block,
        ...found,
      },
      null,
      2,
    ),
  );
  const hit = found.episodes.find(
    (episode) => episode.asked.includes('memory work') && episode.answered.includes('feat/memory'),
  );
  if (!hit) {
    console.error('NO RECALL: the earlier turn did not come back.');
    process.exitCode = 1;
  } else if (process.argv[4] && hit.messageId !== process.argv[4]) {
    console.error(`WRONG CITATION: ${hit.messageId}`);
    process.exitCode = 1;
  } else {
    console.log(`RECALLED with citation message=${hit.messageId} turn=${hit.turnId}`);
  }
} else {
  console.error('usage: memory-restart-proof.mts write|ask [query] [expectedMessageId]');
  process.exitCode = 2;
}
await pool.end();
