#!/usr/bin/env node
/*
 * The old design does not come back.
 *
 * The previous design drew its edges: a 1px hairline under every row, a pill carried by its
 * outline, a card carried by a border and a shadow at once. The language that replaced it uses
 * filled surfaces, space instead of rules, and one accent plus one affirmative green.
 *
 * This check is a ratchet, not a ban. Every occurrence that exists today is in the baseline beside
 * this file, with its file and the declaration itself, so sweeping is allowed to make the list
 * shorter and nothing is allowed to make it longer. A new hairline fails the pull request and
 * names the file and the line, which is the whole point: a removal nobody can verify is a removal
 * that comes back.
 *
 * Regenerate the baseline only when the count went down, with:
 *   node scripts/check-old-design.mjs --write
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/* The two paths are flags so the ratchet can be tested against a fixture: a check whose only
   fixture is the repository cannot show what it refuses. */
const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
};
const ROOT = flag('root', 'src/web');
const BASELINE = flag('baseline', 'scripts/old-design-baseline.json');
const EXEMPT = flag('exempt', 'scripts/old-design-exempt.json');

/* A hairline: a 1px edge drawn by a border. Radius and colour do not matter; the rule does. */
const HAIRLINE =
  /border(?:-(?:top|bottom|left|right|block|inline)(?:-(?:start|end))?)?\s*:\s*(?:1px|0?\.5px|1\.5px)\s+(?:solid|dashed)\b/;
/*
 * A divider draws one side of a row, and that is the previous design's shape: a rule under every
 * row instead of space between rows. A full border around a surface that is also filled is the
 * current language's glass edge - the chat, the menu rows and the status cards are built on it -
 * so it is reported and never swept. Counting the two together is how a person ends up "fixing" a
 * surface that was designed.
 */
const SIDE = /border-(?:top|bottom):/;
/* A horizontal rule is a rule by meaning - a person wrote <hr> - and a border on one side of a
   region is a boundary, not a row separator. Neither is the previous design, so neither counts. */
const IS_RULE_BY_MEANING = /\bhr\b/;
/*
 * A row rule or a box edge, read from the selector's shape.
 *
 * The previous design separated rows with a line. The current one separates containers with an
 * edge: a pane's bottom, a grid's top, a nav bar's underside. Both are `border-top` or
 * `border-bottom`, so the declaration cannot tell them apart - the selector can.
 *
 * A rule *between* rows is written against siblings: `+`, `~`, or an element that repeats inside a
 * list (`li`, `tr`, `div` after a combinator). A box edge is written against the box: one class, or
 * a chain ending in a class, with nothing that says "the next one of these".
 */
const SIBLING = /[+~]/;
const BARE_TARGET =
  /(?:^|[\s>+~])(?:li|tr|td|th|div|dt|dd|section|article|p|span|a|button|input|label)\s*$/;
/*
 * The third way a row rule is written: on the row itself, with the edge zeroed on the row that must
 * not carry it - `:first-child { border-top: 0 }` for a list, or a variant selector that drops the
 * edge. The declaration then sits on a class with no sibling and no element, which the shape test
 * above reads as a box edge, and a rule that is satisfied by an absence stays satisfied by an
 * absence. So a side border also counts when another rule in the same file zeroes that side on the
 * same target. `caf1c26e` swept five of these and left two of the zeroes behind with nothing left
 * to zero.
 */
const ZERO = /border-(top|bottom)\s*:\s*(?:0|none)\b/;
const PSEUDO = /:(?:[a-z-]+)(?:\((?:[^()]|\([^()]*\))*\))?/gi;
/** The same selector with every pseudo-class and pseudo-element group removed. */
const skeleton = (selector) => selector.replace(PSEUDO, '').replace(/\s+/g, ' ').trim();
/** The class a selector ends on, which is the element a reset names when it says "this one". */
const finalClass = (selector) => {
  const classes = [...selector.matchAll(/\.([\w-]+)/g)];
  return classes.length ? classes[classes.length - 1][1] : null;
};
const zeroesSameTarget = (rule, zeroes) => {
  const mine = finalClass(rule);
  const mineSkeleton = skeleton(rule);
  return zeroes.some((selector) => {
    if (mineSkeleton && skeleton(selector) === mineSkeleton) return true;
    return Boolean(mine) && mine === finalClass(selector);
  });
};
/* A cell rule is a row rule whatever it targets: `tr > *` is the cells of a row, and `TABLE_CELL`
   already says so for the collapsed-table case. */
const isRowRule = (rule, zeroes) =>
  SIBLING.test(rule) ||
  BARE_TARGET.test(rule) ||
  TABLE_CELL.test(rule) ||
  zeroesSameTarget(rule, zeroes);

/* A pseudo-element draws a shape, not a row: the arrow of a hint is two borders rotated 45deg,
   and reading it as a rule between rows would delete the arrow. It is a surface edge at most. */
const SHAPE = /::?(?:before|after)\b/;
/* A region that paints its own background is a surface, and its border is that surface's edge -
   the current language's glass - not a rule between two rows inside it. */
const PAINTED = /background(?:-color)?\s*:/;
/* The frame of a window and the track of a tab strip are shapes the language defines, not rules
   between rows: a window's bar, its foot, a hero's edge, and the line an active tab's indicator sits
   on. They are reported as surface edges and never counted, so the ratchet needs no exemption to
   keep them. */
const CHROME =
  /(?:^|[\s.>])(?:[\w-]*-foot(?:er)?|[\w-]*-bar|secondary-heading|[\w-]*-hero)(?:[\s,:{]|$)/;
/* Two panes that swap which edge they own when they stack: the rule zeroes the inline edge and
   draws the block one, so the border is the pane boundary rather than a row separator. */
const SWAPPED = /border-(?:inline-start|left)\s*:\s*0/;
const TRACK = /(?:^|[\s.>])(?:[\w-]*tabs?|[\w-]*-underline)(?:[\s,:{]|$)/;
/* A container's own edge is a boundary, not a rule between two rows. Two shapes say so from the
   stylesheet alone: a rule that makes its element a grid or a flex container is closing that
   container, and a cell rule inside a collapsed table is the table's grid - with border-collapse the
   neighbouring cell borders merge into the one line, so deleting it leaves the rows with nothing
   between them. Both are reported as surface edges and never counted, so the ratchet needs no
   exemption to keep them. */
const CONTAINER = /display\s*:\s*(?:grid|flex)\b/;
const TABLE_CELL = /\btr\s*>/;
/* A field draws its own edge. The underline of a search box is the shape of the box, not a rule
   between two rows, and sweeping it leaves a field with no bottom. */
const FIELD = /\b(?:input|textarea|select)\b/;
/* A custom property is the palette, not a surface: `--warning: ...` defines what amber means and
   using it is what the scan is for. */
const TOKEN = /^\s*--[\w-]+\s*:/;
/* An outlined pill: a fully round corner on a rule that also draws a border. */
const PILL = /border-radius\s*:\s*(?:999|9999)px/;
const BORDER = /border\s*:\s*(?:1px|0?\.5px|1\.5px)\s+solid/;
/* A warm value outside the design layer. The amber is the current language's needs-you state;
   it lives in src/web/design/, and anywhere else a warm value is the previous generation. */
const WARM = /#(?:f59e0b|d97706|fbbf24|b45309|fcd34d|ffb020|f5a623|ffa726|e8a33d|d98324|c2410c)\b/i;

function cssFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...cssFiles(path));
    else if (entry.endsWith('.css')) out.push(path);
  }
  return out;
}

function scan() {
  const found = [];
  for (const file of cssFiles(ROOT)) {
    const inDesignLayer = file.includes('/design/');
    const source = readFileSync(file, 'utf8');
    /* A table's grid only merges when its cells collapse; without that the borders do not touch and
       the cell rule is an ordinary rule. */
    const collapsed = /border-collapse\s*:\s*collapse/.test(source);
    const lines = source.split('\n');
    /* Every rule in this file that zeroes a side border, by side, with the selector that does it:
       that is how a rule written on the row is told from a box edge. */
    const zeroes = { top: [], bottom: [] };
    let zeroing = '';
    for (const raw of lines) {
      const line = raw.trim();
      if (line.includes('{')) zeroing = line.slice(0, line.indexOf('{')).trim();
      const zero = ZERO.exec(line);
      if (zero) zeroes[zero[1]].push(zeroing);
    }
    let rule = '';
    let body = [];
    for (const [index, raw] of lines.entries()) {
      const line = raw.trim();
      if (line.includes('{')) {
        rule = line.slice(0, line.indexOf('{')).trim();
        body = [];
      } else body.push(line);
      if (HAIRLINE.test(line)) {
        /* The whole rule, not just the lines before the edge: a rule that paints its background
           usually declares the fill after the border, and reading forward to the closing brace is
           what tells a surface edge from a row separator. */
        let whole = body.join(' ');
        for (let ahead = index + 1; ahead < lines.length; ahead++) {
          whole += ` ${lines[ahead].trim()}`;
          if (lines[ahead].includes('}')) break;
        }
        found.push({
          file,
          line: index + 1,
          kind:
            SIDE.test(line) &&
            isRowRule(rule, /border-top:/.test(line) ? zeroes.top : zeroes.bottom) &&
            !SHAPE.test(rule) &&
            !FIELD.test(rule) &&
            !CHROME.test(rule) &&
            !TRACK.test(rule) &&
            !SWAPPED.test(whole) &&
            !(PAINTED.test(whole) || PAINTED.test(line)) &&
            !(CONTAINER.test(whole) && !/[+~]/.test(rule)) &&
            !(TABLE_CELL.test(rule) && collapsed) &&
            !IS_RULE_BY_MEANING.test(rule) &&
            !IS_RULE_BY_MEANING.test(line)
              ? 'divider'
              : 'surface-edge',
          text: line,
          rule,
        });
      }
      /* Inside the design layer a translucent pill is the glass the chat and the menu are built
         on; outside it, a pill drawn by its outline is the previous generation. */
      if (PILL.test(line) && !inDesignLayer && (BORDER.test(line) || BORDER.test(body.join(' ')))) {
        /* The old pill is drawn by its outline: no fill behind it. A pill that paints its own
           fill and keeps the edge is a filled surface, which is the current language. */
        let whole = body.join(' ');
        for (let ahead = index + 1; ahead < lines.length; ahead++) {
          whole += ` ${lines[ahead].trim()}`;
          if (lines[ahead].includes('}')) break;
        }
        const fills = [...whole.matchAll(/background(?:-color)?\s*:\s*([^;]+)/g)].map((match) =>
          match[1].trim(),
        );
        const filled = fills.some((value) => value && value !== 'transparent' && value !== 'none');
        if (!filled) found.push({ file, line: index + 1, kind: 'outlined-pill', text: line, rule });
      }
      if (WARM.test(line) && !inDesignLayer && !TOKEN.test(line))
        found.push({ file, line: index + 1, kind: 'warm-value', text: line, rule });
    }
  }
  return found;
}

/** A count per file and declaration, so a line moving does not read as a new surface. */
function tally(found) {
  const counts = {};
  for (const item of found) {
    const key = `${item.kind} ${item.text}`;
    counts[item.file] ??= {};
    counts[item.file][key] = (counts[item.file][key] ?? 0) + 1;
  }
  return counts;
}

/* A surface edge is the current language's glass: reported in the inventory, never counted and
   never failed, because sweeping it would redesign a surface that was designed. */
const COUNTED = ['divider', 'outlined-pill', 'warm-value'];
const scanned = scan();

/*
 * A hairline that is not the previous design at all: the track an active tab's indicator sits on,
 * the edge two panes swap when they stack. Deleting one of those to make a number go down is worse
 * than the number, and leaving it in the count forever teaches the next person to delete it. So each
 * one is declared here with the clause that says why, the count is baseline + exempt, and a rule in
 * neither fails. An exemption that matches nothing fails too: a reason for a rule that is gone is
 * how a list like this rots.
 */
const exempt = existsSync(EXEMPT) ? (JSON.parse(readFileSync(EXEMPT, 'utf8')).kept ?? []) : [];
const normal = (text) => text.replace(/\s+/g, ' ').trim();
const declared = (item) =>
  exempt.find(
    (entry) =>
      entry.file === item.file &&
      normal(entry.rule ?? '') === normal(item.rule) &&
      normal(entry.text ?? '') === normal(item.text),
  );
const keptAside = scanned.filter((item) => declared(item));
const stale = exempt.filter(
  (entry) =>
    !scanned.some(
      (item) =>
        item.file === entry.file &&
        normal(item.rule) === normal(entry.rule ?? '') &&
        normal(item.text) === normal(entry.text ?? ''),
    ),
);
if (stale.length) {
  console.error(`Refusing to run: ${EXEMPT} declares a rule that is not there.`);
  for (const entry of stale)
    console.error(`  ${entry.file}  ${entry.rule}  ${entry.text}\n    ${entry.reason}`);
  console.error('\nAn exemption for a rule that is gone is how this list rots. Delete the entry.');
  process.exit(1);
}

const found = scanned.filter((item) => COUNTED.includes(item.kind) && !declared(item));
const current = tally(found);

if (process.argv.includes('--inventory')) {
  const KIND_TITLE = {
    divider: 'Rules between rows',
    'outlined-pill': 'Outlined pills',
    'warm-value': 'Warm values outside the design layer',
    'surface-edge': 'Surface edges kept on purpose',
  };
  const WHY = {
    divider: 'a rule where the language puts space between rows',
    'outlined-pill': 'a pill drawn by its outline rather than filled',
    'warm-value': 'a warm accent outside the one accent and one green',
    'surface-edge': 'a filled surface closed by a glass edge, which is the current language',
  };
  const lines = [
    '# Old design inventory',
    '',
    'Every surface in the app that still belongs to the previous design, one line each, with the',
    'file and what makes it old. The number below is the count, and it only goes down. It is',
    'written by the same scan that fails a pull request, so the number here and the number in CI',
    'cannot disagree: `node scripts/check-old-design.mjs --inventory`.',
    '',
    `**Count: ${found.length}**`,
    '',
  ];
  for (const kind of ['divider', 'outlined-pill', 'warm-value']) {
    const items = found.filter((item) => item.kind === kind);
    if (!items.length) continue;
    lines.push(`## ${KIND_TITLE[kind]} (${items.length})`, '');
    for (const item of items)
      lines.push(`- \`${item.file}:${item.line}\` \`${item.text}\` - ${WHY[kind]}`);
    lines.push('');
  }
  const edges = scanned.filter((item) => item.kind === 'surface-edge');
  if (edges.length) {
    lines.push(`## ${KIND_TITLE['surface-edge']} (${edges.length})`, '');
    for (const item of edges)
      lines.push(`- \`${item.file}:${item.line}\` \`${item.text}\` - ${WHY['surface-edge']}`);
    lines.push('');
  }
  if (keptAside.length) {
    lines.push(`## Kept, with a reason (${keptAside.length})`, '');
    for (const item of keptAside)
      lines.push(`- \`${item.file}:${item.line}\` \`${item.text}\` - ${declared(item).reason}`);
    lines.push('');
  }
  const oldPage = 'src/web/components/account-settings.tsx';
  const oldStyles = 'src/web/components/account-settings.css';
  const stillHere = [oldPage, oldStyles].filter((file) => existsSync(file));
  if (stillHere.length) {
    lines.push(`## The old Settings page (${stillHere.length})`, '');
    for (const file of stillHere)
      lines.push(
        `- \`${file}\` - ${
          file.endsWith('.tsx')
            ? 'the page being replaced'
            : 'the previous generation settings chrome'
        }`,
      );
    lines.push('');
  }
  lines.push(
    '## Amber: not in this list, and why',
    '',
    'The amber is not the old design. It is the current one: `room.css:1041` says "on the room the',
    'primary action is the amber, everywhere", and `workspace-desktop.css:3` says the state colours',
    "are the sheet's, where amber wants you and green is done. Sweeping it would delete the",
    'needs-you state. The scan skips the design layer for that reason and counts a warm value',
    'anywhere else as the previous generation.',
    '',
  );
  /* Prettier's markdown rule: no blank line at the end of the file. */
  writeFileSync('docs/old-design-inventory.md', `${lines.join('\n').replace(/\n+$/, '')}\n`);
  console.log(`Wrote docs/old-design-inventory.md: ${found.length} surfaces.`);
  process.exit(0);
}

/** How many surfaces the baseline allows, or null when there is no baseline yet. */
function baselineCount(baseline) {
  let total = 0;
  for (const rules of Object.values(baseline)) {
    for (const count of Object.values(rules)) total += count;
  }
  return total;
}

/** The surfaces this scan found that the baseline does not allow, in file order. */
function beyondBaseline(baseline) {
  const added = [];
  for (const item of found) {
    const key = `${item.kind} ${item.text}`;
    const allowed = baseline[item.file]?.[key] ?? 0;
    const seenSoFar = found
      .slice(0, found.indexOf(item) + 1)
      .filter((other) => other.file === item.file && `${other.kind} ${other.text}` === key).length;
    if (seenSoFar > allowed) added.push(item);
  }
  return added;
}

/*
 * `--write` can only ever lower the ceiling.
 *
 * It used to write whatever it found, so adding a hairline and running the command that reports
 * hairlines made the new hairline legal - the ratchet could be reset by the tool that exists to
 * hold it. Now a run that would raise the count refuses, names the file, line and declaration that
 * raised it, and writes nothing. Raising the ceiling is a separate, deliberately named action
 * (`--raise-baseline`), so nobody can do it by typing the flag they type every day.
 */
if (process.argv.includes('--write') || process.argv.includes('--raise-baseline')) {
  const raising = process.argv.includes('--raise-baseline');
  const previous = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : null;
  const ceiling = previous ? baselineCount(previous) : null;
  const raised = previous ? found.length > ceiling : false;
  if (raised && !raising) {
    const added = beyondBaseline(previous);
    console.error(
      `Refusing to write ${BASELINE}: it would raise the ceiling from ${ceiling} to ${found.length}.`,
    );
    console.error('The previous design came back:\n');
    for (const item of added.length ? added : found) {
      console.error(`  ${relative('.', item.file)}:${item.line}  ${item.kind}  ${item.text}`);
      console.error(`    in rule: ${item.rule}`);
    }
    console.error(
      '\nDraw it with a filled surface, space, the accent or the affirmative green instead.' +
        '\nA ceiling that only comes down is the whole point of this check; raising it is' +
        '\n`--raise-baseline`, and it should be rare enough to explain in the pull request.',
    );
    process.exit(1);
  }
  const ordered = Object.fromEntries(
    Object.entries(current).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(BASELINE, `${JSON.stringify(ordered, null, 2)}\n`);
  const movement =
    ceiling === null
      ? 'first baseline'
      : found.length < ceiling
        ? `down from ${ceiling}`
        : found.length === ceiling
          ? 'unchanged'
          : `RAISED from ${ceiling}`;
  console.log(`Wrote ${BASELINE}: ${found.length} old-design surfaces (${movement}).`);
  process.exit(0);
}

let baseline;
try {
  baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
} catch {
  console.error(
    `Missing ${BASELINE}. Generate it once with: node scripts/check-old-design.mjs --write`,
  );
  process.exit(1);
}

const added = [];
for (const item of found) {
  const key = `${item.kind} ${item.text}`;
  const allowed = baseline[item.file]?.[key] ?? 0;
  const seenSoFar = found
    .slice(0, found.indexOf(item) + 1)
    .filter((other) => other.file === item.file && `${other.kind} ${other.text}` === key).length;
  if (seenSoFar > allowed) added.push(item);
}

if (added.length) {
  console.error('The previous design came back:\n');
  for (const item of added) {
    console.error(`  ${relative('.', item.file)}:${item.line}  ${item.kind}  ${item.text}`);
    console.error(`    in rule: ${item.rule}`);
  }
  console.error(
    '\nDraw it with a filled surface, space, the accent or the affirmative green instead.' +
      '\nThe inventory this ratchets down is docs/old-design-inventory.md.',
  );
  process.exit(1);
}

const swept = Object.entries(baseline).reduce((sum, [, rules]) => {
  return (
    sum +
    Object.entries(rules).reduce((inner, [key, count]) => {
      const kind = key.split(' ', 1)[0];
      return inner + count;
    }, 0)
  );
}, 0);
console.log(
  `Old design: ${found.length} surfaces left, ${swept} in the baseline, ${swept - found.length} swept.`,
);
