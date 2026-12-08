import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// A server holds no file watchers.
// The only fs.watch in the tree belongs to the interactive agent mode.
// The measure job counted 2,663 fs_event handles on an idle server anyway.
// A new watcher in src needs its own reason instead of quietly costing handles.
const srcRoot = new URL('../src/', import.meta.url).pathname;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [path] : [];
  });
}

const watcher =
  /fs\.watch\(|\.watchFile\(|fsPromises\.watch\(|import\s*\{[^}]*\bwatch\b[^}]*\}\s*from\s*'node:fs'/;

test('the server source opens no file watchers', () => {
  const offenders = sourceFiles(srcRoot).filter((file) => watcher.test(readFileSync(file, 'utf8')));
  assert.deepEqual(offenders, []);
});
