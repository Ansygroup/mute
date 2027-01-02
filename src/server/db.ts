import { logFailure } from './failure-log.ts';
import pg from 'pg';
import { databaseUrl, ownerId } from './config.ts';
import { episodesSchema } from './episodic-memory.ts';
import { locksTable } from './locks.ts';
import { channelSchemaSql } from './channel-schema.ts';
import { preferencesTableSql, preferencesUpgradeSql } from './schema.ts';
import { transaction } from './transaction.ts';

export function poolSize(value: string | undefined, fallback: number) {
  const size = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(size) || size < 1)
    throw new Error('The database pool size must be a positive whole number.');
  return size;
}

export function createPool(config: pg.PoolConfig) {
  const created = new pg.Pool({
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ...config,
  });
  created.on('error', (error) => logFailure('database_idle_error', error));
  return created;
}

export const pool = createPool({
  connectionString: databaseUrl,
  max: poolSize(process.env.DATABASE_POOL_MAX, 12),
});

const cancellationQueues = new WeakMap<pg.Pool, Promise<void>>();
const cancellationPools = new WeakMap<pg.Pool, pg.Pool>();

export async function cancellationTransaction<T>(
  action: (client: pg.PoolClient) => Promise<T>,
  database = pool,
) {
  const previous = cancellationQueues.get(database);
  let resume!: () => void;
  const queued = new Promise<void>((resolve) => {
    resume = resolve;
  });
  cancellationQueues.set(database, queued);
  await previous;
  try {
    let control = cancellationPools.get(database);
    if (!control || control.ending || control.ended) {
      control = createPool({
        ...database.options,
        password: database.options.password,
        max: 1,
        min: 0,
        idleTimeoutMillis: 15_000,
        allowExitOnIdle: true,
      });
      cancellationPools.set(database, control);
    }
    return await transaction(action, control);
  } finally {
    resume();
    if (cancellationQueues.get(database) === queued) cancellationQueues.delete(database);
  }
}

export async function initializeDatabase() {
  if (!databaseUrl)
    throw new Error('Run pnpm run dev to configure the local database, or set DATABASE_URL.');
  await pool.query(`
    ${locksTable};
    CREATE TABLE IF NOT EXISTS threads (
      id uuid PRIMARY KEY, owner_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      archived_at timestamptz
    );
    CREATE UNIQUE INDEX IF NOT EXISTS threads_active_owner ON threads(owner_id) WHERE archived_at IS NULL;
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS observer_session_id uuid NOT NULL DEFAULT gen_random_uuid();
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS chat_restarted_at timestamptz;
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS chat_cleared_at timestamptz;
    ALTER TABLE threads ADD COLUMN IF NOT EXISTS trimmed_noticed_at timestamptz;
    CREATE TABLE IF NOT EXISTS turns (
      id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid NOT NULL REFERENCES threads(id),
      session_id uuid NOT NULL, source text NOT NULL, source_id text, message_id uuid, prompt text NOT NULL,
      channel text NOT NULL DEFAULT 'web', channel_source_id text, status text NOT NULL DEFAULT 'queued', waiting_reason text,
      background boolean NOT NULL DEFAULT false, error text,
      created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, finished_at timestamptz
    );
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS channel_source_id text;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS parent_turn_id uuid;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS proactive boolean NOT NULL DEFAULT false;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS start_after timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS withdrawn boolean NOT NULL DEFAULT false;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS context_exhausted boolean NOT NULL DEFAULT false;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS unverified_claim text;
    -- Why a turn stopped when it was not a provider failure and not the owner's work: the
    -- same call failing in a row is 'circles'. The sentence the owner reads is in error.
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS stop_cause text;
    -- Why something other than the turn's own work stopped it, written by whatever knew at the
    -- moment it stopped the turn: 'runtime_limit' when the wall clock fired. The lease sweep reads
    -- this rather than inferring a reason from an expired lease, which is how a turn the clock
    -- stopped came to be recorded as interrupted. Null when the turn ended on its own.
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS stop_reason text;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS outside_action_at timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS fence_token integer NOT NULL DEFAULT 0;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0;
    -- The set of calls a scheduled turn had refused when it asked its question, so the next
    -- question with the same set behind it ends the turn instead of asking the person again.
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS question_grant_key text;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS question_grant_history text;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS restart_resumes integer NOT NULL DEFAULT 0;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS received_at timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS first_token_at timestamptz;
    -- When the answer's request left for the provider, and when its headers came back. The gap
    -- Between them is the network and the provider's own queue, which first_token_at cannot
    -- Separate from prefill.
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS provider_sent_at timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS provider_first_byte_at timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS first_send_at timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS complete_at timestamptz;
    -- When this turn's reply was committed to the thread, in the same transaction as the message.
    -- The status is written after the reply, so a process that went away in between leaves a row
    -- saying running over a turn the owner already has the answer to. This is what tells the two
    -- apart: a turn that answered is never run again and never called interrupted.
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS answered_at timestamptz;
    -- What the turn spent, as the provider reported it. Null means the provider did not say,
    -- Which is not the same as zero: a turn with no usage recorded cannot be priced.
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS prompt_tokens integer;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS completion_tokens integer;
    -- The run a farm worker belongs to. A turn with one carries no authority of its own: the run
    -- holds the owner's permits, and the gate reads those, never the worker.
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS farm_run_id uuid;
    CREATE INDEX IF NOT EXISTS turns_farm_run ON turns(owner_id,farm_run_id) WHERE farm_run_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS turns_received ON turns(owner_id,received_at) WHERE received_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS turns_running_lease ON turns(owner_id,lease_expires_at) WHERE status='running';
    CREATE INDEX IF NOT EXISTS turns_withdrawn_message ON turns(message_id) WHERE withdrawn;
    CREATE INDEX IF NOT EXISTS turns_reaction_message ON turns(owner_id,message_id) WHERE starts_with(source_id,'reaction-reply:');
    CREATE OR REPLACE FUNCTION turns_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      NEW.session_id := COALESCE(NEW.session_id, CASE WHEN NEW.background THEN NEW.id ELSE NEW.thread_id END);
      RETURN NEW;
    END $$;
    DROP TRIGGER IF EXISTS turns_session ON turns;
    CREATE TRIGGER turns_session BEFORE INSERT ON turns FOR EACH ROW EXECUTE FUNCTION turns_session();
    CREATE INDEX IF NOT EXISTS turns_session_queue ON turns(session_id,status);
    CREATE INDEX IF NOT EXISTS turns_owner_session_time ON turns(owner_id,session_id,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS turns_owner_thread_time ON turns(owner_id,thread_id,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS turns_owner_parent ON turns(owner_id,parent_turn_id) WHERE parent_turn_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS turns_owner_source ON turns(owner_id,source_id) WHERE source_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS turns_thread_queue ON turns(thread_id,status,created_at,id);
    CREATE INDEX IF NOT EXISTS turns_owner_time ON turns(owner_id,created_at,id);
    CREATE INDEX IF NOT EXISTS turns_owner_session_time ON turns(owner_id,session_id,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS turns_parent ON turns(owner_id,parent_turn_id) WHERE parent_turn_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS turns_owner_started ON turns(owner_id,started_at DESC,id DESC) WHERE started_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS turns_owner_active ON turns(owner_id) WHERE status IN ('queued','running','waiting');
    CREATE UNIQUE INDEX IF NOT EXISTS turns_proactive_queued ON turns(owner_id,thread_id) WHERE proactive AND source='event' AND status='queued';
    CREATE TABLE IF NOT EXISTS turn_events (
      id uuid PRIMARY KEY, turn_id uuid NOT NULL REFERENCES turns(id), type text NOT NULL,
      summary text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS turn_events_turn_time ON turn_events(turn_id,created_at);
    CREATE INDEX IF NOT EXISTS turn_events_type_time ON turn_events(type,created_at DESC);
    CREATE INDEX IF NOT EXISTS turn_events_progress ON turn_events(turn_id,created_at,id) WHERE type IN ('step','steered');
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS run_id uuid;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS parent_run_id uuid;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS session_id uuid;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS browser_id text;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS detail text;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS outcome text;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS call_id uuid;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS site text;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS app text;
    ALTER TABLE turn_events ADD COLUMN IF NOT EXISTS command jsonb;
    CREATE INDEX IF NOT EXISTS turn_events_call ON turn_events(turn_id,call_id) WHERE call_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS model_call_traces (
      id uuid PRIMARY KEY, owner_id text NOT NULL, turn_id uuid NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
      call jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS model_call_traces_turn ON model_call_traces(turn_id,created_at);
    CREATE INDEX IF NOT EXISTS model_call_traces_age ON model_call_traces(created_at);
    CREATE TABLE IF NOT EXISTS tool_usage (
      id uuid PRIMARY KEY, owner_id text NOT NULL, turn_id uuid NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
      name text NOT NULL, arguments_chars integer NOT NULL, result_chars integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE tool_usage ADD COLUMN IF NOT EXISTS paths text[];
    CREATE INDEX IF NOT EXISTS tool_usage_age ON tool_usage(created_at);
    CREATE INDEX IF NOT EXISTS tool_usage_name ON tool_usage(owner_id,name,created_at);
    CREATE TABLE IF NOT EXISTS messages (
      id uuid PRIMARY KEY, owner_id text NOT NULL, role text NOT NULL, text text NOT NULL,
      display_text text,
      thread_id uuid REFERENCES threads(id), turn_id uuid REFERENCES turns(id),
      attachments jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now(),
      stream_id text, reaction text, assistant_reaction text, assistant_reacted_at timestamptz,
      reaction_revision integer NOT NULL DEFAULT 0, reply_to_message_id uuid REFERENCES messages(id),
      hidden_at timestamptz
    );
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_quote text;
    ${episodesSchema}
    CREATE TABLE IF NOT EXISTS feedback_drafts (
      id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid NOT NULL,
      summary text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS feedback_drafts_thread ON feedback_drafts(owner_id,thread_id,created_at);
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS display_text text;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS audio_caption text;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS suggestions jsonb;
    CREATE INDEX IF NOT EXISTS messages_task_suggestions ON messages(thread_id) WHERE suggestions IS NOT NULL;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS presentation jsonb;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS answer_choices jsonb;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS question_answer jsonb;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS card_choice boolean NOT NULL DEFAULT false;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS approval_answer boolean;
    CREATE INDEX IF NOT EXISTS messages_question_answer_reply ON messages(reply_to_message_id) WHERE question_answer IS NOT NULL;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered_channel text;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS hidden_at timestamptz;
    ALTER TABLE turns ADD COLUMN IF NOT EXISTS handoff_browser_id text;
    DROP INDEX IF EXISTS messages_hidden_thread;
    CREATE INDEX IF NOT EXISTS messages_hidden_thread_recent ON messages(owner_id,thread_id,hidden_at DESC,id DESC) WHERE hidden_at IS NOT NULL;
    DROP INDEX IF EXISTS messages_owner_agent_reaction_time;
    CREATE TABLE IF NOT EXISTS approvals (
      id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid REFERENCES threads(id),
      turn_id uuid REFERENCES turns(id), execution_turn_id uuid REFERENCES turns(id),
      action text NOT NULL, args jsonb NOT NULL, status text NOT NULL DEFAULT 'pending',
      created_at timestamptz NOT NULL DEFAULT now(),
      source_message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
      confirmation_message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
      result jsonb
    );
    ALTER TABLE approvals ADD COLUMN IF NOT EXISTS instruction_change jsonb;
    ALTER TABLE approvals ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS expected_revision integer,
      ADD COLUMN IF NOT EXISTS details jsonb,
      ADD COLUMN IF NOT EXISTS title text,
      ADD COLUMN IF NOT EXISTS decline text,
      ADD COLUMN IF NOT EXISTS card_question text,
      ADD COLUMN IF NOT EXISTS target text,
      ADD COLUMN IF NOT EXISTS initiative_id uuid,
      ADD COLUMN IF NOT EXISTS expires_at timestamptz,
      ADD COLUMN IF NOT EXISTS args_digest text,
      ADD COLUMN IF NOT EXISTS consumed_at timestamptz,
      -- What the owner found when he checked an action whose outcome Mute could not confirm.
      ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
      ADD COLUMN IF NOT EXISTS resolved_outcome text,
      ADD COLUMN IF NOT EXISTS resolved_note text;
    CREATE INDEX IF NOT EXISTS approvals_turn ON approvals(turn_id);
    CREATE INDEX IF NOT EXISTS approvals_execution_turn ON approvals(execution_turn_id);
    CREATE INDEX IF NOT EXISTS approvals_confirmation_message ON approvals(confirmation_message_id);
    CREATE INDEX IF NOT EXISTS approvals_memory_save ON approvals(owner_id,source_message_id) WHERE action='NOD_memory_save';
    CREATE INDEX IF NOT EXISTS approvals_grantable ON approvals(owner_id,action,target,created_at) WHERE status='approved';
    CREATE TABLE IF NOT EXISTS card_offers (
      id text NOT NULL, owner_id text NOT NULL, thread_id uuid NOT NULL REFERENCES threads(id),
      kind text NOT NULL, payload jsonb NOT NULL,
      valid_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(owner_id,thread_id,id)
    );
    CREATE INDEX IF NOT EXISTS card_offers_expiry ON card_offers(valid_until) WHERE valid_until IS NOT NULL;
    CREATE TABLE IF NOT EXISTS card_interactions (
      id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid NOT NULL REFERENCES threads(id),
      message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      turn_id uuid REFERENCES turns(id), session_id uuid NOT NULL,
      task_id uuid, task_revision integer,
      options jsonb NOT NULL, multiple boolean NOT NULL DEFAULT false,
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','selected','fulfilled','superseded','expired','cancelled')),
      selected_option_ids jsonb, valid_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS card_interactions_message ON card_interactions(owner_id,message_id);
    CREATE INDEX IF NOT EXISTS card_interactions_session_open ON card_interactions(owner_id,session_id) WHERE status='open';
    CREATE TABLE IF NOT EXISTS artifacts (
      id uuid PRIMARY KEY, owner_id text NOT NULL, thread_id uuid REFERENCES threads(id), name text NOT NULL,
      mime_type text NOT NULL, size integer NOT NULL, storage_path text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS artifact_versions (
      id uuid PRIMARY KEY, artifact_id uuid NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE, owner_id text NOT NULL,
      version integer NOT NULL CHECK (version > 0), storage_path text NOT NULL, size integer NOT NULL,
      mime_type text NOT NULL, source text NOT NULL CHECK (source IN ('upload','publish','store','restore')),
      sha256 text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (artifact_id, version)
    );
    CREATE INDEX IF NOT EXISTS artifact_versions_artifact ON artifact_versions(owner_id,artifact_id,version DESC);
    CREATE TABLE IF NOT EXISTS audio_messages (
      owner_id text NOT NULL, message_id uuid NOT NULL, thread_id uuid NOT NULL REFERENCES threads(id),
      fingerprint text NOT NULL, response jsonb, created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(owner_id,message_id)
    );
    ${preferencesTableSql()};
    ${preferencesUpgradeSql()};
    -- proactive_paused shipped with a default of false and was changed to true. ADD COLUMN IF NOT
    -- EXISTS cannot change the default of a column that already exists, so the change is its own
    -- statement and an upgraded database ends up with the same default as a fresh one.
    ALTER TABLE preferences ALTER COLUMN proactive_paused SET DEFAULT true;
    /* What each page said and where it said it, one row per block, written when the
       page is read. The browser window pins a claim to the row it came from, and a
       claim with no row here gets no pin. */
    CREATE TABLE IF NOT EXISTS browser_claim_snapshots (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id text NOT NULL,
      browser_id text NOT NULL, tab_id text NOT NULL, url text NOT NULL,
      page_width integer NOT NULL, page_height integer NOT NULL,
      scroll_x integer NOT NULL, scroll_y integer NOT NULL,
      taken_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS browser_claim_snapshots_tab ON browser_claim_snapshots(owner_id,tab_id,taken_at DESC);
    CREATE TABLE IF NOT EXISTS browser_claim_blocks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id text NOT NULL,
      snapshot_id uuid NOT NULL REFERENCES browser_claim_snapshots(id) ON DELETE CASCADE,
      text text NOT NULL, x real NOT NULL, y real NOT NULL, w real NOT NULL, h real NOT NULL
    );
    CREATE INDEX IF NOT EXISTS browser_claim_blocks_snapshot ON browser_claim_blocks(owner_id,snapshot_id);
    CREATE TABLE IF NOT EXISTS permission_rules (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id text NOT NULL,
      effect text NOT NULL CHECK (effect IN ('allow','ask')),
      action text NOT NULL, qualifier text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz,
      revoked_at timestamptz, use_count integer NOT NULL DEFAULT 0, last_used_at timestamptz
    );
    CREATE INDEX IF NOT EXISTS permission_rules_active ON permission_rules(owner_id) WHERE revoked_at IS NULL;
    CREATE INDEX IF NOT EXISTS messages_owner_time ON messages(owner_id,created_at);
    CREATE INDEX IF NOT EXISTS messages_thread_time ON messages(thread_id,created_at);
    CREATE INDEX IF NOT EXISTS messages_thread_visible_owner ON messages(owner_id,thread_id) WHERE hidden_at IS NULL;
    CREATE INDEX IF NOT EXISTS messages_thread_visible_time ON messages(owner_id,thread_id,created_at,id) WHERE hidden_at IS NULL;
    CREATE INDEX IF NOT EXISTS messages_thread_visible_ms ON messages(owner_id,thread_id,date_trunc('milliseconds',created_at AT TIME ZONE 'UTC') DESC,id DESC) WHERE hidden_at IS NULL;
    DROP TABLE IF EXISTS draft_instructions;
    DROP TABLE IF EXISTS browser_connections;
    DROP TABLE IF EXISTS credential_requests, credential_account_selections, password_manager_accounts;
    CREATE INDEX IF NOT EXISTS messages_turn_time ON messages(turn_id,created_at);
    CREATE INDEX IF NOT EXISTS messages_attachments ON messages USING gin (attachments jsonb_path_ops);
    CREATE INDEX IF NOT EXISTS messages_text_search ON messages USING gin (to_tsvector('english',text));
    ${channelSchemaSql}
  `);
  await pool.query(
    `UPDATE turns SET status='cancelled',finished_at=now()
     WHERE owner_id=$1 AND source='event' AND starts_with(source_id,'activity-check:') AND status='queued'`,
    [ownerId],
  );
  await transaction(async (artifacts) => {
    await artifacts.query('LOCK TABLE artifacts IN ACCESS EXCLUSIVE MODE');
    const existing = await artifacts.query(
      "SELECT 1 FROM pg_attribute WHERE attrelid='artifacts'::regclass AND attname='expires_at' AND NOT attisdropped",
    );
    await artifacts.query(`
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS expires_at timestamptz;
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS deleting_at timestamptz;
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'published'
        CHECK (visibility IN ('draft','published'));
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS captured boolean NOT NULL DEFAULT true;
      CREATE INDEX IF NOT EXISTS artifacts_drafts ON artifacts(owner_id,expires_at) WHERE visibility='draft';
      CREATE INDEX IF NOT EXISTS artifacts_cleanup ON artifacts(owner_id,COALESCE(deleting_at,expires_at),id)
        WHERE expires_at IS NOT NULL OR deleting_at IS NOT NULL;
    `);
    if (!existing.rowCount)
      await artifacts.query(
        `UPDATE artifacts a SET expires_at=clock_timestamp()+interval '24 hours'
         WHERE a.owner_id=$1 AND a.thread_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.owner_id=$1
           AND m.attachments @> jsonb_build_array(jsonb_build_object('id',a.id::text)))`,
        [ownerId],
      );
  }, pool);
}
