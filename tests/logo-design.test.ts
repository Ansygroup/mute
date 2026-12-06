import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// The logo design skill is a package of text.
// Its SKILL.md names the references, scripts and templates it carries, and no image ships with it.
// This checks the package holds together and ships no trademarks.

const root = new URL('../skills/logo-design/', import.meta.url).pathname;
const skill = readFileSync(join(root, 'SKILL.md'), 'utf8');

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const files = walk(root).map((path) => path.slice(root.length));

test('logo design: the skill declares a name and a description', () => {
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(skill);
  assert.ok(frontmatter, 'SKILL.md has no frontmatter');
  assert.match(frontmatter[1], /^name: logo-design$/m);
  assert.match(frontmatter[1], /^description: .{80,}$/m);
});

test('logo design: every reference, script and template the skill names exists', () => {
  const named = new Set(
    [...skill.matchAll(/(?:references|scripts|templates)\/[a-z0-9._-]+\.[a-z0-9]+/g)].map(
      (match) => match[0],
    ),
  );
  assert.ok(named.size >= 20, `the skill names only ${named.size} files`);
  const missing = [...named].filter((path) => !existsSync(join(root, path)));
  assert.deepEqual(missing, []);
});

test('logo design: no image ships with the skill', () => {
  const images = files.filter((path) => /\.(svg|png|jpe?g|gif|webp|ico)$/i.test(path));
  assert.deepEqual(images, []);
});

test('logo design: the library scripts are left out with the images', () => {
  assert.equal(existsSync(join(root, 'scripts/search_library.py')), false);
  assert.equal(existsSync(join(root, 'scripts/build_catalog.py')), false);
  assert.equal(existsSync(join(root, 'references/library-guide.md')), false);
  assert.match(skill, /## Reference library/);
});

test('logo design: every python script compiles', () => {
  const python = spawnSync('python3', ['--version']);
  if (python.status !== 0) return;
  const scripts = files.filter((path) => path.startsWith('scripts/') && path.endsWith('.py'));
  assert.ok(scripts.length >= 7, `only ${scripts.length} scripts`);
  for (const script of scripts) {
    const result = spawnSync('python3', ['-m', 'py_compile', join(root, script)], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
  }
});
