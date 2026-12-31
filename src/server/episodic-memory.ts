import type { Pool } from 'pg';
import { logFailure } from './failure-log.ts';

/**
 * What Mute did and said, kept past the session it happened in.
 *
 * The notes in `memory.ts` hold what the owner stated; this holds the work itself: the
 * request, the answer, the tools and files a turn touched, with its time and project. It is
 * a table rather than a document because the question asked of it is a search, not a read:
 * "what do I already know about this request", answered by Postgres, with no model in the path.
 *
 * Every row is written from records the turn already produced (`turns`, `messages`,
 * `tool_usage`), so recording cannot invent a fact and cannot outlive its evidence: a row
 * carries the turn and message ids it came from, and those ids are what a recall cites.
 */

/** The most of a request or an answer one row keeps. The whole text stays in `messages`. */
export const episodeAskChars = 1_000;
export const episodeAnswerChars = 1_000;

/** The most a recalled slice may cost the request that carries it, in characters. */
export const episodeRecallBudget = 1_200;
/** The most episodes one recall returns. */
export const episodeRecallLimit = 8;
/** How long the record is kept. */
export const episodeRetentionDays = 180;

/**
 * The table, kept here beside the code that reads and writes it so the two cannot drift.
 * `db.ts` applies it with every other table; the proof and the tests apply the same string.
 */
export const episodesSchema = `
    CREATE TABLE IF NOT EXISTS memory_episodes (
      id uuid PRIMARY KEY, owner_id text NOT NULL, turn_id uuid, thread_id uuid,
      project text NOT NULL DEFAULT '', asked text NOT NULL, answered text NOT NULL DEFAULT '',
      tools text[] NOT NULL DEFAULT '{}', files text[] NOT NULL DEFAULT '{}',
      source_message_id uuid, reply_message_id uuid, at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS memory_episodes_turn ON memory_episodes(owner_id,turn_id) WHERE turn_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS memory_episodes_owner_time ON memory_episodes(owner_id,at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS memory_episodes_project ON memory_episodes(owner_id,project,at DESC);
    CREATE INDEX IF NOT EXISTS memory_episodes_search ON memory_episodes USING gin (to_tsvector('english',asked||' '||answered));`;

export interface Episode {
  id: string;
  at: string;
  project: string;
  asked: string;
  answered: string;
  tools: string[];
  files: string[];
  turnId: string | null;
  threadId: string | null;
  messageId: string | null;
  replyId: string | null;
}

export interface EpisodeRecall {
  episodes: Episode[];
  /** How the rows were found, so a caller can say whether it was a word match or recency. */
  matched: 'full-text' | 'words' | 'recent';
  /** Rows that matched before the budget cut them. */
  totalMatches: number;
  /** Whether every match fitted the budget. */
  complete: boolean;
}

interface EpisodeRow {
  id: string;
  turn_id: string | null;
  thread_id: string | null;
  project: string;
  asked: string;
  answered: string;
  tools: string[] | null;
  files: string[] | null;
  source_message_id: string | null;
  reply_message_id: string | null;
  at: Date;
  total?: string | number;
}

/**
 * The project a turn worked on, read from the files it touched: the project store keeps one
 * file per project at `projects/<slug>.md`, so the slug of the file a turn touched most is the
 * project it was about. A turn that touched none belongs to no project, which is a real answer.
 */
export function projectOf(paths: readonly string[]) {
  const counts = new Map<string, number>();
  for (const item of paths) {
    const match = /(?:^|\/)projects\/([a-z0-9._-]+)\.md$/i.exec(item);
    if (match) counts.set(match[1].toLowerCase(), (counts.get(match[1].toLowerCase()) ?? 0) + 1);
  }
  let best = '';
  let most = 0;
  for (const [slug, count] of counts) {
    if (count > most) {
      best = slug;
      most = count;
    }
  }
  return best;
}

const CJK = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;
const WORD =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{M}\p{N}]{2,}/gu;

/**
 * The words a recall can search on, from the request itself.
 *
 * The class is letters, marks and digits: Devanagari, Tamil, Bengali and Thai write their vowels as
 * combining marks, so a class of letters and digits alone drops every Indic word and the word
 * fallback below never runs for a query in those scripts - it goes straight to the recent rows and
 * says nothing about having found nothing. Han, Hiragana, Katakana and Hangul keep their own
 * single-character alternative, because one character is a word there. A mark is not a wildcard, so
 * the wildcard safety this pattern carries is unchanged, and the three-character floor stays for
 * scripts that write in runs of letters.
 */
export const words = (value: string) =>
  [
    ...new Set(
      (value.toLowerCase().match(WORD) ?? []).filter(
        // A short word in a script that writes marks is still a word - "है" is two code points and
        // One word - while a two-letter Latin word is the noise the floor exists to drop.
        (term) => CJK.test(term) || term.length >= 3 || /\p{M}/u.test(term),
      ),
    ),
  ].slice(0, 6);

export function createEpisodicMemory(options: { pool: Pick<Pool, 'query'>; ownerId: string }) {
  const { pool, ownerId } = options;
  let prunedAt = 0;

  function prune() {
    if (Date.now() - prunedAt < 24 * 60 * 60 * 1_000) return;
    prunedAt = Date.now();
    void pool
      .query(
        `DELETE FROM memory_episodes WHERE owner_id=$1 AND at < now() - make_interval(days => $2)`,
        [ownerId, episodeRetentionDays],
      )
      .catch((error) => logFailure('memory_episode_prune', error));
  }

  /**
   * One row per finished turn, written from what the turn already stored. Writing the same
   * turn twice updates the answer and the files instead of adding a second row, so a retry or
   * a backfill after a restart cannot duplicate the record.
   */
  async function record(turnId: string) {
    const { rows } = await pool.query<{
      id: string;
      thread_id: string | null;
      prompt: string;
      message_id: string | null;
      reply_id: string | null;
      reply_text: string | null;
      reply_at: Date | null;
      created_at: Date;
      tools: string[] | null;
      files: string[] | null;
    }>(
      `SELECT u.id,u.thread_id,u.prompt,u.message_id,u.created_at,
         reply.id AS reply_id,reply.text AS reply_text,reply.created_at AS reply_at,
         used.tools,used.files
       FROM turns u
       LEFT JOIN LATERAL (
         SELECT m.id,m.text,m.created_at FROM messages m
         WHERE m.owner_id=u.owner_id AND m.turn_id=u.id AND m.role='assistant' AND m.hidden_at IS NULL
         ORDER BY m.created_at DESC,m.id DESC LIMIT 1
       ) reply ON true
       LEFT JOIN LATERAL (
         SELECT array_agg(DISTINCT tu.name) AS tools,
           COALESCE(array_agg(DISTINCT p) FILTER (WHERE p IS NOT NULL),'{}') AS files
         FROM tool_usage tu LEFT JOIN LATERAL unnest(tu.paths) p ON true
         WHERE tu.owner_id=u.owner_id AND tu.turn_id=u.id
       ) used ON true
       WHERE u.owner_id=$1 AND u.id=$2`,
      [ownerId, turnId],
    );
    const turn = rows[0];
    if (!turn) return false;
    const files = (turn.files ?? []).slice(0, 40);
    // A turn that touched no project file still belongs to the thread it ran in: the thread's
    // Most recent project is the turn's project, so work on a project is not lost just because
    // This particular turn only talked about it.
    let project = projectOf(files);
    if (!project && turn.thread_id) {
      const previous = await pool.query<{ project: string }>(
        `SELECT project FROM memory_episodes
         WHERE owner_id=$1 AND thread_id=$2 AND project<>'' ORDER BY at DESC LIMIT 1`,
        [ownerId, turn.thread_id],
      );
      project = previous.rows[0]?.project ?? '';
    }
    await pool.query(
      `INSERT INTO memory_episodes(
         id,owner_id,turn_id,thread_id,project,asked,answered,tools,files,
         source_message_id,reply_message_id,at)
       VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (owner_id,turn_id) WHERE turn_id IS NOT NULL DO UPDATE SET
         project=EXCLUDED.project,asked=EXCLUDED.asked,answered=EXCLUDED.answered,
         tools=EXCLUDED.tools,files=EXCLUDED.files,
         source_message_id=EXCLUDED.source_message_id,reply_message_id=EXCLUDED.reply_message_id`,
      [
        ownerId,
        turn.id,
        turn.thread_id,
        project,
        turn.prompt.slice(0, episodeAskChars),
        (turn.reply_text ?? '').slice(0, episodeAnswerChars),
        turn.tools ?? [],
        files,
        turn.message_id,
        turn.reply_id,
        turn.reply_at ?? turn.created_at,
      ],
    );
    prune();
    return true;
  }

  /**
   * Records finished turns the recorder missed, such as the turn that was running when the
   * process stopped. Bounded to a recent window and a few turns, and idempotent, so it can run
   * before any new turn without cost growing with the history.
   */
  async function recordPending({ hours = 24 * 7, limit = 20 } = {}) {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT u.id FROM turns u
       WHERE u.owner_id=$1
         AND (
           -- A turn that gave up is recorded here like any other ending: this record answers
           -- "what happened", not "is it done". Its job is to keep what was tried, and "I could
           -- not do this" is the row an agent needs most - one that cannot recall it tries the
           -- same thing again forever. A reader that skips a give-up to ask whether the work is
           -- finished is right; this one is not asking that.
           (u.status IN ('succeeded','failed','cancelled','waiting','gave_up')
             AND u.finished_at IS NOT NULL AND u.finished_at > now() - make_interval(hours => $2))
           -- A turn killed before it could finish never gets a finished_at. Ten minutes after
           -- it started, the next boot records what it asked and what it touched.
           OR (u.status='running' AND u.created_at < now() - interval '10 minutes'
             AND u.created_at > now() - make_interval(hours => $2))
         )
         AND NOT EXISTS (SELECT 1 FROM memory_episodes e WHERE e.owner_id=u.owner_id AND e.turn_id=u.id)
       ORDER BY COALESCE(u.finished_at,u.created_at) DESC LIMIT $3`,
      [ownerId, hours, limit],
    );
    let written = 0;
    for (const row of rows) if (await record(row.id)) written++;
    return written;
  }

  /**
   * The relevant slice for a new request: a word search over what was asked and answered,
   * ranked, then packed into a character budget. No model, no embeddings, and the result says
   * whether it was cut, so a caller never presents a partial record as the whole one.
   */
  async function recall(input: {
    query: string;
    project?: string;
    budget?: number;
    limit?: number;
  }): Promise<EpisodeRecall> {
    const query = input.query.trim();
    const project = input.project?.trim() || null;
    const budget = input.budget ?? episodeRecallBudget;
    const limit = input.limit ?? episodeRecallLimit;
    const select = `SELECT e.id,e.turn_id,e.thread_id,e.project,e.asked,e.answered,e.tools,e.files,
        e.source_message_id,e.reply_message_id,e.at,count(*) OVER () AS total
      FROM memory_episodes e CROSS JOIN t`;
    const order = 'ORDER BY rank DESC,at DESC,id DESC LIMIT $4';
    const ranked = `WITH t AS (
        SELECT CASE WHEN $2::text='' THEN NULL
          ELSE replace(plainto_tsquery('english',$2)::text,'&','|')::tsquery END AS q)
      ,found AS (${select}
        WHERE e.owner_id=$1 AND ($3::text IS NULL OR e.project=$3)
          AND (t.q IS NULL OR to_tsvector('english',e.asked||' '||e.answered) @@ t.q))`;
    const statement = (body: string) =>
      `${body} SELECT id,turn_id,thread_id,project,asked,answered,tools,files,
         source_message_id,reply_message_id,at,total,
         CASE WHEN t.q IS NULL THEN 0
           ELSE ts_rank_cd(to_tsvector('english',asked||' '||answered),t.q,1) END AS rank
       FROM found CROSS JOIN t ${order}`;
    const values = [ownerId, query, project, limit];
    let matched: EpisodeRecall['matched'] = query ? 'full-text' : 'recent';
    let rows = (await pool.query<EpisodeRow>(statement(ranked), values)).rows;
    // A word search misses a plural, a typo or a different word for the same thing. The
    // Fallback looks for the words themselves, and says so, rather than answering nothing.
    const terms = query ? words(query) : [];
    if (!rows.length && terms.length) {
      matched = 'words';
      const like = terms.map((term) => `%${term}%`);
      rows = (
        await pool.query<EpisodeRow>(
          statement(`WITH t AS (SELECT NULL::tsquery AS q, $2::text AS query)
            ,found AS (${select}
              WHERE e.owner_id=$1 AND ($3::text IS NULL OR e.project=$3)
                AND (e.asked ILIKE ANY($5::text[]) OR e.answered ILIKE ANY($5::text[])))`),
          [...values, like],
        )
      ).rows;
    }
    // Nothing matched the words, or the request named nothing the record knows. The record is
    // Still what came before this request, so the newest turns answer, exactly as the notes do
    // When no note matches: an empty answer would claim there was nothing to remember.
    if (!rows.length) {
      matched = 'recent';
      rows = (await pool.query<EpisodeRow>(statement(ranked), [ownerId, '', project, limit])).rows;
    }
    const totalMatches = Number(rows[0]?.total ?? 0);
    // Asking the same thing twice is two turns but one piece of history. The slice keeps the
    // Best-ranked copy of each request, so the budget is spent on distinct work, and it says
    // The slice was cut rather than pretending the duplicates were never there.
    const seen = new Set<string>();
    const unique = rows.filter((row) => {
      const key = row.asked.toLowerCase().replace(/\s+/g, ' ').trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const episodes: Episode[] = [];
    let used = 0;
    let complete = unique.length === rows.length;
    for (const row of unique) {
      if (episodes.length >= limit) {
        complete = false;
        break;
      }
      const episode: Episode = {
        id: row.id,
        at: row.at.toISOString(),
        project: row.project,
        asked: row.asked,
        answered: row.answered,
        tools: row.tools ?? [],
        files: (row.files ?? []).slice(0, 6),
        turnId: row.turn_id,
        threadId: row.thread_id,
        messageId: row.source_message_id,
        replyId: row.reply_message_id,
      };
      const cost = JSON.stringify(episode).length;
      if (used + cost > budget) {
        complete = false;
        break;
      }
      used += cost;
      episodes.push(episode);
    }
    return { episodes, matched, totalMatches, complete };
  }

  return { record, recordPending, recall };
}

export type EpisodicMemory = ReturnType<typeof createEpisodicMemory>;
