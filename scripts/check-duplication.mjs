#!/usr/bin/env node
/*
 * One of everything.
 *
 * He asked for the clutter to go, and named the reason the designs keep conflicting: there are two
 * of everything, both live. A token declared in two stylesheets, a class defined twice, a control
 * built twice, a face drawn twice - each pair is a coin flip that lands differently depending on
 * which file loads last, and the losing half is invisible until someone looks at a frame.
 *
 * This is a uniqueness check, not a list of the pairs that exist today: it counts what a person
 * would count, and it fails when a second one appears.
 *
 *   node scripts/check-duplication.mjs              # fail on a new second of anything
 *   node scripts/check-duplication.mjs --report     # every duplicate, by kind
 *   node scripts/check-duplication.mjs --write      # lower the baseline; it refuses to raise it
 *   node scripts/check-duplication.mjs --raise-baseline
 *
 * Four kinds, and what each one means:
 *
 *   second-token    the same custom property declared in more than one stylesheet
 *   second-class    the same class selector defined in more than one stylesheet
 *   second-control  two modules exporting a component of the same name
 *   second-face     a per-state mascot image beside the one face the app draws
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
};

const BASELINE = flag('baseline', 'scripts/duplication-baseline.json');
const LAYERS = ['src/web', 'src/frame'].map((dir) => resolve(dir));

const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
};

const files = LAYERS.flatMap((dir) => walk(dir));
const stylesheets = files.filter((file) => file.endsWith('.css'));
const modules = files.filter((file) => file.endsWith('.tsx'));

/** Comments blanked, newlines kept: a name in a comment is not a declaration. */
function stripComments(text) {
  let out = '';
  let at = 0;
  let inside = false;
  while (at < text.length) {
    if (inside) {
      const end = text.indexOf('*/', at);
      if (end === -1) at = text.length;
      else {
        inside = false;
        at = end + 2;
      }
    } else {
      const start = text.indexOf('/*', at);
      if (start === -1) {
        out += text.slice(at);
        at = text.length;
      } else {
        out += text.slice(at, start);
        inside = true;
        at = start + 2;
      }
    }
  }
  return out;
}

const findings = [];

/* ---- what a stylesheet declares, with the block it declares it in ------------------------- */

/*
 * A rule inside `@media` or `@container` is not a second of the rule at the top of the file: it is
 * the same selector in a different condition, and both are meant to exist. The same holds for a
 * token: `--border` on `:root` and `--border` on `html[data-surface='room']` are two palettes, not
 * two copies of one. So the identity of a declaration is its name and the block it sits in - the
 * at-rule context and the selector - and a second only counts when both are the same.
 *
 * Reading the file line by line could not see that, and it reported a container query's responsive
 * override as a duplicate of the base rule in nine places.
 */
function blocks(text) {
  const rules = [];
  const at = [];
  let buf = '';
  let pending = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{') {
      const head = buf.trim().replace(/\s+/g, ' ');
      buf = '';
      if (head.startsWith('@')) at.push(head);
      else pending = { selector: head, bodyStart: i + 1 };
      continue;
    }
    if (ch === '}') {
      buf = '';
      if (pending) {
        rules.push({
          at: [...at],
          selector: pending.selector,
          body: text.slice(pending.bodyStart, i),
        });
        pending = null;
      } else at.pop();
      continue;
    }
    buf += ch;
  }
  return rules;
}

const context = (rule) => rule.at.join(' > ');

/* ---- one declaration of a token ------------------------------------------------------------ */
const tokens = new Map();
for (const file of stylesheets) {
  for (const rule of blocks(stripComments(readFileSync(file, 'utf8')))) {
    for (const match of rule.body.matchAll(/(^|[;{\s])(--[-\w]+)\s*:/g)) {
      const id = `${match[2]}\u0000${rule.selector}\u0000${context(rule)}`;
      if (!tokens.has(id)) tokens.set(id, { name: match[2], where: new Set() });
      tokens.get(id).where.add(relative('.', file));
    }
  }
}
for (const { name, where } of tokens.values()) {
  if (where.size < 2) continue;
  findings.push({
    kind: 'second-token',
    name,
    where: [...where].sort(),
    detail: `declared in ${where.size} stylesheets`,
  });
}

/* ---- one definition of a class ------------------------------------------------------------- */
const classes = new Map();
for (const file of stylesheets) {
  for (const rule of blocks(stripComments(readFileSync(file, 'utf8')))) {
    for (const one of rule.selector.split(',')) {
      const selector = one.trim();
      if (!selector || !selector.startsWith('.')) continue;
      const id = `${selector}\u0000${context(rule)}`;
      if (!classes.has(id)) classes.set(id, { name: selector, where: new Set() });
      classes.get(id).where.add(relative('.', file));
    }
  }
}
for (const { name, where } of classes.values()) {
  if (where.size < 2) continue;
  findings.push({
    kind: 'second-class',
    name,
    where: [...where].sort(),
    detail: `defined in ${where.size} stylesheets`,
  });
}

/* ---- one implementation of a control ------------------------------------------------------- */

/*
 * A lazy proxy and an icon module are not second controls: `feedback-lazy.tsx` exists to be the
 * deferred import of `feedback.tsx`, and `icons.tsx` exports a `Brain` that is an icon while the
 * onboarding step exports a `Brain` that is a page. Both are declared here rather than guessed at.
 */
const PROXY = /-lazy\.tsx$|\/icons\.tsx$/;

const exports = new Map();
for (const file of modules) {
  if (PROXY.test(file)) continue;
  for (const match of readFileSync(file, 'utf8').matchAll(
    /export (?:function|const|class) ([A-Z][A-Za-z0-9]*)/g,
  )) {
    if (!exports.has(match[1])) exports.set(match[1], new Set());
    exports.get(match[1]).add(relative('.', file));
  }
}
for (const [name, where] of exports) {
  if (where.size < 2) continue;
  findings.push({
    kind: 'second-control',
    name,
    where: [...where].sort(),
    detail: `${where.size} modules export a component called ${name}`,
  });
}

/* ---- one face ------------------------------------------------------------------------------ */
const STATE = /^(?:idle|listening|speaking|waiting|working|thinking)(?:-light)?\.(?:png|svg)$/;
const muteDir = resolve('public/mute');
if (existsSync(muteDir)) {
  const faces = readdirSync(muteDir);
  const perState = faces.filter((file) => STATE.test(file));
  if (perState.length && faces.includes('plush.png')) {
    for (const file of perState) {
      findings.push({
        kind: 'second-face',
        name: `public/mute/${file}`,
        where: ['public/mute/plush.png'],
        detail: 'a per-state face beside the one face the app draws',
      });
    }
  }
}

/* -------------------------------------------------------------------------------------------------
 * Which of the two actually paints.
 *
 * Two definitions of one selector are not equal: the one that loads last wins, and the other is
 * dead code that still fights the cascade. The order is the order the app imports in, walked from
 * `main.tsx` the way the bundler walks it, so a pair can name its winner instead of leaving the
 * reader to guess.
 * ----------------------------------------------------------------------------------------------- */
const IMPORT = /\bfrom\s+['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g;
const loadOrder = new Map();
const visit = (file) => {
  if (!existsSync(file) || loadOrder.has(file)) return;
  if (file.endsWith('.css')) loadOrder.set(file, loadOrder.size);
  if (!/\.(tsx?)$/.test(file)) return;
  loadOrder.set(file, loadOrder.get(file) ?? loadOrder.size);
  for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
    const spec = (match[1] ?? match[2])?.split('?')[0];
    if (!spec?.startsWith('.')) continue;
    const base = resolve(dirname(file), spec);
    const found = ['', '.tsx', '.ts', '.css', '/index.tsx']
      .map((ext) => base + ext)
      .find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
    if (found) visit(found);
  }
};
visit(resolve('src/web/main.tsx'));

/** The file whose definition paints, or null when the order cannot be read. */
const winnerOf = (where) => {
  const ranked = where
    .map((file) => ({ file, at: loadOrder.get(resolve(file)) ?? -1 }))
    .sort((a, b) => a.at - b.at);
  const winner = ranked[ranked.length - 1];
  return winner && winner.at >= 0 ? winner.file : null;
};

/* -------------------------------------------------------------------------------------------------
 * The ratchet.
 * ----------------------------------------------------------------------------------------------- */
const key = (finding) => `${finding.kind} ${finding.name}`;
const tally = (list) => {
  const counts = {};
  for (const finding of list) {
    const file = finding.where[0];
    counts[file] ??= {};
    counts[file][key(finding)] = (counts[file][key(finding)] ?? 0) + 1;
  }
  return counts;
};
const countOf = (baseline) =>
  Object.values(baseline).reduce(
    (total, rules) => total + Object.values(rules).reduce((sum, n) => sum + n, 0),
    0,
  );
const beyondBaseline = (baseline) => {
  const seen = new Map();
  const added = [];
  for (const finding of findings) {
    const file = finding.where[0];
    const id = `${file}\u0000${key(finding)}`;
    const soFar = (seen.get(id) ?? 0) + 1;
    seen.set(id, soFar);
    if (soFar > (baseline[file]?.[key(finding)] ?? 0)) added.push(finding);
  }
  return added;
};

const KINDS = ['second-token', 'second-class', 'second-control', 'second-face'];

const printReport = () => {
  const lines = ['# Two of everything', ''];
  lines.push(
    `Scanned ${stylesheets.length} stylesheets and ${modules.length} modules. ` +
      'One of each is fine; two is a coin flip on load order.',
    '',
  );
  lines.push('| kind | count |', '| --- | --- |');
  for (const kind of KINDS) {
    lines.push(`| ${kind} | ${findings.filter((finding) => finding.kind === kind).length} |`);
  }
  lines.push(`| **all** | **${findings.length}** |`, '');
  for (const kind of KINDS) {
    const items = findings.filter((finding) => finding.kind === kind);
    if (!items.length) continue;
    lines.push(`## ${kind} (${items.length})`, '');
    for (const item of items) {
      const winner = item.kind === 'second-class' ? winnerOf(item.where) : null;
      lines.push(
        `- \`${item.name}\` - ${item.where.join(' + ')}` +
          (winner ? ` (\`${winner}\` paints; the rest lose the cascade)` : ''),
      );
    }
    lines.push('');
  }
  console.log(lines.join('\n'));
};

if (process.argv.includes('--report')) {
  printReport();
  process.exit(0);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total: findings.length, findings }, null, 2));
  process.exit(0);
}

if (process.argv.includes('--write') || process.argv.includes('--raise-baseline')) {
  const raising = process.argv.includes('--raise-baseline');
  const previous = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : null;
  const ceiling = previous ? countOf(previous) : null;
  if (previous && findings.length > ceiling && !raising) {
    const added = beyondBaseline(previous);
    console.error(
      `Refusing to write ${BASELINE}: it would raise the ceiling from ${ceiling} to ${findings.length}.`,
    );
    console.error('A second of something arrived:\n');
    for (const finding of added.length ? added : findings) {
      console.error(`  ${finding.kind}  ${finding.name}  ${finding.where.join(' + ')}`);
    }
    console.error(
      '\nOne of each. Raising the ceiling is `--raise-baseline`, and it belongs in the pull' +
        '\nrequest with the reason the second one is needed.',
    );
    process.exit(1);
  }
  const counted = tally(findings);
  const ordered = Object.fromEntries(
    Object.keys(counted)
      .sort((a, b) => a.localeCompare(b))
      .map((file) => [file, counted[file]]),
  );
  mkdirSync(dirname(BASELINE), { recursive: true });
  writeFileSync(BASELINE, `${JSON.stringify(ordered, null, 2)}\n`);
  const movement =
    ceiling === null
      ? 'first baseline'
      : findings.length < ceiling
        ? `down from ${ceiling}`
        : findings.length === ceiling
          ? 'unchanged'
          : `RAISED from ${ceiling}`;
  console.log(`Wrote ${BASELINE}: ${findings.length} duplicates (${movement}).`);
  process.exit(0);
}

let baseline = null;
try {
  baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
} catch {
  baseline = null;
}

if (!baseline) {
  console.error(
    `Missing ${BASELINE}. Generate it once with: node scripts/check-duplication.mjs --write\n`,
  );
  for (const finding of findings) {
    console.error(`  ${finding.kind}  ${finding.name}  ${finding.where.join(' + ')}`);
  }
  process.exit(1);
}

const added = beyondBaseline(baseline);
if (added.length) {
  console.error('A second of something arrived:\n');
  for (const finding of added) {
    console.error(`  ${finding.kind}  ${finding.name}  - ${finding.where.join(' + ')}`);
  }
  console.error(
    '\nPoint the second one at the first, or delete it. The whole inventory is' +
      '\n`node scripts/check-duplication.mjs --report`.',
  );
  process.exit(1);
}

const ceiling = countOf(baseline);
console.log(
  `Duplication: ${findings.length} pairs left, ${ceiling} in the baseline, ${
    ceiling - findings.length
  } resolved.`,
);
