#!/usr/bin/env node
/*
 * Nothing dead in the interface.
 *
 * He said the old design is being carried along rather than deleted, and that what is left of it
 * corrupts the new design again ("you are carrying the old design along, many things must be
 * deleted from the old because they corrupt the new again"), and that anything with no purpose
 * should go. A stylesheet nobody imports, a class no element wears, a token nothing reads and an
 * image nothing shows are all the same thing: weight that reads as work and does nothing.
 *
 * This is the check that keeps the list going down instead of the one-off sweep that has to be
 * repeated. It is the same shape as the design-rules ratchet beside it: everything dead today is in
 * a baseline, the baseline can only shrink, and a new orphan fails the build.
 *
 *   node scripts/check-dead-design.mjs              # fail on anything dead the baseline does not allow
 *   node scripts/check-dead-design.mjs --report     # everything dead, by kind and by file
 *   node scripts/check-dead-design.mjs --write      # lower the baseline; it refuses to raise it
 *   node scripts/check-dead-design.mjs --raise-baseline
 *
 * Four things it will not call dead, because each one is how a live thing looks to a text scan:
 *
 *   - a name built at run time (`task-hue-${n}`, `/mute/${state}.png`). The template's prefix is
 *     read out of the source and every name that starts with it is live.
 *   - a name a library renders and we only restyle (`epr-*` from emoji-picker-react, and the other
 *     vendor prefixes in VENDOR). Deleting one of those deletes the styling of markup we do not own.
 *   - a class the first-paint shell in `index.html` wears before React mounts.
 *   - a token read by script rather than by a stylesheet (`style.setProperty('--x', …)`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
};

const BASELINE = flag('baseline', 'scripts/dead-design-baseline.json');

/* The two layers that draw the interface. `src/frame` is the shell the host composes around the
   app; a component there is as visible as one in `src/web`. */
const LAYERS = ['src/web', 'src/frame'].map((dir) => resolve(dir));

/* The entries: what `index.html` loads, and the app's own root inside it. A file is only an orphan
   when nothing reaches it from here. */
const ENTRIES = ['src/host/main.tsx', 'src/web/main.tsx', 'index.html'].map((file) =>
  resolve(file),
);

const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
};

/* Every file in the repository that can import: the app, its tests, the desktop shell, the scripts.
   A component imported only by a test is not live in the app, and it is not an orphan either, so
   the two are counted apart. */
const IMPORTERS = [
  ...LAYERS,
  resolve('src'),
  resolve('tests'),
  resolve('desktop'),
  resolve('scripts'),
  resolve('evals'),
]
  .flatMap((dir) => walk(dir))
  .filter((file) => /\.(tsx?|mjs|cjs|js)$/.test(file));

const SPEC =
  /\bfrom\s+['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;
const EXTENSIONS = ['', '.tsx', '.ts', '.css', '.mjs', '/index.tsx', '/index.ts'];

/** Every file a module imports, resolved to a path on disk. */
const importsOf = (file) => {
  const out = [];
  for (const match of readFileSync(file, 'utf8').matchAll(SPEC)) {
    /* `?inline` and `?url` are the bundler's query, not part of the path. */
    const spec = (match[1] ?? match[2] ?? match[3] ?? match[4])?.split('?')[0];
    if (!spec?.startsWith('.')) continue;
    /* A test imports its subject from the repository root (`./src/web/…`), not from the test file,
       so both readings are tried before a file is called unreferenced. */
    const bases = [resolve(dirname(file), spec), resolve(spec)];
    const found = bases
      .flatMap((base) => EXTENSIONS.map((ext) => base + ext))
      .find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
    if (found) out.push(found);
  }
  return out;
};

const importers = new Map();
for (const file of IMPORTERS) {
  for (const target of importsOf(file)) {
    if (!importers.has(target)) importers.set(target, new Set());
    importers.get(target).add(file);
  }
}

/** Everything the app actually loads, starting from `index.html` and the two roots. */
const live = new Set();
const queue = [...ENTRIES.filter((file) => existsSync(file))];
while (queue.length) {
  const file = queue.shift();
  if (live.has(file)) continue;
  live.add(file);
  if (/\.(tsx?|mjs|cjs|js|css|html)$/.test(file)) queue.push(...importsOf(file));
}

const layerFiles = LAYERS.flatMap((dir) => walk(dir));
const sources = layerFiles.filter((file) => /\.(tsx?)$/.test(file));
const stylesheets = layerFiles.filter((file) => file.endsWith('.css'));
const text = sources.map((file) => readFileSync(file, 'utf8')).join('\n');
const markup = readFileSync(resolve('index.html'), 'utf8');

/* A name built at run time is live: `task-hue-${n}` in a template literal makes every
   `task-hue-<anything>` a class something can wear. */
const builtPrefixes = new Set();
for (const match of `${text}\n${markup}`.matchAll(/`([^`]*)\$\{/g)) {
  for (const part of match[1].split(/[\s"']/)) if (part) builtPrefixes.add(part);
}

/* Markup we restyle but do not render. A class here is a library's, not ours to delete. */
const VENDOR = /^(?:epr-|cm-|cm6-|cm-editor|monaco-|ProseMirror|tiptap|shiki|hljs|react-|radix-)/;

const isBuilt = (name) =>
  text.includes(name) ||
  markup.includes(name) ||
  [...builtPrefixes].some((prefix) => prefix.includes('-') && name.startsWith(prefix));

/** Selectors, with comments blanked and their newlines kept so line numbers stay true. */
function stripComments(lines) {
  let inside = false;
  return lines.map((line) => {
    let out = '';
    let at = 0;
    while (at < line.length) {
      if (inside) {
        const end = line.indexOf('*/', at);
        if (end === -1) at = line.length;
        else {
          inside = false;
          at = end + 2;
        }
      } else {
        const start = line.indexOf('/*', at);
        if (start === -1) {
          out += line.slice(at);
          at = line.length;
        } else {
          out += line.slice(at, start);
          inside = true;
          at = start + 2;
        }
      }
    }
    return out;
  });
}

const findings = [];

/* ---- files nothing reaches ---------------------------------------------------------------- */
for (const file of layerFiles) {
  if (!/\.(tsx?|css)$/.test(file)) continue;
  if (live.has(file)) continue;
  const all = [...(importers.get(file) ?? [])];
  const app = all.filter((importer) => !importer.startsWith(resolve('tests')));
  findings.push({
    kind: app.length ? 'unreached-file' : all.length ? 'test-only-file' : 'orphan-file',
    file,
    line: 0,
    name: relative('.', file),
    detail: all.length
      ? `only a test reaches it (${all.map((importer) => relative('.', importer)).join(', ')})`
      : 'nothing imports it',
  });
}

/* ---- classes nothing wears ---------------------------------------------------------------- */
const classes = new Map();
for (const file of stylesheets) {
  const lines = stripComments(readFileSync(file, 'utf8').split('\n'));
  let selector = '';
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const brace = line.indexOf('{');
    if (brace === -1) continue;
    const head = line.slice(0, brace).trim();
    if (head) selector = head;
    if (!selector || selector.startsWith('@')) continue;
    for (const match of selector.matchAll(/\.([a-zA-Z_][-\w]*)/g)) {
      const name = match[1];
      if (!classes.has(name)) classes.set(name, []);
      classes.get(name).push({ file, line: index + 1, selector });
    }
  }
}
for (const [name, uses] of classes) {
  if (isBuilt(name) || VENDOR.test(name)) continue;
  findings.push({
    kind: 'dead-class',
    file: uses[0].file,
    line: uses[0].line,
    name,
    detail: `no source or markup wears .${name} (${uses.length} rule${uses.length === 1 ? '' : 's'})`,
    uses,
  });
}

/* ---- tokens nothing reads ------------------------------------------------------------------ */

/*
 * The `@theme` bridge is not ours to read.
 *
 * `styles.css` and `room.css` each map the shadcn/ui names onto the palette inside an
 * `@theme inline { … }` block, and what reads those names is Tailwind, when it generates the
 * utility classes the components wear (`bg-card`, `text-primary`). That CSS is not in the tree, so
 * a text scan cannot see the read - and deleting a bridge token on that evidence would blank a
 * control the moment the app is built. Every token inside an `@theme` block is reported as
 * `bridge-token` and never counted.
 */
const themeRanges = (file) => {
  const text = stripComments(readFileSync(file, 'utf8').split('\n')).join('\n');
  const ranges = [];
  for (const match of text.matchAll(/@theme[^{]*\{/g)) {
    let at = match.index + match[0].length;
    let depth = 1;
    while (at < text.length && depth > 0) {
      if (text[at] === '{') depth++;
      else if (text[at] === '}') depth--;
      at++;
    }
    ranges.push([match.index, at]);
  }
  return ranges;
};

const tokens = new Map();
const bridges = new Map();
for (const file of stylesheets) {
  const ranges = themeRanges(file);
  let offset = 0;
  for (const [index, raw] of stripComments(readFileSync(file, 'utf8').split('\n')).entries()) {
    /* `--color-*` is the shadcn/ui contract wherever it is declared: `room.css` defines those names
       on `html[data-surface='room']` rather than in an `@theme` block, and Tailwind reads them the
       same way. Both are bridge, both are reported and never counted. */
    const inTheme =
      ranges.some(([start, end]) => offset >= start && offset < end) ||
      /^--color-/.test(raw.trim());
    offset += raw.length + 1;
    for (const match of raw.matchAll(/(--[-\w]+)\s*:/g)) {
      const bag = inTheme ? bridges : tokens;
      if (!bag.has(match[1])) bag.set(match[1], []);
      bag.get(match[1]).push({ file, line: index + 1 });
    }
  }
}
/* A token is read by any stylesheet in the repository, not only the two interface layers: the
   desktop's own window (`desktop/ui`) reads `--foreground`, `--canvas` and the rest out of the same
   palette, and deleting one of those would blank a control in the app's chrome. */
const readInCss = new Set();
const everyStylesheet = [
  ...stylesheets,
  ...walk(resolve('desktop')),
  ...walk(resolve('docs')),
].filter((file) => file.endsWith('.css'));
for (const file of everyStylesheet) {
  for (const match of readFileSync(file, 'utf8').matchAll(/var\(\s*(--[-\w]+)/g))
    readInCss.add(match[1]);
}
for (const [name, declared] of bridges) {
  findings.push({
    kind: 'bridge-token',
    file: declared[0].file,
    line: declared[0].line,
    name,
    detail: 'read by Tailwind when it generates a utility, which a text scan cannot see',
  });
}
/*
 * A scale is read by the checker, not by the app.
 *
 * `--space-*` in `theme.css` is the spacing scale, and what reads it is
 * `scripts/check-design-rules.mjs`, which parses the palette rather than naming a token. A text
 * scan of the app cannot see that read, so the scale would be called dead the moment it was
 * written - and deleting it would delete the rule's own source. Declared here, with the reader.
 */
const READ_BY_A_SCRIPT = /^--space-/;

for (const [name, declared] of tokens) {
  /* Read by a stylesheet, or named in a script (`setProperty('--x', …)`, a computed-style read). */
  if (readInCss.has(name) || text.includes(name) || VENDOR.test(name.replace(/^--/, ''))) continue;
  if (READ_BY_A_SCRIPT.test(name)) continue;
  findings.push({
    kind: 'dead-token',
    file: declared[0].file,
    line: declared[0].line,
    name,
    detail: `declared ${declared.length} time${declared.length === 1 ? '' : 's'}, read nowhere`,
  });
}

/* ---- files in public nothing shows ---------------------------------------------------------- */

/*
 * What counts as a reference to an asset: any code in the repository, not only the two interface
 * layers. The Geist fonts are read by the docs site's stylesheets and the icons by the desktop
 * window; a scan that only read `src/web` would call both dead and delete them.
 *
 * Markdown and JSON are left out on purpose. This check's own baseline lists the assets it calls
 * dead, and the document that records what was deleted names them too - reading either one would
 * make every dead asset look referenced by the record of its death.
 */
const CODE = /\.(?:tsx?|mjs|cjs|js|css|html|astro)$/;
const assetText = [
  ...['src', 'desktop', 'docs', 'scripts', 'evals', 'tests', 'public']
    .flatMap((dir) => walk(resolve(dir)))
    .filter((file) => CODE.test(file))
    .map((file) => readFileSync(file, 'utf8')),
  markup,
].join('\n');

/* A licence or a notice is never dead weight, whatever references it. Prose files are not assets
   the app shows: every `.txt` in `public/` is a licence (`Geist-OFL.txt` is the font's), and the
   `.md` files are the sources of the logo licences. */
const PAPERWORK = /^(?:licen[cs]e|notice|sources|copying|readme)/i;
const PROSE = /\.(?:txt|md)$/i;

const assets = walk(resolve('public'));
for (const asset of assets) {
  const base = relative(resolve('public'), asset);
  if (PAPERWORK.test(base.split('/').pop() ?? '') || PROSE.test(base)) continue;
  if (assetText.includes(base)) continue;
  /* A path built at run time keeps its family alive: `/logos/${id}.svg` is every provider's logo,
     and the prefix has to be a real path fragment - a bare `/` matched the whole directory, which
     is why this rule reported nothing at all the first time it ran. */
  const keptByTemplate = [...builtPrefixes].some((prefix) => {
    const fragment = prefix.replace(/^\//, '');
    return fragment.length > 2 && fragment.includes('/') && base.startsWith(fragment);
  });
  if (keptByTemplate) continue;
  findings.push({
    kind: 'dead-asset',
    file: asset,
    line: 0,
    name: base,
    detail: 'nothing references it',
  });
}

/* -------------------------------------------------------------------------------------------------
 * The ratchet.
 * ----------------------------------------------------------------------------------------------- */

/* Everything except the bridge: a bridge token is not dead weight, it is the input Tailwind reads
   when it generates a utility, so it is printed in the report and kept out of the count. */
const counted = findings.filter((finding) => finding.kind !== 'bridge-token');

const key = (finding) => `${finding.kind} ${finding.name}`;
const tally = (list) => {
  const counts = {};
  for (const finding of list) {
    const file = relative('.', finding.file);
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
  for (const finding of counted) {
    const file = relative('.', finding.file);
    const id = `${file}\u0000${key(finding)}`;
    const soFar = (seen.get(id) ?? 0) + 1;
    seen.set(id, soFar);
    if (soFar > (baseline[file]?.[key(finding)] ?? 0)) added.push(finding);
  }
  return added;
};

const KINDS = [
  'orphan-file',
  'test-only-file',
  'unreached-file',
  'dead-class',
  'dead-token',
  'dead-asset',
  'bridge-token',
];

const printReport = () => {
  const lines = ['# Dead weight, by kind', ''];
  lines.push(
    `Reached from \`index.html\`: ${live.size} files. Scanned ${sources.length} modules, ` +
      `${stylesheets.length} stylesheets, ${assets.length} assets in \`public/\`.`,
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
      const where = item.line
        ? `${relative('.', item.file)}:${item.line}`
        : relative('.', item.file);
      lines.push(`- \`${where}\` \`${item.name}\` - ${item.detail}`);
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
  console.log(
    JSON.stringify(
      {
        reached: live.size,
        total: findings.length,
        findings: findings.map((finding) => ({
          kind: finding.kind,
          file: relative('.', finding.file),
          line: finding.line,
          name: finding.name,
          detail: finding.detail,
        })),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

if (process.argv.includes('--write') || process.argv.includes('--raise-baseline')) {
  const raising = process.argv.includes('--raise-baseline');
  const previous = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : null;
  const ceiling = previous ? countOf(previous) : null;
  if (previous && counted.length > ceiling && !raising) {
    const added = beyondBaseline(previous);
    console.error(
      `Refusing to write ${BASELINE}: it would raise the ceiling from ${ceiling} to ${counted.length}.`,
    );
    console.error('Dead weight that arrived:\n');
    for (const finding of added.length ? added : counted) {
      console.error(`  ${relative('.', finding.file)}  ${finding.kind}  ${finding.name}`);
    }
    console.error(
      '\nThe point of this check is that the count only comes down. Raising it is' +
        '\n`--raise-baseline`, and it belongs in the pull request with its reason.',
    );
    process.exit(1);
  }
  const countedByFile = tally(counted);
  const ordered = Object.fromEntries(
    Object.keys(countedByFile)
      .sort((a, b) => a.localeCompare(b))
      .map((file) => [file, countedByFile[file]]),
  );
  mkdirSync(dirname(BASELINE), { recursive: true });
  writeFileSync(BASELINE, `${JSON.stringify(ordered, null, 2)}\n`);
  const movement =
    ceiling === null
      ? 'first baseline'
      : counted.length < ceiling
        ? `down from ${ceiling}`
        : counted.length === ceiling
          ? 'unchanged'
          : `RAISED from ${ceiling}`;
  console.log(`Wrote ${BASELINE}: ${counted.length} dead (${movement}).`);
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
    `Missing ${BASELINE}. Generate it once with: node scripts/check-dead-design.mjs --write\n`,
  );
  for (const finding of counted) {
    console.error(`  ${relative('.', finding.file)}  ${finding.kind}  ${finding.name}`);
  }
  process.exit(1);
}

const added = beyondBaseline(baseline);
if (added.length) {
  console.error('Dead weight arrived:\n');
  for (const finding of added) {
    console.error(
      `  ${relative('.', finding.file)}  ${finding.kind}  ${finding.name}  - ${finding.detail}`,
    );
  }
  console.error(
    '\nDelete it, or import it from something the app reaches. `node scripts/check-dead-design.mjs' +
      ' --report` lists everything dead today.',
  );
  process.exit(1);
}

const ceiling = countOf(baseline);
console.log(
  `Dead weight: ${counted.length} left, ${ceiling} in the baseline, ${ceiling - counted.length} deleted.`,
);
