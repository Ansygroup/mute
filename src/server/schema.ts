/**
 * The preferences table, in one list.
 *
 * Every column of `preferences` is written here once: the migration builds the table and its
 * upgrades from this list, and the test fixtures that need a preferences table build it from the
 * same place. A fixture that lists the columns by hand is a second schema, and it goes red every
 * time a preference is added, for a reason that has nothing to do with the test it belongs to.
 *
 * Order matters only for the CREATE; the upgrades add every column but `owner_id`, which is the
 * primary key and cannot be added by ALTER.
 */
export const preferencesColumns = [
  'owner_id text PRIMARY KEY',
  "notification_rule text NOT NULL DEFAULT ''",
  'time_zone text',
  "quiet_start text NOT NULL DEFAULT '22:00'",
  "quiet_end text NOT NULL DEFAULT '08:00'",
  'quiet_hours_enabled boolean NOT NULL DEFAULT true',
  'locale text',
  "hour_cycle text NOT NULL DEFAULT 'auto' CHECK (hour_cycle IN ('auto','h12','h23'))",
  "rules text NOT NULL DEFAULT ''",
  'speech_voice text',
  "speech_reply text NOT NULL DEFAULT 'auto' CHECK (speech_reply IN ('auto','voice','always','never'))",
  'proactive_paused boolean NOT NULL DEFAULT true',
  "local_keep_out text[] NOT NULL DEFAULT '{}'",
  'local_files_enabled boolean NOT NULL DEFAULT false',
  'voice_input_enabled boolean NOT NULL DEFAULT false',
  'reply_language text',
  'translator_mode text',
  'computer_use boolean NOT NULL DEFAULT false',
  "computer_keep_out text[] NOT NULL DEFAULT '{}'",
  'phone_offer_dismissed boolean NOT NULL DEFAULT false',
  'phone_offer_turn uuid REFERENCES turns(id) ON DELETE SET NULL',
] as const;

/** The table a fresh database gets. */
export function preferencesTableSql(name = 'preferences') {
  return `CREATE TABLE IF NOT EXISTS ${name} (${preferencesColumns.join(', ')})`;
}

/**
 * The upgrade an existing database needs: every column added if it is missing.
 *
 * A column definition carries its default and its check with it, so an upgraded table and a fresh
 * one end up the same shape.
 */
export function preferencesUpgradeSql() {
  return preferencesColumns
    .filter((column) => !column.startsWith('owner_id '))
    .map((column) => `ALTER TABLE preferences ADD COLUMN IF NOT EXISTS ${column}`)
    .join(';\n');
}
