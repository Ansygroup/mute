import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/*
 * Every statement the claims path runs names columns, and nothing until now checked that those
 * columns exist on the tables `db.ts` declares. The fake pool in the behaviour test answers
 * whatever column a statement names, so a statement ordering by a column that was never created
 * passes there and fails against a real database - which is what happened: `ORDER BY created_at`
 * on a table that only has `taken_at`.
 *
 * This reads the two source files as text. That is deliberate: the schema lives inside a template
 * literal in `db.ts` and is not importable as data, and the claim being tested is about the SQL
 * these files contain, not about their behaviour.
 */

const DB = readFileSync(new URL('../src/server/db.ts', import.meta.url), 'utf8');
const CLAIMS = readFileSync(new URL('../src/server/browser-claims.ts', import.meta.url), 'utf8');

/** Columns each declared table has, from CREATE TABLE plus any later ADD COLUMN. */
function declaredColumns(source: string): Map<string, Set<string>> {
  const tables = new Map<string, Set<string>>();
  for (const match of source.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)\s*\(([\s\S]*?)\n\s*\);/g)) {
    const [, name, body] = match;
    const columns = new Set<string>();
    let depth = 0;
    let item = '';
    const items: string[] = [];
    for (const character of body ?? '') {
      if (character === '(') depth += 1;
      if (character === ')') depth -= 1;
      if (character === ',' && depth === 0) {
        items.push(item);
        item = '';
        continue;
      }
      item += character;
    }
    items.push(item);
    for (const entry of items) {
      const trimmed = entry.replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (/^(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK)\b/i.test(trimmed)) continue;
      const column = /^(\w+)\s+\w/.exec(trimmed)?.[1];
      if (column) columns.add(column);
    }
    tables.set(name!, columns);
  }
  for (const match of source.matchAll(/ALTER TABLE (\w+)\s+ADD COLUMN IF NOT EXISTS (\w+)/g)) {
    tables.get(match[1]!)?.add(match[2]!);
  }
  return tables;
}

/** Every backtick statement in the claims file that touches a claims table. */
function statements(source: string): string[] {
  return [...source.matchAll(/`([^`]*browser_claim[^`]*)`/g)].map((match) => match[1]!);
}

const SKIP = new Set([
  'select',
  'from',
  'where',
  'and',
  'or',
  'order',
  'by',
  'limit',
  'desc',
  'asc',
  'into',
  'values',
  'returning',
  'delete',
  'insert',
  'not',
  'in',
  'as',
  'unnest',
  'on',
  'conflict',
  'do',
  'nothing',
  'update',
  'set',
  'distinct',
]);

type Named = { column: string; table?: string };

/** Bare column identifiers a statement names, with the table each clause binds to when it is clear. */
function namedColumns(statement: string): Named[] {
  const found: Named[] = [];
  const push = (raw: string | undefined, table?: string) => {
    const name = (raw ?? '').trim().toLowerCase();
    if (!name || SKIP.has(name)) return;
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) return;
    if (name.startsWith('browser_claim')) return;
    found.push(table ? { column: name, table } : { column: name });
  };
  // A SELECT list belongs to the table its FROM names, and an INSERT's list to the table it writes,
  // so a column that exists on the other claims table is caught rather than waved through.
  for (const match of statement.matchAll(/SELECT\s+([\s\S]*?)\s+FROM\s+(\w+)/g)) {
    for (const item of match[1]!.split(',')) push(item, match[2]);
  }
  for (const match of statement.matchAll(/INSERT INTO (\w+)\s*\(([^)]*)\)/g)) {
    for (const item of match[2]!.split(',')) push(item, match[1]);
  }
  // ORDER BY and WHERE are checked against every table the statement names: in the prune they span
  // the outer DELETE and the subquery, and both are the same table.
  for (const match of statement.matchAll(/ORDER BY\s+([\s\S]*?)(?:LIMIT|\n\s*\)|`|$)/g)) {
    for (const item of match[1]!.split(',')) push(item.trim().split(/\s+/)[0]);
  }
  for (const match of statement.matchAll(/(?:WHERE|AND|SET)\s+(\w+)\s*=/g)) push(match[1]);
  for (const match of statement.matchAll(/(\w+)\s+NOT IN/g)) push(match[1]);
  return found;
}

const tables = declaredColumns(DB);
const list = statements(CLAIMS);

test('the schema declares the claims tables this test reads', () => {
  assert.ok(
    tables.has('browser_claim_snapshots'),
    'browser_claim_snapshots is not declared in db.ts',
  );
  assert.ok(tables.has('browser_claim_blocks'), 'browser_claim_blocks is not declared in db.ts');
  // A gate that cannot see must fail: if the extraction broke, every statement below would pass
  // over an empty list.
  assert.ok(
    (tables.get('browser_claim_snapshots')?.size ?? 0) >= 8,
    `only ${tables.get('browser_claim_snapshots')?.size ?? 0} columns read from browser_claim_snapshots`,
  );
});

test('the claims file still has statements this test can read', () => {
  assert.ok(list.length >= 4, `found ${list.length} claims statements, expected at least 4`);
});

test('every column a claims statement names exists on the tables it names', () => {
  const problems: string[] = [];
  let checked = 0;
  for (const statement of list) {
    const named = [...statement.matchAll(/browser_claim_\w+/g)].map((match) => match[0]);
    const allowed = new Set<string>();
    for (const table of named) for (const column of tables.get(table) ?? []) allowed.add(column);
    if (named.length === 0) continue;
    const columns = namedColumns(statement);
    assert.ok(columns.length > 0, `no columns read from statement: ${statement.slice(0, 80)}`);
    for (const { column, table } of columns) {
      checked += 1;
      if (table ? tables.get(table)?.has(column) : allowed.has(column)) continue;
      const first = statement.trim().split('\n')[0]!.slice(0, 60);
      problems.push(
        table
          ? `${column} is named by "${first}" but is not a column of ${table}`
          : `${column} is named by "${first}" but is not a column of ${named.join(', ')}`,
      );
    }
  }
  assert.ok(checked >= 15, `only ${checked} column references checked`);
  assert.deepEqual(problems, [], `\n${[...new Set(problems)].join('\n')}\n`);
});
