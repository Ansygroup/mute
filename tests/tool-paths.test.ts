import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathsFromArguments, toolPathLimit } from '../src/shared/tool-paths.ts';

test('a call keeps the paths it names and nothing else', () => {
  const paths = pathsFromArguments({
    file_path: 'src/server/project-brief.ts',
    cwd: './work',
    extra: ['/tmp/report.md', 'see tests/project-memory.test.ts:42 for the case'],
    command: 'tsx --test tests/project-memory.test.ts',
  });
  assert.deepEqual(paths, [
    'src/server/project-brief.ts',
    './work',
    '/tmp/report.md',
    'tests/project-memory.test.ts',
  ]);
});

test('a string that looks like a secret never becomes a path', () => {
  const paths = pathsFromArguments({
    file_path: 'src/ok.ts',
    token: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    note: '/secrets/password.txt',
    key: 'sk-live-abcdefghijklmnopqrstuvwxyz',
    blob: 'src/aGVsbG8gd29ybGQgdGhpcyBpcyBhIGxvbmcgYmxvYg.ts',
    url: 'https://example.test/path/to/file.json',
  });
  assert.deepEqual(paths, ['src/ok.ts']);
});

test('a call that names no path keeps none', () => {
  assert.deepEqual(pathsFromArguments({ query: 'weather in giza', limit: 5 }), []);
  assert.deepEqual(pathsFromArguments(null), []);
  assert.deepEqual(pathsFromArguments('just a sentence'), []);
});

test('the list is short, whatever the call carries', () => {
  const many = Array.from({ length: 30 }, (_, index) => `src/file-${index}.ts`);
  const paths = pathsFromArguments({ files: many });
  assert.equal(paths.length, toolPathLimit);
  assert.deepEqual(paths, many.slice(0, toolPathLimit));
});
