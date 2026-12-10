/* Prints the skill catalog this build actually loads: the count and every name.
   The proof page quotes this number, so it has to come from a command that can be
   re-run, not from a count kept by hand. */
import { fileURLToPath } from 'node:url';
import { createSkillLibrary } from '../src/providers/pi/skills.ts';
import { coreSkills } from '../src/runtime/prompt.ts';

const library = createSkillLibrary(
  fileURLToPath(new URL('../src/runtime/skills/', import.meta.url)),
  coreSkills,
);
const names = library.catalog.map((skill) => skill.name).sort();
console.log(`skills: ${names.length}`);
console.log(`core (not counted): ${coreSkills.length} (${[...coreSkills].sort().join(', ')})`);
for (const name of names) console.log(`  ${name}`);
