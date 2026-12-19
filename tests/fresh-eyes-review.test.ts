import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createSkillLibrary } from '../src/providers/pi/skills.ts';
import { coreSkills } from '../src/runtime/prompt.ts';
import { alwaysTaskTools, toolDefinitions } from '../src/runtime/tools.ts';
import { knownToolsFor, scanSkill } from '../src/shared/skill-scan.ts';

const skillRoot = fileURLToPath(new URL('../src/runtime/skills/', import.meta.url));
const skillDir = join(skillRoot, 'fresh-eyes-review');
const read = (file: string) => readFileSync(join(skillDir, file), 'utf8');

test('the catalog lists fresh-eyes-review with a description that triggers on a design or a plan', () => {
  const library = createSkillLibrary(skillRoot, coreSkills);
  const entry = library.catalog.find(({ name }) => name === 'fresh-eyes-review');
  assert.ok(entry, 'fresh-eyes-review is missing from the skill catalog');
  const description = entry.description.toLowerCase();
  for (const phrase of ['design', 'plan', 'reviewers', 'conversation'])
    assert.ok(description.includes(phrase), `the description does not mention "${phrase}"`);
  assert.ok(
    entry.description.length <= 121,
    `the description is ${entry.description.length} characters`,
  );
});

test('the guide sends three lenses to a fresh context and names the report it leaves behind', () => {
  const guide = read('SKILL.md');
  assert.ok(guide.startsWith('---'), 'the guide does not open with its frontmatter');
  assert.ok(guide.includes('# Fresh-eyes review'), 'the guide body is missing');
  for (const lens of ['**Gaps**', '**Fit**', '**Buildability**'])
    assert.ok(guide.includes(lens), `the guide has no ${lens} lens`);
  assert.ok(
    guide.includes('`delegate`'),
    'the guide does not dispatch reviewers to a fresh context',
  );
  assert.ok(guide.includes('design-review-<date>.md'), 'the guide does not name the report file');
});

test('the reviewer prompts keep each lens blind to the conversation, and the gaps lens blind to the code', () => {
  const prompts = read('references/REVIEWER-PROMPTS.md');
  for (const lens of ['## Gaps', '## Fit', '## Buildability'])
    assert.ok(prompts.includes(lens), `the prompt file has no ${lens} section`);
  assert.ok(
    prompts.includes('You did not see the discussion that produced this document'),
    'the shared rules do not forbid asking for the conversation',
  );
  assert.ok(
    prompts.includes('Do not read the repository'),
    'the gaps lens can read the code, which hides what the document fails to say',
  );
});

test('the skill and its reference carry nothing the body scan refuses', () => {
  const knownTools = new Set<string>([...Object.keys(toolDefinitions), ...alwaysTaskTools, 'nod']);
  for (const file of ['SKILL.md', 'references/REVIEWER-PROMPTS.md']) {
    const text = read(file);
    assert.deepEqual(scanSkill(text, knownToolsFor(knownTools, text)), [], file);
  }
});
