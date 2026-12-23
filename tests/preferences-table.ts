import { preferencesTableSql } from '../src/server/schema.ts';

/**
 * A `preferences` table for a test fixture, built from the same list the migration uses.
 *
 * The foreign keys are dropped: a fixture builds only the tables its test needs, so a reference to
 * `turns` would fail in the ones that do not create it, and no test here is about the constraint.
 * Everything else, including every default and check, comes from the migration's own definition.
 */
export function testPreferencesTable() {
  return preferencesTableSql().replace(
    /\s+REFERENCES\s+[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)(\s+ON\s+DELETE\s+[A-Z]+(\s+[A-Z]+)?)?/gi,
    '',
  );
}
