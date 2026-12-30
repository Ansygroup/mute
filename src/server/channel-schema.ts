/*
 * The channel tables. They are created with the base schema rather than when a messaging adapter is
 * configured, because the message view reads the outbox: /api/state selects a reply's delivery
 * state from channel_outbox, and an install with no channel configured still reads messages. When
 * these lived only inside createChannels, every /api/state call on such an install failed with a
 * 500, because the table the query names did not exist.
 */
export const channelSchemaSql = `CREATE TABLE IF NOT EXISTS channel_inbox (
    source_id text PRIMARY KEY, provider text NOT NULL, account_id text NOT NULL, sender_id text NOT NULL,
    thread_id text NOT NULL, text text NOT NULL, received_at timestamptz NOT NULL,
    turn_id uuid REFERENCES turns(id), state text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now(),
    message_id uuid, owner_id text NOT NULL, channel text
  );
  CREATE TABLE IF NOT EXISTS channel_outbox (
    message_id uuid PRIMARY KEY, source_id text NOT NULL REFERENCES channel_inbox(source_id),
    state text NOT NULL DEFAULT 'pending', provider_message_id text, reason text,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS provider_reply_id text;
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]';
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS conversation_thread_id uuid;
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS media_usage_ids text[] NOT NULL DEFAULT '{}';
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS provider_message_ids text[] NOT NULL DEFAULT '{}';
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS approval_delivery text
    CHECK (approval_delivery IN ('buttons','written'));
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS presentation jsonb;
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS claim_id uuid;
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS live_status text;
  CREATE INDEX IF NOT EXISTS channel_inbox_pending ON channel_inbox(state,created_at);
  CREATE INDEX IF NOT EXISTS channel_outbox_pending ON channel_outbox(state,created_at);
  CREATE INDEX IF NOT EXISTS channel_outbox_source ON channel_outbox(source_id);
  CREATE INDEX IF NOT EXISTS channel_inbox_turn ON channel_inbox(turn_id);
  CREATE INDEX IF NOT EXISTS channel_inbox_channel ON channel_inbox(owner_id,channel,state,received_at DESC)`;
