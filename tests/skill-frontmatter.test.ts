import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parseFrontmatter } from '@earendil-works/pi-coding-agent';
import { createSkillLibrary } from '../src/providers/pi/skills.ts';
import { coreSkills } from '../src/runtime/prompt.ts';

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

const skillFiles = [runtimeSkills, ...appSkillRoots].flatMap((root) =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => ({ name: entry.name, path: `${root}${entry.name}/SKILL.md` })),
);

test('every bundled SKILL.md frontmatter parses with a name and description', () => {
  const failures = skillFiles.flatMap(({ name, path }) => {
    if (coreSkills.includes(name)) return [];
    try {
      const { frontmatter } = parseFrontmatter(readFileSync(path, 'utf8'));
      const valid =
        typeof frontmatter.name === 'string' &&
        frontmatter.name.trim() !== '' &&
        typeof frontmatter.description === 'string' &&
        frontmatter.description.trim() !== '';
      return valid ? [] : [`${name}: missing name or description`];
    } catch (error) {
      return [`${name}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`];
    }
  });
  assert.deepEqual(failures, []);
});

test('the bundled skill library loads the way startup loads it', () => {
  assert.doesNotThrow(() => createSkillLibrary([runtimeSkills, ...appSkillRoots], coreSkills));
});
