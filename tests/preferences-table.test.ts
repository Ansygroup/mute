import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  preferencesColumns,
  preferencesTableSql,
  preferencesUpgradeSql,
} from '../src/server/schema.ts';
import { testPreferencesTable } from './preferences-table.ts';

const name = (column: string) => column.split(' ')[0]!;

test('the fixture table has every column the migration creates', () => {
  const fixture = testPreferencesTable();
  for (const column of preferencesColumns) {
    assert.ok(fixture.includes(`${name(column)} `), `${name(column)} is missing from the fixture`);
  }
});

test('the fixture table drops foreign keys and keeps the rest of each definition', () => {
  const fixture = testPreferencesTable();
  assert.equal(/\bREFERENCES\b/i.test(fixture), false);
  assert.ok(fixture.includes('quiet_hours_enabled boolean NOT NULL DEFAULT true'));
  assert.ok(fixture.includes("hour_cycle text NOT NULL DEFAULT 'auto'"));
});

test('every column the preferences store selects exists in the table', async () => {
  // The store names its columns in one string, so a column that is not in the schema is a runtime
  // error the compiler cannot see. This is the only place both lists are in reach.
  const source = await readFile(new URL('../src/server/preferences.ts', import.meta.url), 'utf8');
  const selected = /const columns =\s*'([^']+)'/.exec(source)?.[1];
  assert.ok(selected, 'the store column list was not found');
  const columns = new Set(preferencesColumns.map(name));
  for (const entry of selected.split(',')) {
    const column = entry.includes(' AS ')
      ? /^([a-z_]+)/.exec(entry.trim())?.[1]
      : entry.trim().split(' ')[0];
    assert.ok(column, `could not read a column from ${entry}`);
    assert.ok(columns.has(column), `${column} is read by the store and missing from the table`);
  }
});

test('the upgrade adds every column except the key', () => {
  const upgrade = preferencesUpgradeSql();
  assert.equal(upgrade.includes('ADD COLUMN IF NOT EXISTS owner_id'), false);
  for (const column of preferencesColumns) {
    if (name(column) === 'owner_id') continue;
    assert.ok(upgrade.includes(`ADD COLUMN IF NOT EXISTS ${name(column)} `), name(column));
  }
});

test('a fresh table and an upgraded one carry the same columns', () => {
  const fresh = preferencesTableSql();
  const upgrade = preferencesUpgradeSql();
  for (const column of preferencesColumns) {
    assert.ok(fresh.includes(`${name(column)} `), `fresh: ${name(column)}`);
    if (name(column) !== 'owner_id')
      assert.ok(upgrade.includes(`${name(column)} `), `upgrade: ${name(column)}`);
  }
});
