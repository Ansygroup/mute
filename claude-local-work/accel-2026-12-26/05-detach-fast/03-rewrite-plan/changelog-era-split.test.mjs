// Synthetic fixtures only: invented versions, dates and entries. No
// repository text. The old-name slug is assembled from parts so this file
// itself carries no live reference.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  compareVersions,
  countOldNameOccurrences,
  parseChangelog,
  parseVersion,
  planRetirement,
  splitAtEra,
} from './changelog-era-split.mjs';

const SLUG = ['n8n', 'io/nod'].join('-');
const SITE = ['nod', 'n8n', 'io'].join('.');
const BUNDLE = ['io', 'n8n', 'nod'].join('.');

const FIXTURE = [
  '# Desktop changelog',
  '',
  `Entries below 1.0.0 are the history of Nod, see the ${SLUG} releases.`,
  '',
  '## 1.2.0 - 2026-02-01',
  '',
  '- **rename:** Say the product started from Nod. (#9)',
  '',
  '## 1.0.0 - 2026-01-15',
  '',
  '- First own-era release.',
  '',
  '## 0.9.0 - 2026-01-01',
  '',
  `- Old entry. (${SLUG} #1)`,
  `- Another nod mention and the site ${SITE}.`,
  '',
  '## 0.8.0 - 2025-12-20',
  '',
  `- Older still, bundle ${BUNDLE} and action NOD_do_thing.`,
  '',
].join('\n');

test('parseVersion and compareVersions order numerically, not lexically', () => {
  assert.deepEqual(parseVersion('0.10.4'), [0, 10, 4]);
  assert.ok(compareVersions([0, 10, 4], [0, 9, 9]) > 0);
  assert.equal(compareVersions([1, 0, 0], [1, 0, 0]), 0);
  assert.throws(() => parseVersion('1.0'), /not a version/);
  assert.throws(() => parseVersion('v1.0.0'), /not a version/);
});

test('parsing then rejoining reproduces the input byte-for-byte', () => {
  const { preamble, sections } = parseChangelog(FIXTURE);
  assert.equal(preamble + sections.map((s) => s.text).join(''), FIXTURE);
  assert.deepEqual(
    sections.map((s) => s.versionText),
    ['1.2.0', '1.0.0', '0.9.0', '0.8.0'],
  );
});

test('splitAtEra keeps the boundary section and everything newer, verbatim', () => {
  const split = splitAtEra(FIXTURE, '1.0.0');
  assert.deepEqual(split.keptVersions, ['1.2.0', '1.0.0']);
  assert.deepEqual(split.retiredVersions, ['0.9.0', '0.8.0']);
  assert.ok(split.keptText.startsWith('## 1.2.0 - 2026-02-01'));
  assert.ok(!split.keptText.includes('## 0.9.0'));
  assert.equal(split.preamble + split.keptText + split.retiredText, FIXTURE);
});

test('splitAtEra refuses a missing boundary instead of guessing the era', () => {
  assert.throws(() => splitAtEra(FIXTURE, '1.1.0'), /boundary section 1.1.0 is missing/);
  assert.throws(() => splitAtEra(FIXTURE, '9.9.9'), /no sections at or above/);
});

test('malformed changelogs are refused, never partially split', () => {
  const duplicate = FIXTURE.replace('## 1.0.0', '## 1.2.0');
  assert.throws(() => parseChangelog(duplicate), /duplicate version section: 1.2.0/);

  const ascending = [
    '## 0.8.0 - 2025-12-20',
    '',
    '- old',
    '',
    '## 1.0.0 - 2026-01-15',
    '',
    '- new',
    '',
  ].join('\n');
  assert.throws(() => parseChangelog(ascending), /not newest-first/);

  const strayHeading = FIXTURE + '\n## Unreleased\n\n- pending\n';
  assert.throws(() => parseChangelog(strayHeading), /unrecognised level-2 heading/);

  assert.throws(() => parseChangelog('# No sections\n'), /no version sections/);
  assert.throws(() => parseChangelog(''), /non-empty string/);
});

test('CRLF headings parse and kept bytes stay CRLF', () => {
  const crlf = FIXTURE.replaceAll('\n', '\r\n');
  const split = splitAtEra(crlf, '1.0.0');
  assert.deepEqual(split.keptVersions, ['1.2.0', '1.0.0']);
  assert.equal(split.preamble + split.keptText + split.retiredText, crlf);
});

test('the counter follows the written rule, occurrences not lines', () => {
  assert.equal(countOldNameOccurrences(`Nod at ${SLUG}, site ${SITE}`), 3);
  assert.equal(countOldNameOccurrences(`${BUNDLE} NOD_do_thing`), 2);
  assert.equal(countOldNameOccurrences('Node.js nodHome isNod'), 0);
  // Case-insensitive matching counts a lowercase action-like name too.
  assert.equal(countOldNameOccurrences('nod_thing'), 1);
  assert.equal(countOldNameOccurrences('nothing here'), 0);
});

test('planRetirement separates removable from own-history mentions', () => {
  const plan = planRetirement(FIXTURE, '1.0.0');
  assert.deepEqual(plan.occurrences, { before: 8, inPreamble: 2, inKept: 1, inRetired: 5 });
  assert.equal(plan.removable, 7);
  assert.equal(plan.remainingInFile, 1);
});
