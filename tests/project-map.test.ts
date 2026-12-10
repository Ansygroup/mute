import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const build = (...args: string[]) =>
  JSON.parse(
    execFileSync(
      'node',
      ['scripts/agents/project-map.mjs', '--budget', '2000', '--json', ...args],
      {
        encoding: 'utf8',
        timeout: 120_000,
      },
    ),
  );

test('the map names a useful part of the repo inside the budget', () => {
  const map = build();
  assert.equal(map.verdict, 'pass');
  assert.ok(map.claims.files_in_repo > 500, `files ${map.claims.files_in_repo}`);
  assert.ok(map.claims.named_files > 100, `named ${map.claims.named_files}`);
  assert.ok(
    map.claims.map_tokens_chars_over_4 <= 2_200,
    `tokens ${map.claims.map_tokens_chars_over_4}`,
  );
  assert.ok(map.claims.share_of_repo < 1, `share ${map.claims.share_of_repo}`);
});

test('every file the repo imports most is named', () => {
  const map = build();
  assert.equal(map.claims.top20_imported_named, 20);
});

test('every line carries the path, its size and its score', () => {
  const map = build();
  assert.ok(map.map.length > 0);
  for (const line of map.map) assert.match(line, /^(src|scripts)\/\S+\t~\d+t\t\d+$/);
});

test('a file the request names is in the map even with nothing importing it', () => {
  const map = build('--request', 'fix the capability catalog page');
  assert.ok(map.map.some((line: string) => line.includes('capability-check')));
  assert.ok(map.claims.forced_files > 0);
});
