// Keep the shipped script list and the guides in step.
// The guides tell the agent to run scripts by absolute path, and the workspace image installs
// Only the scripts listed in src/providers/docker/workspace-scripts.txt, so a guide may not
// Name a script the image does not ship and the list may not carry a script no guide uses.
// Run with --write to regenerate the list from the guides.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SKILLS = 'src/runtime/skills';
const LIST = 'src/providers/docker/workspace-scripts.txt';
const SHIPPED = '/opt/mute/scripts/';
// The Arabic pack is removed by #416. Delete this exemption when it merges.
const PENDING_REMOVAL = new Set([
  'adhkar',
  'arabic-pack',
  'hadith',
  'next-prayer',
  'prayer-times',
  'quran-verse',
  'translate',
  'word-of-day',
]);

const guides = readdirSync(SKILLS).filter((name) => {
  try {
    return readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8').length > 0;
  } catch {
    return false;
  }
});

const shipped = new Map();
const problems = [];
for (const guide of guides) {
  const text = readFileSync(join(SKILLS, guide, 'SKILL.md'), 'utf8');
  for (const match of text.matchAll(/node\s+(\S+\.mjs)/g)) {
    const path = match[1];
    if (path.startsWith(SHIPPED)) {
      const name = path.slice(SHIPPED.length);
      shipped.set(name, [...(shipped.get(name) ?? []), guide]);
      continue;
    }
    if (PENDING_REMOVAL.has(guide)) continue;
    problems.push(`${guide}: ${path} is not under ${SHIPPED}`);
  }
}

if (process.argv.includes('--write')) {
  const names = [...shipped.keys()].sort();
  writeFileSync(LIST, names.length ? `${names.join('\n')}\n` : '');
  console.log(`check-guide-scripts: wrote ${names.length} scripts to ${LIST}`);
  process.exit(0);
}

const listed = readFileSync(LIST, 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean);
for (const name of shipped.keys())
  if (!listed.includes(name))
    problems.push(`${LIST}: missing ${name} (used by ${shipped.get(name).join(', ')})`);
for (const name of listed)
  if (!shipped.has(name)) problems.push(`${LIST}: ${name} is shipped but no guide uses it`);
for (const name of shipped.keys())
  if (!existsSync(join('scripts', name)))
    problems.push(`${LIST}: scripts/${name} does not exist, so the image build would fail`);

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(
    `check-guide-scripts: ${problems.length} problem(s); run node scripts/check-guide-scripts.mjs --write after fixing`,
  );
  process.exit(1);
}
console.log(`check-guide-scripts: ${shipped.size} scripts, ${guides.length} guides, in step`);
