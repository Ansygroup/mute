import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import test from 'node:test';
import { parseFrontmatter } from '@earendil-works/pi-coding-agent';
import { alwaysTaskTools, toolDefinitions } from '../src/runtime/tools.ts';

const runtimeSkills = fileURLToPath(new URL('../src/runtime/skills/', import.meta.url));
const appsRoot = fileURLToPath(new URL('../src/apps/', import.meta.url));
const appSkillRoots = readdirSync(appsRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `${appsRoot}${entry.name}/skills/`)
  .filter((root) => {
    try {
      return readdirSync(root).length > 0;
    } catch {
      return false;
    }
  });

// Tool names a guide may name in `tools`. The nod tool is assembled from muteActions,
// So it is not a key of toolDefinitions.
const knownTools = new Set<string>([...Object.keys(toolDefinitions), ...alwaysTaskTools, 'nod']);

// Tokens that only exist in another agent host. A guide copied from one of them would
// Read them as literal text here.
const foreignTokens = [
  '${CLAUDE_SESSION_ID}',
  '${CLAUDE_SKILL_DIR}',
  '${CLAUDE_PLUGIN_ROOT}',
  '${CLAUDE_PROJECT_DIR}',
  '$ARGUMENTS',
];

const skills = [runtimeSkills, ...appSkillRoots].flatMap((root) =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => ({
      name: entry.name,
      dir: join(root, entry.name),
      path: join(root, entry.name, 'SKILL.md'),
    })),
);

test('every guide names only tools the runtime has', () => {
  const failures = skills.flatMap(({ name, path }) => {
    const { frontmatter } = parseFrontmatter(readFileSync(path, 'utf8'));
    const named = [frontmatter.tools]
      .flat()
      .filter((tool): tool is string => typeof tool === 'string')
      .map((tool) => tool.trim())
      .filter(Boolean);
    return named
      .filter((tool) => !knownTools.has(tool))
      .map((tool) => `${name}: unknown tool "${tool}"`);
  });
  assert.deepEqual(failures, []);
});

test('every reference a guide links to exists', () => {
  const failures = skills.flatMap(({ name, dir, path }) => {
    const body = readFileSync(path, 'utf8');
    const missing: string[] = [];
    for (const match of body.matchAll(/\]\((references\/[^)#]+)(#[^)]*)?\)/g)) {
      const target = join(dir, match[1]);
      if (!existsSync(target) || !statSync(target).isFile()) missing.push(`${name}: ${match[1]}`);
    }
    return missing;
  });
  assert.deepEqual(failures, []);
});

test('no guide carries another host\u2019s tokens', () => {
  const failures = skills.flatMap(({ name, path }) => {
    const body = readFileSync(path, 'utf8');
    return foreignTokens
      .filter((token) => body.includes(token))
      .map((token) => `${name}: ${token}`);
  });
  assert.deepEqual(failures, []);
});
