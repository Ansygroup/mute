#!/usr/bin/env node
// Every capability needs a spec, a test and a measured number, and the published page is built
// From docs/capabilities/catalog.json, so the two cannot drift. --write regenerates the page.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HEADINGS = ['## Inputs', '## Outputs', '## Rules', '## Rejections', '## Measurement'];
const STATUSES = ['working', 'partial', 'planned'];
const PILL = { working: 'ok', partial: 'half', planned: 'plan' };
const dir = new URL('../docs/capabilities/', import.meta.url);
const tests = new URL('../tests/', import.meta.url);
const page = new URL('../docs/public/capabilities/index.html', import.meta.url);
const write = process.argv.includes('--write');

const specs = readdirSync(dir)
  .filter((name) => name.endsWith('.md') && name !== 'README.md')
  .sort();
const testFiles = new Set(readdirSync(tests));
const problems = [];

for (const spec of specs) {
  const body = readFileSync(new URL(spec, dir), 'utf8');
  for (const heading of HEADINGS)
    if (!body.includes(heading)) problems.push(`${spec}: missing "${heading}"`);
  const measurement = body.split('## Measurement')[1] ?? '';
  if (!/\d/.test(measurement)) problems.push(`${spec}: Measurement carries no number`);
  const name = spec.replace(/\.md$/, '');
  const matches = [...testFiles].filter(
    (file) => file.startsWith(`${name}`) && file.endsWith('.test.ts'),
  );
  if (!matches.length) problems.push(`${spec}: no tests/${name}*.test.ts`);
}

const catalog = JSON.parse(readFileSync(new URL('catalog.json', dir), 'utf8'));
const capabilities = Array.isArray(catalog.capabilities) ? catalog.capabilities : [];
if (!capabilities.length) problems.push('catalog.json: no capabilities');
if (!/^\d{4}-\d{2}-\d{2}$/.test(catalog.measured ?? ''))
  problems.push('catalog.json: measured is not a date');

const usedSpecs = new Set(capabilities.map((capability) => capability.spec).filter(Boolean));
for (const spec of specs)
  if (!usedSpecs.has(spec)) problems.push(`catalog.json: ${spec} is not the spec of a capability`);

for (const capability of capabilities) {
  const name = capability.name || '(unnamed)';
  if (!capability.name) problems.push('catalog.json: a row has no name');
  if (!STATUSES.includes(capability.status))
    problems.push(`catalog.json: ${name} has no valid status`);
  if (capability.status !== 'planned' && !capability.path)
    problems.push(`catalog.json: ${name} is ${capability.status} without a path`);
  if (capability.status === 'working') {
    if (!capability.test) problems.push(`catalog.json: ${name} is working without a test`);
    if (!/\d/.test(capability.measurement ?? ''))
      problems.push(`catalog.json: ${name} is working without a measured number`);
  }
  if (capability.spec && !specs.includes(capability.spec))
    problems.push(`catalog.json: ${name} points at a missing spec ${capability.spec}`);
  const tokens = String(capability.test ?? '')
    .split(',')
    .map((token) => token.trim().replace(/\s*\(\d+\)$/, ''))
    .filter((token) => token && token !== '—' && !token.endsWith('.sh'));
  for (const token of tokens)
    if (![...testFiles].some((file) => file.startsWith(token) && file.endsWith('.test.ts')))
      problems.push(`catalog.json: ${name} names a test that does not exist: ${token}`);
}

// The test count of each row is counted from the test files, never typed. --write refreshes it.
const countTests = (tokens) =>
  [...testFiles]
    .filter((file) => file.endsWith('.test.ts') && tokens.some((token) => file.startsWith(token)))
    .reduce(
      (sum, file) =>
        sum +
        (readFileSync(new URL(file, tests), 'utf8').match(/^\s*(?:test|it)(?:\.[a-z]+)?\(/gm) ?? [])
          .length,
      0,
    );
let root = new URL('../', import.meta.url);
const globToRegExp = (glob) =>
  new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')}$`);
const pathExistsAt = (token) => {
  const at = token.lastIndexOf('/');
  const folder = at < 0 ? '' : token.slice(0, at + 1);
  if (!existsSync(new URL(folder || '.', root))) return false;
  const matcher = globToRegExp(token.slice(at + 1));
  return readdirSync(new URL(folder || '.', root)).some((name) => matcher.test(name));
};
// A path may be short for src/<path>, as the catalog writes it.
const pathExists = (token) => {
  const base = root;
  if (pathExistsAt(token)) return true;
  root = new URL('../src/', import.meta.url);
  const found = pathExistsAt(token);
  root = base;
  return found;
};
let counted = false;
for (const capability of capabilities) {
  const tokens = String(capability.test ?? '')
    .split(',')
    .map((token) => token.trim().replace(/\s*\(\d+\)$/, ''))
    .filter((token) => token && token !== '—' && !token.endsWith('.sh'));
  const count = countTests(tokens);
  if (write && capability.testCount !== count) {
    capability.testCount = count;
    counted = true;
  } else if (capability.testCount !== count)
    problems.push(
      `catalog.json: ${capability.name} says ${capability.testCount ?? 'no'} tests, the files hold ${count}: run node scripts/capability-check.mjs --write`,
    );
  for (const token of String(capability.path ?? '')
    .split(',')
    .map((t) => t.trim()))
    if (token.includes('/') && !pathExists(token))
      problems.push(`catalog.json: ${capability.name} names a path that does not exist: ${token}`);
}
// The other direction. Everything above proves a row against the tree; nothing proved the tree
// against the rows, so a tool that existed with no row was invisible and this check still passed.
// The registry is the object literal `toolDefinitions` in src/runtime/tools.ts, one `name:
// defineTool(` per tool. It is read as source because this script runs in CI with no install, and
// the read fails loudly rather than passing over nothing when the shape it knows is gone.
const toolsSource = readFileSync(new URL('../src/runtime/tools.ts', import.meta.url), 'utf8');
const registry = toolsSource.split('export const toolDefinitions = {')[1] ?? '';
const registered = [...registry.matchAll(/^ {2}([a-z][A-Za-z0-9_]*): defineTool\(/gm)].map(
  (match) => match[1],
);
if (!registry || !registered.length)
  problems.push(
    'tools.ts: toolDefinitions or its tools were not found, so the walk below proves nothing',
  );

const allowlist = JSON.parse(
  readFileSync(new URL('capability-tools-allowlist.json', import.meta.url), 'utf8'),
);
const allowed = new Map();
for (const entry of allowlist) {
  if (!entry.tool || !entry.reason)
    throw new Error(`the allowlist entry ${JSON.stringify(entry)} needs a tool and a reason`);
  allowed.set(entry.tool, entry.reason);
  if (!registered.includes(entry.tool))
    problems.push(
      `capability-tools-allowlist.json: ${entry.tool} is listed and no tool registers it; drop the entry`,
    );
}

const claims = new Map();
for (const capability of capabilities)
  for (const tool of Array.isArray(capability.tools) ? capability.tools : []) {
    if (claims.has(tool))
      problems.push(
        `catalog.json: ${tool} is claimed by ${claims.get(tool)} and again by ${capability.name}`,
      );
    claims.set(tool, capability.name);
    if (!registered.includes(tool))
      problems.push(`catalog.json: ${capability.name} claims ${tool}, which no tool registers`);
    if (allowed.has(tool))
      problems.push(
        `catalog.json: ${capability.name} claims ${tool}, which the allowlist also excuses; drop one`,
      );
  }
for (const tool of registered)
  if (!claims.has(tool) && !allowed.has(tool))
    problems.push(
      `tools.ts: ${tool} is registered and no capability row claims it; name it in a row's tools, or in scripts/capability-tools-allowlist.json with the reason it has none`,
    );

/**
 * Writes the file the way `pnpm format` would, so a generated file cannot fail the format check
 * that every pull request runs.
 */
async function writeGenerated(target, text) {
  // Imported here, not at the top: the check itself runs in CI with no install, and this file has
  // To keep working there. Only --write needs Prettier.
  const { format, resolveConfig } = await import('prettier');
  const path = target instanceof URL ? fileURLToPath(target) : target;
  const config = await resolveConfig(path);
  writeFileSync(path, await format(text, { ...config, filepath: path }));
}
if (counted)
  await writeGenerated(new URL('catalog.json', dir), `${JSON.stringify(catalog, null, 2)}\n`);

const escape = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const cell = (value) => (value && value !== '—' ? `<code>${escape(value)}</code>` : '—');
const rows = capabilities
  .map(
    (capability) => `          <tr>
            <td class="cap">${escape(capability.name)}</td>
            <td><span class="pill ${PILL[capability.status]}">${capability.status}</span></td>
            <td>${cell(capability.path)}</td>
            <td>${cell(capability.test)}</td>
            <td>${escape(capability.measurement ?? '—')}</td>
          </tr>`,
  )
  .join('\n');

const strip = (value) =>
  value
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const expected = capabilities.map((capability) => [
  capability.name,
  capability.status,
  capability.path && capability.path !== '—' ? capability.path : '—',
  capability.test && capability.test !== '—' ? capability.test : '—',
  capability.measurement ?? '—',
]);
const before = readFileSync(page, 'utf8');
const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(before)?.[1] ?? '';
const published = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
  [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => strip(cell[1])),
);
const same = JSON.stringify(published) === JSON.stringify(expected);
const measured = /<!-- measured:start -->([^<]*)<!-- measured:end -->/.exec(before)?.[1];
if (measured !== catalog.measured)
  problems.push(
    `the page says it was measured ${measured || 'nowhere'}, catalog.json says ${catalog.measured}`,
  );
if (write) {
  const rendered = before
    .replace(
      /(<!-- catalog:start -->)[\s\S]*?(<!-- catalog:end -->)/,
      (_, start, end) => `${start}\n${rows}\n          ${end}`,
    )
    .replace(
      /(<!-- measured:start -->)[\s\S]*?(<!-- measured:end -->)/,
      (_, start, end) => `${start}${catalog.measured}${end}`,
    );
  // The page is rewritten even when its rows already match, so the file left behind is the
  // Formatted one. Writing only on a content change left an unformatted page in the tree.
  await writeGenerated(page, rendered);
} else if (!same)
  problems.push(
    'the page and catalog.json disagree: run node scripts/capability-check.mjs --write',
  );

if (problems.length) {
  console.error(`capability-check: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(
  `capability-check: ${specs.length} specs, ${capabilities.length} capabilities, page in step`,
);
