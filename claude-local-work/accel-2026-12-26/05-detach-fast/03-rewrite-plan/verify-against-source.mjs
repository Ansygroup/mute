// Read-only measurement: runs this folder's own module over a changelog file
// given as an argument and prints the retirement plan. Writes nothing.
import { readFileSync } from 'node:fs';

import { planRetirement } from './changelog-era-split.mjs';

const [file, keepFrom] = process.argv.slice(2);
if (!file || !keepFrom) {
  console.error('usage: node verify-against-source.mjs <changelog-file> <keep-from-version>');
  process.exit(2);
}
const plan = planRetirement(readFileSync(file, 'utf8'), keepFrom);
console.log(
  JSON.stringify(
    {
      keepFrom: plan.keepFrom,
      keptSections: plan.keptVersions.length,
      keptRange: [plan.keptVersions[0], plan.keptVersions.at(-1)],
      retiredSections: plan.retiredVersions.length,
      retiredRange: [plan.retiredVersions[0], plan.retiredVersions.at(-1)],
      occurrences: plan.occurrences,
      removable: plan.removable,
      remainingInFile: plan.remainingInFile,
    },
    null,
    2,
  ),
);
