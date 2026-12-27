// Original clean-room module, written 2026-12-26 from a behavioural spec only:
// a desktop changelog is a preamble followed by version sections, newest first,
// each headed "## X.Y.Z - YYYY-MM-DD". Release tooling needs the leading section
// intact and history preserved when a new entry is prepended; it does not need
// sections from before the product's own era. This module splits such a file at
// an era boundary without rewriting a single kept byte, and refuses anything it
// cannot prove is well-formed, so a retirement can never silently eat history.
//
// It deletes nothing and touches no licence or notice. It only plans a split;
// applying it in the repository is a separate, reviewed change.

const HEADING = /^## (\d+)\.(\d+)\.(\d+) - (\d{4}-\d{2}-\d{2})\r?$/gm;

/** Parse "X.Y.Z" into a comparable triple, or throw. */
export function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (!match) throw new Error(`not a version: ${JSON.stringify(text)}`);
  return match.slice(1).map(Number);
}

/** Negative when a < b, zero when equal, positive when a > b. */
export function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Split changelog text into its preamble and version sections.
 * Sections keep their exact original bytes (heading included) so joining the
 * preamble and every section reproduces the input exactly. Throws on a
 * duplicate version, on sections that are not strictly newest-first, and on a
 * "## " heading that is not a version heading, because each of those means the
 * file is not the shape the release tooling assumes.
 */
export function parseChangelog(text) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('changelog text must be a non-empty string');
  }
  const headings = [...text.matchAll(HEADING)];
  if (headings.length === 0) throw new Error('no version sections found');

  // Any other level-2 heading would be mistaken for history by a reader and
  // skipped by this parser, so refuse rather than guess which kind it is.
  for (const line of text.split('\n')) {
    if (line.startsWith('## ') && !/^## \d+\.\d+\.\d+ - \d{4}-\d{2}-\d{2}\r?$/.test(line)) {
      throw new Error(`unrecognised level-2 heading: ${JSON.stringify(line)}`);
    }
  }

  const sections = headings.map((heading, index) => {
    const start = heading.index;
    const end = index + 1 < headings.length ? headings[index + 1].index : text.length;
    return {
      version: heading.slice(1, 4).map(Number),
      versionText: heading.slice(1, 4).join('.'),
      date: heading[4],
      text: text.slice(start, end),
    };
  });

  for (let i = 1; i < sections.length; i += 1) {
    const order = compareVersions(sections[i - 1].version, sections[i].version);
    if (order === 0) throw new Error(`duplicate version section: ${sections[i].versionText}`);
    if (order < 0) {
      throw new Error(
        `sections are not newest-first: ${sections[i - 1].versionText} before ${sections[i].versionText}`,
      );
    }
  }

  return { preamble: text.slice(0, headings[0].index), sections };
}

/**
 * Split at an era boundary: sections at or above `keepFrom` are the product's
 * own history and are kept byte-for-byte; older sections are returned apart as
 * `retiredText` for the caller to archive or drop in a reviewed change. The
 * preamble is returned separately because it usually describes the retired
 * era and must be rewritten by a human, never carried over blindly.
 */
export function splitAtEra(text, keepFrom) {
  const boundary = parseVersion(keepFrom);
  const { preamble, sections } = parseChangelog(text);
  const kept = sections.filter((s) => compareVersions(s.version, boundary) >= 0);
  const retired = sections.filter((s) => compareVersions(s.version, boundary) < 0);
  if (kept.length === 0) throw new Error(`no sections at or above ${keepFrom}`);
  if (!kept.some((s) => compareVersions(s.version, boundary) === 0)) {
    throw new Error(`boundary section ${keepFrom} is missing; refusing to guess the era start`);
  }
  return {
    preamble,
    keptText: kept.map((s) => s.text).join(''),
    retiredText: retired.map((s) => s.text).join(''),
    keptVersions: kept.map((s) => s.versionText),
    retiredVersions: retired.map((s) => s.versionText),
  };
}

/**
 * Count old-name occurrences by the written counting rule: the upstream repo
 * slug, its site, its bundle id, an uppercase action identifier, or the old
 * name as a whole word in any capitalisation. Occurrences, not lines.
 */
export function countOldNameOccurrences(text) {
  const alternatives = [
    'n8n-io/nod',
    String.raw`nod\.n8n\.io`,
    String.raw`io\.n8n\.nod`,
    String.raw`\bNOD_[A-Za-z0-9_]+`,
    String.raw`\b[Nn][Oo][Dd]\b`,
  ];
  return [...text.matchAll(new RegExp(alternatives.join('|'), 'gi'))].length;
}

/**
 * The retirement plan for one changelog: what a split at `keepFrom` would
 * remove from the counted tree, and what would remain. `preambleOccurrences`
 * is reported apart because a rewritten preamble can remove those too, while
 * occurrences inside kept sections are the product's own history and stay.
 */
export function planRetirement(text, keepFrom) {
  const split = splitAtEra(text, keepFrom);
  const before = countOldNameOccurrences(text);
  const inPreamble = countOldNameOccurrences(split.preamble);
  const inKept = countOldNameOccurrences(split.keptText);
  const inRetired = countOldNameOccurrences(split.retiredText);
  return {
    keepFrom,
    keptVersions: split.keptVersions,
    retiredVersions: split.retiredVersions,
    occurrences: { before, inPreamble, inKept, inRetired },
    // Dropping the retired sections and rewriting the preamble removes this
    // many; the kept sections' own mentions remain, honestly.
    removable: inRetired + inPreamble,
    remainingInFile: inKept,
  };
}
