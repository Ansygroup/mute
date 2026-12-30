import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
await pool.query(`CREATE TABLE IF NOT EXISTS model_usage (
  id text PRIMARY KEY, owner_id text NOT NULL, turn_id uuid,
  cost_usd double precision, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE model_usage ADD COLUMN IF NOT EXISTS run_id uuid;
ALTER TABLE model_usage ADD COLUMN IF NOT EXISTS parent_run_id uuid;
ALTER TABLE model_usage ADD COLUMN IF NOT EXISTS session_id uuid;
ALTER TABLE model_usage ADD COLUMN IF NOT EXISTS browser_id text;
ALTER TABLE model_usage ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}';
ALTER TABLE model_usage ADD COLUMN IF NOT EXISTS first_token_ms integer;
CREATE INDEX IF NOT EXISTS model_usage_owner_time ON model_usage(owner_id,created_at);
CREATE INDEX IF NOT EXISTS model_usage_turn ON model_usage(turn_id);
CREATE INDEX IF NOT EXISTS model_usage_session_time ON model_usage(session_id,created_at);
CREATE TABLE IF NOT EXISTS app_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id text NOT NULL,
  turn_id uuid NOT NULL, action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_actions ADD COLUMN IF NOT EXISTS basis jsonb;`);
console.log('schema ok');
await pool.end();
