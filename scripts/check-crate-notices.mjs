#!/usr/bin/env node
// Every crate in the tree has a licence record, and every licence it declares has its text.
//
// Why this exists: `windows-client/` arrived as a Rust crate declaring `license = "MIT"` with no
// text under `LICENSES/` and no record anywhere, and nothing failed, because nothing looked. The
// next crate will arrive the same way - someone adds a `Cargo.toml`, a compiled dependency joins
// the build, and the notices stay silent. So the rule is mechanical: a `Cargo.toml` with a
// `license` field must have a record, and the text of every licence in that field must exist.
//
// A record is not a claim that the crate ships. `desktop/licenses/mute-windows-hand.md` says
// plainly that its crate is not in the published build. What this refuses is silence.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const skip = new Set(['node_modules', '.git', 'dist', '.local', 'target', 'build', 'coverage']);

const noticesPath = 'THIRD-PARTY-NOTICES.md';
const recordDir = 'desktop/licenses';
const licenceDir = 'LICENSES';

/** The `[package]` fields this gate reads, from one Cargo.toml's text. */
export function parseCargo(text) {
  const start = text.search(/^\s*\[package\]\s*$/m);
  if (start === -1) return {};
  const rest = text.slice(start).split(/\n\s*\[/)[0];
  const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(rest)?.[1];
  const licence = /^\s*license\s*=\s*"([^"]+)"/m.exec(rest)?.[1];
  return { name, licence };
}

/**
 * The licence ids an SPDX expression names, without the `WITH <exception>` tail.
 *
 * Three separators, not two. `OR` and `AND` are the expression's own, and `/` is the shorthand a
 * great many crates write - `license = "MIT/Apache-2.0"` is legal SPDX-equivalent Cargo and means
 * the same as `MIT OR Apache-2.0`. Splitting on the words alone returned one id, `MIT/Apache-2.0`,
 * and the gate then demanded a file at `LICENSES/MIT/Apache-2.0.txt`: a rule that cannot be
 * satisfied, which teaches the next person to route around the gate rather than satisfy it.
 *
 * Parentheses are removed wherever they appear, because grouping is not a licence id and a part
 * that keeps one is a part the file lookup cannot match.
 */
export function licenceIds(expression) {
  return expression
    .replace(/[()]/g, ' ')
    .split(/\s+(?:OR|AND)\s+|\//i)
    .map((part) => part.replace(/\s+WITH\s+.*$/i, '').trim())
    .filter(Boolean);
}

/**
 * The crates that would fail the gate.
 *
 * `crates` is what the tree holds, `records` the crate names with a record file, `notices` the
 * notices text and `licences` the licence ids that have a text. Everything is passed in so the
 * rule can be tested without a repository.
 */
export function audit({ crates, records, notices, licences }) {
  const failures = [];
  let checked = 0;
  for (const crate of crates) {
    if (!crate.licence) continue;
    checked += 1;
    const record = records.get(crate.name);
    if (!record && !notices.includes(crate.name)) {
      failures.push(
        `${crate.name} (${crate.path}): declares ${crate.licence} and has no record. Add ` +
          `${recordDir}/${crate.name}.md, or a line in ${noticesPath} that names it.`,
      );
    }
    for (const id of licenceIds(crate.licence)) {
      if (!licences.has(id)) {
        failures.push(
          `${crate.name} (${crate.path}): declares ${crate.licence} and ${licenceDir}/${id}.txt ` +
            `does not exist.`,
        );
      }
      if (record && !record.includes(id)) {
        failures.push(
          `${crate.name} (${crate.path}): declares ${crate.licence}, but ${recordDir}/` +
            `${crate.name}.md does not name ${id}.`,
        );
      }
    }
  }
  return { failures, checked };
}

function cargoFiles(dir, found = []) {
  for (const entry of readdirSync(dir)) {
    if (skip.has(entry)) continue;
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) cargoFiles(path, found);
    else if (entry === 'Cargo.toml') found.push(path);
  }
  return found;
}

function main() {
  const root = process.cwd();
  const crates = cargoFiles(root).map((path) => {
    const { name, licence } = parseCargo(readFileSync(path, 'utf8'));
    return { name: name || relative(root, path), path: relative(root, path), licence };
  });
  const records = new Map();
  const recordPath = join(root, recordDir);
  if (existsSync(recordPath)) {
    for (const entry of readdirSync(recordPath)) {
      if (!entry.endsWith('.md')) continue;
      records.set(entry.slice(0, -3), readFileSync(join(recordPath, entry), 'utf8'));
    }
  }
  const noticesFile = join(root, noticesPath);
  const notices = existsSync(noticesFile) ? readFileSync(noticesFile, 'utf8') : '';
  const licencePath = join(root, licenceDir);
  const licences = new Set(
    existsSync(licencePath)
      ? readdirSync(licencePath)
          .filter((entry) => entry.endsWith('.txt'))
          .map((entry) => entry.slice(0, -4))
      : [],
  );

  const { failures, checked } = audit({ crates, records, notices, licences });
  if (failures.length) {
    console.error(`${failures.length} problem(s) in ${checked} crate(s) that declare a licence:`);
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
  }
  const names = crates.filter((crate) => crate.licence).map((crate) => crate.name);
  console.log(
    names.length
      ? `ok: ${names.length} crate(s) with a licence record and a text: ${names.join(', ')}`
      : 'ok: no crate in the tree declares a licence',
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main();
