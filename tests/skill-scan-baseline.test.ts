import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { knownToolsFor, scanSkill } from '../src/shared/skill-scan.ts';
import { alwaysTaskTools, toolDefinitions } from '../src/runtime/tools.ts';

// Every skill installed before the body scan existed, with the number of findings it carried
// Then. The gate is for a new or a changed skill: this file may only shrink, never grow.
const baseline: Record<string, number> = JSON.parse(
  readFileSync(fileURLToPath(new URL('./skill-scan-baseline.json', import.meta.url)), 'utf8'),
);

const knownTools = new Set<string>([...Object.keys(toolDefinitions), ...alwaysTaskTools, 'nod']);
const runtimeSkills = fileURLToPath(new URL('../src/runtime/skills/', import.meta.url));
const skills = readdirSync(runtimeSkills, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  .map((entry) => ({ name: entry.name, path: `${runtimeSkills}${entry.name}/SKILL.md` }));

test('a new or changed skill carries no new finding', () => {
  const failures = skills.flatMap(({ name, path }) => {
    const text = readFileSync(path, 'utf8');
    const count = scanSkill(text, knownToolsFor(knownTools, text)).length;
    const allowed = baseline[name] ?? 0;
    return count > allowed ? [`${name}: ${count} findings, baseline ${allowed}`] : [];
  });
  assert.deepEqual(failures, []);
});

test('the baseline only shrinks', () => {
  const installed = new Set(skills.map(({ name }) => name));
  assert.deepEqual(
    Object.keys(baseline).filter((name) => !installed.has(name)),
    [],
  );
});
