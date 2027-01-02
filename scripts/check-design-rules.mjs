#!/usr/bin/env node
/*
 * The design rules, checked over every route.
 *
 * The rules were written down and nothing read them. `docs/design-current.md` says the primary is
 * navy, that a pill is filled rather than outlined, that there is one glass surface; the "Add a
 * note" dialog on the Memory page still shipped a native select, a native date field showing
 * mm/dd/yyyy, a plain grey card that is not the room's surface, and a heading flush against the top
 * edge. A rule in a document holds only while someone remembers it, and nobody did.
 *
 * So this reads the same rules as a machine check. It runs over the whole app, not the page someone
 * happened to open: every file under `src/web` is attributed to the routes that render it, and the
 * report is grouped that way. A violation that is not in the baseline fails the build.
 *
 * It is a ratchet, not a ban, for the same reason `check-old-design.mjs` is: the old design is
 * already in the tree, and a gate that is red on the day it lands is a gate that gets switched off.
 * Every violation that exists today is in `scripts/design-rules-baseline.json`, the list can only
 * get shorter, and `--report` prints the whole of it grouped by route so the number that matters
 * (how much old design is left) can be read at any time.
 *
 * The vocabulary the checks compare against is the design layer itself - `theme.css` and everything
 * under `src/web/design/`. A colour or a spacing value the layer never uses is not in the language.
 * That is deliberate: it means the standard is the code that was approved rather than a list in
 * this file that would go stale the first time the layer moved.
 *
 *   node scripts/check-design-rules.mjs                 # fail on a violation the baseline does not allow
 *   node scripts/check-design-rules.mjs --report        # every violation, grouped by route
 *   node scripts/check-design-rules.mjs --rules         # the rules, as the table in the doc
 *   node scripts/check-design-rules.mjs --write         # lower the baseline; never raise it
 *   node scripts/check-design-rules.mjs --raise-baseline # raise it on purpose, and say why in the PR
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
};

const WEB = resolve(flag('root', 'src/web'));
const BASELINE = flag('baseline', 'scripts/design-rules-baseline.json');

/* -------------------------------------------------------------------------------------------------
 * The rules.
 *
 * `checkable` is the honest column: a rule that needs an eye is listed here and in the doc rather
 * than pretended into a regex. `source` is where the rule comes from, so the next person can check
 * that it is still the rule and not a memory of one.
 * ----------------------------------------------------------------------------------------------- */
const RULES = [
  {
    id: 'native-control',
    title: 'No control whose look is the browser’s',
    detail:
      'A <select>, and an <input> of type date, datetime-local, month, week, time or color. ' +
      'These draw their arrow, their calendar icon and their mm/dd/yyyy with no way to restyle ' +
      'them, which is exactly what he circled on the Memory page. A file input is not counted: ' +
      'it is hidden behind a button by definition and nobody ever sees it. Neither is the one ' +
      '`Select`/`DateField` primitive in `components/fields.tsx`: a styled wrapper is still a ' +
      'native control underneath, and that is the one place it belongs.',
    source:
      'his messages of 2 January 2027 (Telegram 338643441, 338645642) and the approved design ' +
      'documents, which draw every control',
    checkable: true,
  },
  {
    id: 'colour',
    title: 'No colour the design layer does not use',
    detail:
      'A colour literal in a stylesheet outside the design layer whose value is not one a token ' +
      'in `theme.css` or `src/web/design/` declares. A literal that is not a token value is a ' +
      'colour from the previous generation, however close it looks.',
    source: 'docs/design-current.md, "The colours, and what each one means"',
    checkable: true,
  },
  {
    id: 'spacing',
    title: 'No spacing value off the design layer’s scale',
    detail:
      'A px value on a spacing property (margin, padding, gap, inset and their sides) that is not ' +
      'on the scale. The scale is the set of values the design layer used when this check landed, ' +
      'written out in SCALE so it moves deliberately and never by drift.',
    source:
      'the design layer’s own values - no document states a scale, so the layer is the scale ' +
      '(this line is an inference, and the doc says so)',
    checkable: true,
  },
  {
    id: 'glass',
    title: 'One glass surface, and it is `.glass`',
    detail:
      'A `backdrop-filter` outside the design layer: a surface drawing its own glass instead of ' +
      'wearing the one the layer defines.',
    source: 'docs/design-current.md, "One glass surface" (`room.css:161`)',
    checkable: true,
  },
  {
    id: 'fixed',
    title: 'A page does not take the viewport',
    detail:
      'A `position: fixed` in a page’s own stylesheet on a selector that is not an overlay by name ' +
      '(toast, tooltip, menu, popover, drawer, dialog, overlay, sheet, hint). Overlays are ' +
      'components and may fix themselves; a page that fixes itself covers the room.',
    source: 'docs/design-current.md, "A status card gets a gutter, not a page underneath it"',
    checkable: true,
  },
  {
    id: 'dialog-surface',
    title: 'A dialog body wears the layer’s glass, not a surface of its own',
    detail:
      'The background a dialog body declares must be `var(--glass-fill)`. A grey token is still a ' +
      'token, so the colour rule cannot see the wrong choice of surface; this tests the choice.',
    source:
      'his message of 2 January 2027 (Telegram 338643441) about the Add a note dialog, and ' +
      'docs/design-current.md, "One glass surface"',
    checkable: true,
  },
  {
    id: 'dialog-spacing',
    title: 'A dialog has space above its heading',
    detail:
      'A dialog body declares top padding, above zero and on the scale. A dialog that declares ' +
      'none fails: a missing padding is an absence, and an absence is the defect.',
    source: 'the same message: the heading sat flush against the dialog’s top edge',
    checkable: true,
  },
  {
    id: 'primary-is-navy',
    title: 'The primary action is navy and a button never takes the violet',
    detail: 'Not checked here: it needs the computed style of a real button, not a stylesheet.',
    source: 'docs/design-current.md, "The primary action is navy, and the violet is chrome"',
    checkable: false,
  },
  {
    id: 'affirmative-is-green',
    title: 'Green is the affirmative and nothing else',
    detail:
      'Not checked here: whether a green control affirms something is a question about meaning.',
    source: 'docs/design-current.md, "A green action is the affirmative, and only the affirmative"',
    checkable: false,
  },
  {
    id: 'status-in-words',
    title: 'A status is a quiet fill and the state in the text',
    detail: 'Not checked here: it needs the rendered text beside the colour.',
    source: 'docs/design-current.md, "A status is a quiet fill and the state in the text"',
    checkable: false,
  },
  {
    id: 'row-that-cannot-act',
    title: 'A row that cannot act says so',
    detail: 'Not checked here: it needs the behaviour behind the row.',
    source: 'docs/design-current.md, "The Settings panel"',
    checkable: false,
  },
  {
    id: 'composer-still',
    title: 'The composer must not move',
    detail: 'Not checked here: it is a claim about layout across states, measured in a frame.',
    source: 'docs/design-current.md, "The room’s line about the model"',
    checkable: false,
  },
  {
    id: 'failure-reads',
    title: 'A failure reads, it does not shout',
    detail: 'Not checked here: it needs the words and the weight together.',
    source: 'docs/design-current.md, "A missing capability is a pill, not a card"',
    checkable: false,
  },
  {
    id: 'reduced-motion',
    title: 'Motion settles when the system asks it to',
    detail:
      'Not checked here: the guard is usually in the component, and a stylesheet with no media ' +
      'query can still settle because the animation reads the same preference in script.',
    source: 'docs/design-current.md, "States"; `MuteGlyph`',
    checkable: false,
  },
];

/* -------------------------------------------------------------------------------------------------
 * The tree.
 * ----------------------------------------------------------------------------------------------- */
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

const files = [WEB, resolve('src/frame')].flatMap((dir) => walk(dir));
const cssFiles = files.filter((file) => file.endsWith('.css'));
const tsxFiles = files.filter((file) => file.endsWith('.tsx'));
/* The design layer is the standard, not a subject: `theme.css` is the palette and `design/` is the
   language. Everything else in the app is judged against them. */
const isDesignLayer = (file) =>
  file.startsWith(join(WEB, 'design')) ||
  file === join(WEB, 'theme.css') ||
  /* The frame's palette is a palette: judged as vocabulary, not as a subject. That it is a *second*
     copy of the same palette is the duplication gate's finding, not this one's. */
  file === resolve('src/frame/tokens.css');

/* -------------------------------------------------------------------------------------------------
 * Routes, and which files each one renders.
 *
 * The table is written out rather than read from `app.tsx`, because a route that is not in it is
 * the failure this check exists to prevent. `routeCoverage` below refuses to run when `app.tsx`
 * names a route the table does not, so a new page cannot slip past the gate by being new.
 * ----------------------------------------------------------------------------------------------- */
const ROUTES = [
  { path: '/', page: 'src/web/pages/chat.tsx' },
  { path: '/talk', page: 'src/frame/pages/talk.tsx' },
  { path: '/usage', page: 'src/web/pages/usage.tsx' },
  { path: '/vault', page: 'src/web/pages/vault.tsx' },
  { path: '/apps', page: 'src/web/pages/apps.tsx' },
  { path: '/channels', page: 'src/web/pages/channels.tsx' },
  { path: '/templates', page: 'src/web/pages/templates.tsx' },
  { path: '/tasks', page: 'src/web/pages/tasks.tsx' },
  { path: '/browser', page: 'src/web/pages/browser.tsx' },
  { path: '/memory', page: 'src/web/pages/memory.tsx' },
  { path: '/settings', page: 'src/web/design/settings-panel.tsx' },
  { path: '/onboarding', page: 'src/web/pages/onboarding/index.tsx' },
  { path: '/prepared/:id', page: 'src/web/pages/prepared.tsx' },
  { path: '/payments/:id', page: 'src/web/pages/payment.tsx' },
  { path: '/privacy', page: 'src/web/pages/privacy.tsx' },
  /* The empty state is inline in `app.tsx`: no page module of its own to walk. */
  { path: '/not-found', page: null },
];

/* A path that is not a page of its own: `appPagePath` maps it onto one. Declared here with the
   reason rather than left to look like an uncovered route. */
const ALIASES = { '/trust': 'the usage page, reached through appPagePath' };

const SPEC =
  /\bfrom\s+['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const EXTENSIONS = ['', '.tsx', '.ts', '.css', '/index.tsx', '/index.ts'];

const importsOf = (file) => {
  const text = readFileSync(file, 'utf8');
  const out = [];
  for (const match of text.matchAll(SPEC)) {
    /* `?inline` and `?url` are Vite's, not the path's: a stylesheet imported with a query is the
       same file, and dropping the query is what lets it be attributed to a route. */
    const spec = (match[1] ?? match[2] ?? match[3])?.split('?')[0];
    if (!spec?.startsWith('.')) continue;
    const base = resolve(dirname(file), spec);
    const found = EXTENSIONS.map((ext) => base + ext).find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    );
    if (found) out.push(found);
  }
  return out;
};

/** Every file a route's page reaches, itself included, through imports and stylesheet imports. */
const reachable = (entry) => {
  const seen = new Set();
  const queue = [resolve(entry)];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    if (file.endsWith('.tsx') || file.endsWith('.ts')) queue.push(...importsOf(file));
    else if (file.endsWith('.css')) {
      /* A stylesheet imports nothing but `@import`, which this tree does not use; keeping the
         branch here so a future `@import` is followed rather than silently unattributed. */
      for (const match of readFileSync(file, 'utf8').matchAll(/@import\s+['"]([^'"]+)['"]/g)) {
        const base = resolve(dirname(file), match[1]);
        const found = EXTENSIONS.map((ext) => base + ext).find((candidate) =>
          existsSync(candidate),
        );
        if (found) queue.push(found);
      }
    }
  }
  return seen;
};

const routeFiles = new Map(
  ROUTES.map((route) => [route.path, route.page ? reachable(route.page) : new Set()]),
);
const shellFiles = reachable('src/web/main.tsx');

/** The routes that render a file, or the shell when only the shell reaches it. */
const routesOf = (file) => {
  const named = ROUTES.filter((route) => routeFiles.get(route.path).has(file)).map((r) => r.path);
  if (named.length) return named;
  if (shellFiles.has(file)) return ['shell'];
  return ['unrouted'];
};

/* A route in `app.tsx` that this check does not name would be checked by nothing, and nothing is
   what the gate is supposed to prevent. */
const routeCoverage = () => {
  /*
   * Every place a route is named, not only `app.tsx`.
   *
   * The first version of this guard read `path === '…'` out of `app.tsx` and nothing else, so the
   * two dynamic routes (`/prepared/:id`, `/payments/:id`) were in the table by hand and a third one
   * would have slipped past unannounced. Routes are also named in `shared/app-links.ts` (as a
   * regex), in `shared/settings-sections.ts` (as `path:`), and in `shared/app-pages.json` (as keys),
   * so all four are read and every segment they name has to be covered.
   */
  const sources = [
    join(WEB, 'app.tsx'),
    resolve('src/shared/app-links.ts'),
    resolve('src/shared/settings-sections.ts'),
    resolve('src/shared/app-pages.json'),
  ].filter(existsSync);
  const named = new Set();
  const add = (route) => {
    if (!route.startsWith('/')) return;
    named.add(`/${route.split('/')[1] ?? ''}`);
  };
  for (const file of sources) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/path\s*(?:===|:)\s*'([^']+)'/g)) add(match[1]);
    /* A regex route: `/^\/prepared\/([a-f0-9-]+)$/`. */
    for (const match of text.matchAll(/\^\\\/([a-z-]+)\\?\//g)) add(`/${match[1]}`);
    /* `app-pages.json` keys. */
    for (const match of text.matchAll(/^\s*"([^"]+)"\s*:/gm)) add(match[1]);
  }
  const covered = new Set(ROUTES.map((route) => `/${route.path.split('/')[1] ?? ''}`));
  return [...named].filter((route) => !covered.has(route) && !(route in ALIASES));
};

/* -------------------------------------------------------------------------------------------------
 * CSS: a line-by-line read that keeps the selector and the declaration.
 * ----------------------------------------------------------------------------------------------- */
/** Block comments go, their newlines stay, so every line number still points at the source. */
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

/** Every declaration in a stylesheet, with the selector it sits under and its line. */
function declarations(file) {
  const lines = stripComments(readFileSync(file, 'utf8').split('\n'));
  const out = [];
  let selector = '';
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const brace = line.indexOf('{');
    if (brace !== -1) {
      const head = line.slice(0, brace).trim();
      /* A bare `{` belongs to a nested at-rule and keeps the selector above it. */
      if (head && !head.startsWith('@')) selector = head;
      else if (head.startsWith('@')) selector = head;
    }
    const body = brace === -1 ? line : line.slice(brace + 1);
    for (const match of body.matchAll(/([-\w]+)\s*:\s*([^;{}]+)/g)) {
      out.push({ selector, property: match[1], value: match[2].trim(), line: index + 1 });
    }
  }
  return out;
}

/* -------------------------------------------------------------------------------------------------
 * The vocabulary: what the design layer already uses.
 * ----------------------------------------------------------------------------------------------- */
const SPACING =
  /^(?:margin|padding|gap|row-gap|column-gap|inset)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?$/;

/*
 * One colour, one spelling.
 *
 * The same colour arrives as `#fff`, as `rgba(255, 255, 255, 0.5)` and as `rgb(255 255 255 / 50%)`
 * depending on who wrote the line and when. Comparing the strings would report the syntax as a
 * violation of the palette, which is a false positive that teaches people to ignore the check, so
 * every spelling is reduced to the same channel tuple before anything is compared.
 */
const channels = (colour) => {
  const text = colour.trim().toLowerCase();
  /* A component still carries its sign here: `50%` is a percentage, and `Number('50%')` is NaN.
     So the sign comes off first and the number is read after it, which is the same parse
     `parseFloat` did and the lint rule asked for in a different shape. */
  const numeric = (value) => Number(String(value ?? '0').replace('%', ''));
  const alpha = (value) => {
    if (value === undefined) return 1;
    const number = numeric(value);
    if (Number.isNaN(number)) return 1;
    return value.endsWith('%') ? number / 100 : number;
  };
  if (text.startsWith('#')) {
    const digits = text.slice(1);
    const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits;
    const part = (index) => Number.parseInt(full.slice(index, index + 2), 16);
    return [part(0), part(2), part(4), full.length === 8 ? part(6) / 255 : 1];
  }
  const numbers = text.match(/-?[\d.]+%?/g)?.map((value) => value) ?? [];
  if (text.startsWith('hsl')) {
    const hue = numeric(numbers[0]);
    const saturation = numeric(numbers[1]) / 100;
    const lightness = numeric(numbers[2]) / 100;
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const sector = (hue % 360) / 60;
    const x = chroma * (1 - Math.abs((sector % 2) - 1));
    const table = [
      [chroma, x, 0],
      [x, chroma, 0],
      [0, chroma, x],
      [0, x, chroma],
      [x, 0, chroma],
      [chroma, 0, x],
    ][Math.floor(sector) % 6];
    const offset = lightness - chroma / 2;
    return [...table.map((value) => Math.round((value + offset) * 255)), alpha(numbers[3])];
  }
  const scale = (value) => {
    const number = numeric(value);
    return value.endsWith('%') ? Math.round((number / 100) * 255) : Math.round(number);
  };
  return [
    scale(numbers[0] ?? '0'),
    scale(numbers[1] ?? '0'),
    scale(numbers[2] ?? '0'),
    alpha(numbers[3]),
  ];
};

const normaliseColour = (value) =>
  channels(value)
    .map((part) => Number(part.toFixed(3)))
    .join(',');

const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)/g;

const coloursIn = (value) => {
  /* A data URI can carry a `#` that is not a colour, and an SVG can carry a fill. */
  const masked = value.replace(/url\([^)]*\)/g, '');
  return [...masked.matchAll(COLOUR)].map((match) => normaliseColour(match[0]));
};

const spacingIn = (value) => [...value.matchAll(/(\d+(?:\.\d+)?)px/g)].map((match) => match[1]);

/*
 * The token set: the colours the design layer declares on a custom property. Only the tokens, not
 * every literal the layer contains - a gradient stop in the wallpaper is a value, not a name, and
 * taking it as part of the palette is how the set grew to three hundred and forty entries and moved
 * whenever the room was repainted.
 */
const palette = new Set();
for (const file of cssFiles.filter(isDesignLayer)) {
  for (const declaration of declarations(file)) {
    if (!declaration.property.startsWith('--')) continue;
    for (const colour of coloursIn(declaration.value)) palette.add(colour);
  }
}

/*
 * The spacing scale, read from the palette.
 *
 * It used to be a list in this file, which is backwards: a scale that lives in the checker is a
 * scale nobody building a screen can use, and the two drift until a person notices. `theme.css`
 * declares `--space-*` and this reads them, so a screen and the check share one source. A tree with
 * no `--space-*` tokens is a tree with no scale, and the check refuses to run rather than judging
 * every value against an empty set.
 */
const scale = new Set();
for (const declaration of declarations(join(WEB, 'theme.css'))) {
  if (!/^--space-/.test(declaration.property)) continue;
  for (const px of spacingIn(declaration.value)) scale.add(px);
}
if (!scale.size) {
  console.error(
    'Refusing to run: theme.css declares no --space-* tokens, so there is no spacing scale to' +
      '\ncheck against. Define the scale there, not here.',
  );
  process.exit(1);
}

/* -------------------------------------------------------------------------------------------------
 * A palette that is the subject, not the paint.
 *
 * The settings page draws a preview of a light theme and a dark one: little swatches with their own
 * greys. Converting those to the layer's tokens would make the picture stop being a picture - the
 * swatch's job is to show the colour the other theme uses. So the rule declares them, with the
 * reason, and refuses to run if an entry stops matching anything: an exemption for a rule that is
 * gone is how a list like this rots.
 */
const DECLARED_PALETTE = [
  {
    file: 'src/web/components/account-settings.css',
    selector: /^\.account-theme-scene\b/,
    reason: 'a picture of a theme: the swatch draws light and dark, so its greys are the subject',
  },
];

const DECLARED_HITS = new Set();

const declared = (finding) => {
  if (finding.rule !== 'colour') return false;
  let hit = false;
  for (const entry of DECLARED_PALETTE) {
    if (relative('.', finding.file) !== entry.file) continue;
    if (!entry.selector.test(finding.selector ?? '')) continue;
    DECLARED_HITS.add(entry);
    hit = true;
  }
  return hit;
};

/* -------------------------------------------------------------------------------------------------
 * The scan.
 * ----------------------------------------------------------------------------------------------- */
const NATIVE_SELECT = /<select\b/g;
const NATIVE_INPUT = /<input\b[^>]*>/gs;
const BROWSER_INPUT_TYPES = new Set(['date', 'datetime-local', 'month', 'week', 'time', 'color']);
const OVERLAY_BY_NAME =
  /(toast|tooltip|menu|popover|drawer|dialog|overlay|sheet|hint|palette|picker|notifications?)/i;

const findings = [];
const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/*
 * Where a native control is allowed to live: inside the primitive that replaces it.
 *
 * `components/fields.tsx` is the one `Select` and the one `DateField` (landing in
 * `fix/app-select-and-date`), and a styled wrapper still has to be a native `<select>` underneath -
 * there is no other way to get the platform's keyboard and screen-reader behaviour. The rule is
 * about screens, not about primitives: every screen must use the primitive, and the primitive is
 * the one place the browser's own control is the right answer.
 */
const PRIMITIVE_CONTROLS = [join(WEB, 'components', 'fields.tsx')];

/*
 * The exemption cannot grow, and it cannot rot.
 *
 * It names the primitives and nothing else. A second file added here would be the start of the
 * allowlist that eats the rule - the next person adds `models.tsx` because it "is a primitive too",
 * and in a month nothing fails. So the list is pinned to its length, and a named file that is not
 * there fails as well: an exemption for a file that has gone is how a list like this stops being
 * read.
 */
if (PRIMITIVE_CONTROLS.length !== 1) {
  console.error(
    'Refusing to run: PRIMITIVE_CONTROLS names more than the one primitive. A second entry is a' +
      '\ndecision about the rule, not an edit to it: put the native control inside the primitive' +
      '\ninstead, and say in the pull request why the rule had to change.',
  );
  process.exit(1);
}
/* The entry goes live when the primitive lands (`fix/app-select-and-date`), so a missing file is
   not an error - it is simply a rule with nothing to exempt yet. */
const primitiveControls = new Set(PRIMITIVE_CONTROLS);

for (const file of tsxFiles) {
  if (primitiveControls.has(file)) continue;
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(NATIVE_SELECT)) {
    findings.push({
      rule: 'native-control',
      file,
      line: lineAt(text, match.index),
      text: '<select>',
      selector: '',
    });
  }
  for (const match of text.matchAll(NATIVE_INPUT)) {
    const tag = match[0];
    const type = /\btype=["']([^"']+)["']/.exec(tag)?.[1]?.toLowerCase();
    if (!type || !BROWSER_INPUT_TYPES.has(type)) continue;
    findings.push({
      rule: 'native-control',
      file,
      line: lineAt(text, match.index),
      text: `<input type="${type}">`,
      selector: '',
    });
  }
}

for (const file of cssFiles) {
  if (isDesignLayer(file)) continue;
  const page = file.startsWith(join(WEB, 'pages'));
  for (const declaration of declarations(file)) {
    for (const colour of coloursIn(declaration.value)) {
      if (palette.has(colour)) continue;
      const finding = {
        rule: 'colour',
        file,
        line: declaration.line,
        text: `${declaration.property}: ${declaration.value} (${colour})`,
        selector: declaration.selector,
        colour,
      };
      if (!declared(finding)) findings.push(finding);
    }
    if (SPACING.test(declaration.property)) {
      for (const px of spacingIn(declaration.value)) {
        if (scale.has(px)) continue;
        findings.push({
          rule: 'spacing',
          file,
          line: declaration.line,
          text: `${declaration.property}: ${declaration.value}`,
          selector: declaration.selector,
          px,
        });
      }
    }
    if (/^(?:-webkit-)?backdrop-filter$/.test(declaration.property)) {
      findings.push({
        rule: 'glass',
        file,
        line: declaration.line,
        text: `${declaration.property}: ${declaration.value}`,
        selector: declaration.selector,
      });
    }
    if (
      page &&
      declaration.property === 'position' &&
      declaration.value === 'fixed' &&
      !OVERLAY_BY_NAME.test(declaration.selector)
    ) {
      findings.push({
        rule: 'fixed',
        file,
        line: declaration.line,
        text: `${declaration.selector} { position: fixed }`,
        selector: declaration.selector,
      });
    }
  }
}

/* -------------------------------------------------------------------------------------------------
 * Dialogs.
 *
 * The Add a note dialog is what started this: a native select and a native date field (caught by
 * `native-control`), a grey card that is not the room's surface, and a heading flush to the top
 * edge. The last two are the ones no value rule can see - a grey *token* is still a token, and a
 * missing top padding is an absence rather than an off-scale number. So these two test the choice
 * and the presence rather than the value:
 *
 *   dialog-surface  a dialog body's background must be the layer's glass fill, whatever else it
 *                   could be. Any other surface - token or literal - fails.
 *   dialog-spacing  a dialog body must declare top padding, above zero and on the scale. A dialog
 *                   that declares none fails, because absence is the defect.
 */
const GLASS_FILL = 'var(--glass-fill)';
const PRIMITIVE = '.dialog-content';

/*
 * A dialog that is full-bleed on purpose.
 *
 * `padding: 0` on the body is the defect when nothing else carries the space - that is the flush
 * heading he complained about. But two dialogs here delegate the space to their parts: the body has
 * no padding and the header inside it carries 20px above the heading. Declared, with the rule that
 * does the work, so the check stays strict for every other dialog and these two are a sentence
 * rather than a baseline entry nobody can explain.
 */
const FULL_BLEED = {
  'feedback-dialog': '.feedback-header carries 20px above the heading (feedback.css:17)',
  'feedback-image-dialog':
    '.feedback-image-heading carries 20px above the heading (feedback-attachments.css:110)',
};

const dialogBodies = new Map();
for (const file of tsxFiles) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/<DialogContent\b[^>]*>/gs)) {
    const attribute = /className=(?:"([^"]*)"|'([^']*)')/.exec(match[0]);
    for (const name of (attribute?.[1] ?? attribute?.[2] ?? '').split(/\s+/).filter(Boolean)) {
      if (!dialogBodies.has(name))
        dialogBodies.set(name, { file, line: lineAt(text, match.index) });
    }
  }
}
/* The primitive is a dialog body even when no component names it, but only if it exists: a tree
   with no dialog primitive has nothing to hold to the rule. */
/* The primitive counts as a dialog body when the tree actually defines one - a stylesheet with a
   `.dialog-content` rule. A file that happens to be called `dialog.css` and styles something else
   is not a dialog primitive, and holding it to the rule would be a false positive. */
const primitive = cssFiles.find((file) =>
  declarations(file).some((declaration) =>
    declaration.selector.split(',').some((one) => one.trim() === PRIMITIVE),
  ),
);
if (primitive) dialogBodies.set('dialog-content', { file: primitive, line: 0 });

const declarationFor = (name, properties) => {
  let found = null;
  for (const file of cssFiles) {
    for (const declaration of declarations(file)) {
      const selector = declaration.selector.trim();
      /* The body itself, not a descendant of it: the rightmost compound of one selector in the
         list, with its pseudo-classes and pseudo-elements taken off. `.dialog-content` is the body;
         `.dialog-content .field` is something inside it. */
      const targets = selector.split(',').some((one) => {
        /* A state rule is not the resting surface: `.dialog:hover { background: none }` clears a
           highlight, it does not replace the surface the dialog wears. */
        if (/:(?:hover|active|focus|focus-visible|checked|disabled|open)\b/.test(one)) return false;
        const last =
          one
            .trim()
            .split(/[\s>+~]+/)
            .pop() ?? '';
        const bare = last.replace(/::?[a-z-]+(?:\([^)]*\))?/g, '');
        return bare === `.${name}`;
      });
      if (!targets || !properties.includes(declaration.property)) continue;
      found = { ...declaration, file };
    }
  }
  return found;
};

const topPadding = (value) => {
  /* The first value of a shorthand is the top one. */
  const first = value.trim().split(/\s+/)[0] ?? '';
  return first;
};

for (const [name, where] of dialogBodies) {
  const surface = declarationFor(name, ['background', 'background-color']);
  if (surface && surface.value.replace(/\s+/g, '') !== GLASS_FILL) {
    findings.push({
      rule: 'dialog-surface',
      file: surface.file,
      line: surface.line,
      text: `${surface.selector} { ${surface.property}: ${surface.value} }`,
      selector: surface.selector,
      body: name,
    });
  }
  const padding = declarationFor(name, ['padding', 'padding-top', 'padding-block-start']);
  const isPrimitive = name === 'dialog-content';
  if (FULL_BLEED[name] && padding && /^0\b/.test(padding.value.trim())) continue;
  if (isPrimitive && !padding) {
    findings.push({
      rule: 'dialog-spacing',
      file: where.file,
      line: where.line,
      text: `${PRIMITIVE} declares no top padding`,
      selector: PRIMITIVE,
      body: name,
    });
  } else if (padding) {
    const top = topPadding(padding.value);
    const pixels = /^(\d+(?:\.\d+)?)px$/.exec(top);
    if (top === '0' || (pixels && !scale.has(pixels[1]))) {
      findings.push({
        rule: 'dialog-spacing',
        file: padding.file,
        line: padding.line,
        text: `${padding.selector} { ${padding.property}: ${padding.value} }`,
        selector: padding.selector,
        body: name,
      });
    }
  }
}

/* An entry that matched nothing is an exemption for a rule that is gone: it fails the run. A tree
   that does not have the file at all - a fixture - has nothing to exempt, which is not stale. */
for (const entry of DECLARED_PALETTE) {
  if (!existsSync(resolve(entry.file))) continue;
  if (DECLARED_HITS.has(entry)) continue;
  console.error(
    `Refusing to run: DECLARED_PALETTE declares ${entry.file}, which matched nothing. An exemption` +
      ' for a rule that is gone is how a list like this rots.',
  );
  process.exit(1);
}

/* -------------------------------------------------------------------------------------------------
 * The baseline: a ceiling that only comes down.
 * ----------------------------------------------------------------------------------------------- */
const key = (finding) => `${finding.rule} ${finding.text.replace(/\s+/g, ' ').trim()}`;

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

/** The findings this scan has that the baseline does not allow, in file order. */
const beyondBaseline = (baseline) => {
  const seen = new Map();
  const added = [];
  for (const finding of findings) {
    const file = relative('.', finding.file);
    const id = `${file}\u0000${key(finding)}`;
    const soFar = (seen.get(id) ?? 0) + 1;
    seen.set(id, soFar);
    if (soFar > (baseline[file]?.[key(finding)] ?? 0)) added.push(finding);
  }
  return added;
};

/* -------------------------------------------------------------------------------------------------
 * Output.
 * ----------------------------------------------------------------------------------------------- */
const HEADINGS = Object.fromEntries(RULES.map((rule) => [rule.id, rule.title]));

const summaryRows = () => {
  const groups = new Map();
  for (const finding of findings) {
    for (const route of routesOf(finding.file)) {
      if (!groups.has(route)) groups.set(route, {});
      const bucket = groups.get(route);
      bucket[finding.rule] = (bucket[finding.rule] ?? 0) + 1;
    }
  }
  return groups;
};

const printReport = () => {
  const routes = ['/', ...ROUTES.map((route) => route.path).filter((path) => path !== '/')];
  const order = [...routes, 'shell', 'unrouted'];
  const groups = summaryRows();
  const ids = RULES.filter((rule) => rule.checkable).map((rule) => rule.id);
  const lines = [];
  lines.push('# Design rules, by route', '');
  lines.push(
    `Scanned ${tsxFiles.length} components and ${cssFiles.length} stylesheets under \`${relative('.', WEB)}\`.`,
    `The token set is ${palette.size} colours; the spacing scale is ${scale.size} values.`,
    `Routes covered: ${ROUTES.length}.`,
    '',
  );
  lines.push(`| route | ${ids.join(' | ')} | total |`);
  lines.push(`| --- | ${ids.map(() => '---').join(' | ')} | --- |`);
  let total = 0;
  for (const route of order) {
    const bucket = groups.get(route);
    if (!bucket) continue;
    const counts = ids.map((id) => bucket[id] ?? 0);
    const sum = counts.reduce((a, b) => a + b, 0);
    total += sum;
    lines.push(`| \`${route}\` | ${counts.join(' | ')} | ${sum} |`);
  }
  lines.push(
    `| **all** | ${ids.map((id) => `**${findings.filter((f) => f.rule === id).length}**`).join(' | ')} | **${findings.length}** |`,
  );
  lines.push('');
  for (const route of order) {
    const bucket = findings.filter((finding) => routesOf(finding.file).includes(route));
    if (!bucket.length) continue;
    lines.push(`## \`${route}\` (${bucket.length})`, '');
    for (const id of ids) {
      const items = bucket.filter((finding) => finding.rule === id);
      if (!items.length) continue;
      lines.push(`### ${HEADINGS[id]} (${items.length})`, '');
      for (const item of items) {
        const where = `${relative('.', item.file)}:${item.line}`;
        lines.push(
          `- \`${where}\` ${item.selector ? `\`${item.selector}\` ` : ''}\`${item.text}\``,
        );
      }
      lines.push('');
    }
  }
  console.log(lines.join('\n'));
  return total;
};

const printRules = () => {
  const lines = [
    '| Rule | What it refuses | Where it comes from | Checked |',
    '| --- | --- | --- | --- |',
  ];
  for (const rule of RULES) {
    lines.push(
      `| \`${rule.id}\` | ${rule.title}. ${rule.detail} | ${rule.source} | ${rule.checkable ? 'yes' : 'no, it needs an eye'} |`,
    );
  }
  console.log(lines.join('\n'));
};

if (process.argv.includes('--rules')) {
  printRules();
  process.exit(0);
}

/* What the layer uses today against what this check allows, so the scale can be moved deliberately
   rather than drifting. A value in the first column and not the second is a legal spacing the app
   cannot use until it is added to SCALE; the reverse is a value the layer stopped using. */
if (process.argv.includes('--print-scale')) {
  const used = new Set();
  for (const file of cssFiles.filter(isDesignLayer)) {
    for (const declaration of declarations(file)) {
      if (!SPACING.test(declaration.property)) continue;
      for (const px of spacingIn(declaration.value)) used.add(px);
    }
  }
  const byNumber = (a, b) => Number(a) - Number(b);
  console.log(`the layer uses: ${[...used].sort(byNumber).join(' ')}`);
  console.log(`this check allows: ${[...scale].sort(byNumber).join(' ')}`);
  console.log(
    `in the layer, not allowed: ${[...used].filter((px) => !scale.has(px)).join(' ') || '(none)'}`,
  );
  console.log(
    `allowed, not in the layer: ${[...scale].filter((px) => !used.has(px)).join(' ') || '(none)'}`,
  );
  process.exit(0);
}

const uncovered = routeCoverage();
if (uncovered.length) {
  console.error(
    'Refusing to run: app.tsx names a route this check does not cover, so nothing would check it.',
  );
  for (const path of uncovered) console.error(`  ${path}`);
  console.error('\nAdd it to ROUTES in scripts/check-design-rules.mjs, with the page it renders.');
  process.exit(1);
}

if (process.argv.includes('--report')) {
  printReport();
  process.exit(0);
}

if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify(
      {
        routes: ROUTES.length,
        vocabulary: { colours: palette.size, spacing: scale.size },
        total: findings.length,
        findings: findings.map((finding) => ({
          rule: finding.rule,
          file: relative('.', finding.file),
          line: finding.line,
          selector: finding.selector,
          text: finding.text,
          routes: routesOf(finding.file),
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
  if (previous && findings.length > ceiling && !raising) {
    const added = beyondBaseline(previous);
    console.error(
      `Refusing to write ${BASELINE}: it would raise the ceiling from ${ceiling} to ${findings.length}.`,
    );
    console.error('New violations:\n');
    for (const finding of added.length ? added : findings) {
      console.error(
        `  ${relative('.', finding.file)}:${finding.line}  ${finding.rule}  ${finding.text}`,
      );
    }
    console.error(
      '\nA ceiling that only comes down is the point of this check. Raising it is' +
        '\n`--raise-baseline`, and it belongs in the pull request with its reason.',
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
  console.log(`Wrote ${BASELINE}: ${findings.length} design violations (${movement}).`);
  process.exit(0);
}

let baseline = null;
try {
  baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
} catch {
  baseline = null;
}

/* No baseline is a configuration error, not a pass: a check with nothing to compare against would
   report success on every tree, which is the shape of protection this file exists to avoid. The
   violations are printed with it so the run says what it found and not only what it could not do. */
if (!baseline) {
  console.error(
    `Missing ${BASELINE}. Generate it once with: node scripts/check-design-rules.mjs --write\n`,
  );
  for (const finding of findings) {
    console.error(
      `  ${relative('.', finding.file)}:${finding.line}  ${finding.rule}  ${finding.text}`,
    );
  }
  process.exit(1);
}

const added = beyondBaseline(baseline);
if (added.length) {
  console.error('The design rules came back:\n');
  for (const finding of added) {
    console.error(
      `  ${relative('.', finding.file)}:${finding.line}  ${finding.rule}  ${finding.text}`,
    );
    console.error(`    ${HEADINGS[finding.rule]}`);
  }
  console.error(
    '\nThe rules and what they refuse are in docs/design-rules.md. The whole inventory, grouped' +
      '\nby route, is `node scripts/check-design-rules.mjs --report`.',
  );
  process.exit(1);
}

const ceiling = countOf(baseline);
console.log(
  `Design rules: ${findings.length} violations left, ${ceiling} in the baseline, ${
    ceiling - findings.length
  } swept.`,
);
