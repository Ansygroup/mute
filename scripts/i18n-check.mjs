#!/usr/bin/env node
/**
 * i18n catalog gate (no dependency; Lingui wiring is a later spike).
 *
 * Checks, all mechanical:
 * 1. Every locale catalog carries exactly the source (en) msgid set.
 * 2. Placeholders ({name}) in each translation match the source.
 * 3. en-XA is exactly pseudoLocalize(en) — regenerate, never hand-edit.
 * 4. Every source msgid still appears in its manifest source files
 *    (extraction gate v1: a renamed UI string fails here until the
 *    catalogs are updated in the same PR).
 * 5. Report-only LTR layout audit: physical CSS properties in the
 *    onboarding stylesheets are counted, not failed. Layout is LTR-only
 *    by product decision (2026-12-25); this count is information for
 *    whoever revisits that decision, not RTL work.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

export function parsePo(text) {
  const entries = new Map();
  const blocks = text.split(/\n\n+/);
  for (const block of blocks) {
    const id = block.match(/^msgid "(.*)"$/m)?.[1];
    const str = block.match(/^msgstr "(.*)"$/m)?.[1];
    if (id) entries.set(JSON.parse(`"${id}"`), str ? JSON.parse(`"${str}"`) : '');
  }
  return entries;
}

const accents = { a: 'à', e: 'è', i: 'ï', o: 'ö', u: 'ü', A: 'À', E: 'È', I: 'Ï', O: 'Ö', U: 'Ü' };
// Keep in sync with pseudoLocalize in src/shared/locale.ts (pinned by test).
export function pseudoLocalize(text) {
  const expanded = text.replace(/(\{[^}]+\}|<[^>]+>)|([aeiouAEIOU])/g, (match, keep, vowel) =>
    keep ? keep : accents[vowel],
  );
  return `[${expanded}${'·'.repeat(Math.ceil(text.length * 0.4))}]`;
}

const placeholders = (text) =>
  [...text.matchAll(/\{[^}]+\}/g)]
    .map((m) => m[0])
    .sort()
    .join(',');

export function checkCatalogs({ source, locales, pseudo, sourceTexts }) {
  const errors = [];
  for (const [locale, catalog] of Object.entries(locales)) {
    for (const id of source.keys()) {
      if (!catalog.has(id)) errors.push(`${locale}: missing msgid ${JSON.stringify(id)}`);
      else if (placeholders(catalog.get(id)) !== placeholders(id))
        errors.push(`${locale}: placeholder mismatch for ${JSON.stringify(id)}`);
    }
    for (const id of catalog.keys())
      if (!source.has(id)) errors.push(`${locale}: stale msgid ${JSON.stringify(id)}`);
  }
  for (const [id, str] of pseudo)
    if (str !== pseudoLocalize(id))
      errors.push(`en-XA: not pseudoLocalize(en) for ${JSON.stringify(id)}`);
  const haystack = sourceTexts.join('\n');
  for (const id of source.keys())
    if (!haystack.includes(id))
      errors.push(`extraction: msgid not in source files: ${JSON.stringify(id)}`);
  return errors;
}

function main() {
  const manifest = JSON.parse(read('src/web/locales/manifest.json'));
  const load = (locale) => parsePo(read(`src/web/locales/${locale}/messages.po`));
  const errors = checkCatalogs({
    source: load('en'),
    locales: Object.fromEntries(
      manifest.locales.filter((l) => l !== 'en').map((l) => [l, load(l)]),
    ),
    pseudo: load('en-XA'),
    sourceTexts: manifest.sourceFiles.map(read),
  });
  for (const file of manifest.auditCss) {
    const css = read(file);
    const physical =
      css.match(/\b(margin|padding|border)-(left|right)\b|\btext-align:\s*(left|right)\b/g) ?? [];
    console.log(`ltr-audit ${file}: ${physical.length} physical properties (report only)`);
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log(`i18n-check: ${manifest.locales.join(', ')} + en-XA catalogs OK`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
