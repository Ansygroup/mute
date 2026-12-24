import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/*
 * A routing table is a pointer, and a pointer that outlives its file is worse than none: the next
 * reader follows it into nothing and learns the page was a promise. These two tests keep the table
 * in AGENTS.md honest without a generator, an index or a dependency.
 */

const root = fileURLToPath(new URL('..', import.meta.url));
const routingTable = async () => {
  const agents = await readFile(join(root, 'AGENTS.md'), 'utf8');
  const section = agents.split('## Before you write')[1]?.split('\n## ')[0] ?? '';
  return {
    section,
    paths: [...section.matchAll(/\((\.[^)]*SKILL\.md)\)/g)].map((match) => match[1]!),
  };
};

test('every page the routing table names exists', async () => {
  const { paths } = await routingTable();
  assert.ok(paths.length >= 4, 'the routing table names the area pages');
  for (const path of paths) {
    const info = await stat(join(root, path)).catch(() => undefined);
    assert.ok(info?.isFile(), `${path} is named by AGENTS.md and is not there`);
  }
});

test('every page it names is a skill with a frontmatter name and a short body', async () => {
  const { paths } = await routingTable();
  for (const path of paths) {
    const text = await readFile(join(root, path), 'utf8');
    const close = text.indexOf('---', text.indexOf('---') + 3);
    assert.ok(close > 0, `${path} opens with frontmatter`);
    const front = text.slice(text.indexOf('---') + 3, close);
    assert.match(front, /^name: \S+/m, `${path} names itself`);
    assert.match(front, /^description: \S+/m, `${path} says what it is for`);
    const body = text
      .slice(close + 3)
      .split('\n')
      .filter((line) => line.trim()).length;
    assert.ok(body < 80, `${path} has ${body} lines of body; a page that long is not read`);
  }
});
