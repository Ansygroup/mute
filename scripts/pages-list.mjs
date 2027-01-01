/*
 * Every page the app routes to, and what each one wears.
 *
 * The automation pass needs a list it can trust before it drives anything: a route with no page, a
 * page whose root carries the previous design's container, or a page that is not reachable at all is
 * what a screenshot tour would otherwise discover one screen at a time. This reads the wiring out of
 * `app.tsx` and the container out of each page, so the list is recomputed rather than remembered.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const ROUTES = [
  ['/', 'src/web/pages/chat.tsx'],
  ['/usage', 'src/web/pages/usage.tsx'],
  ['/vault', 'src/web/pages/vault.tsx'],
  ['/apps', 'src/web/pages/apps.tsx'],
  ['/channels', 'src/web/pages/channels.tsx'],
  ['/templates', 'src/web/pages/templates.tsx'],
  ['/tasks', 'src/web/pages/tasks.tsx'],
  ['/browser', 'src/web/pages/browser.tsx'],
  ['/payments/:id', 'src/web/pages/payment.tsx'],
  ['/settings/*', 'src/web/design/settings-panel.tsx'],
  ['/onboarding', 'src/web/pages/onboarding/index.tsx'],
];

/*
 * The container a page puts its own root in. Read from every string the file passes as a class -
 * `className="..."`, `className={cn('...')}`, a template - and prefer the one that names a content
 * page, because that is the wrapper the room's rules hang on.
 */
function container(file) {
  const source = readFileSync(file, 'utf8');
  const strings = [...source.matchAll(/'([^'\n]+)'|"([^"\n]+)"|`([^`\n]+)`/g)].map(
    (match) => match[1] ?? match[2] ?? match[3],
  );
  const classes = strings.filter((value) => /\s/.test(value) || /-/.test(value));
  const content = classes.find((value) => value.includes('content-page'));
  const panel = classes.find(
    (value) => value.includes('mute-settings') || value.includes('settings-panel'),
  );
  const own = classes.find((value) =>
    /(?:^|\s)(?:[a-z-]+-page|[a-z-]+-window|ob)(?:\s|$)/.test(value),
  );
  return content ?? panel ?? own ?? '';
}

/*
 * What each page reads. The pass has to answer every one of these to render a page at all, so they
 * are the stub list for driving it, and they come from the page's own source rather than from a
 * guess about what a screen of that name would need.
 */
function reads(file) {
  const source = readFileSync(file, 'utf8');
  return [
    ...new Set([...source.matchAll(/'\/api\/[a-z0-9/-]+'/g)].map((match) => match[0].slice(1, -1))),
  ].sort();
}

const app = readFileSync('src/web/app.tsx', 'utf8');
const rows = ROUTES.map(([route, file]) => {
  const wired =
    route === '/'
      ? /path === '\/'/.test(app)
      : app.includes(`'${route.replace('/*', '')}'`) || app.includes(`'${route}'`);
  const exists = existsSync(file);
  const wears = exists ? container(file) : '';
  /* A content page or the panel is the wrapper the room's own rules hang on. A page that paints its
     own shell - the chat, the browser, a payment, the first run - is not a claim about being old;
     it is a different wrapper, and the automation pass drives it on its own terms. */
  const room = /secondary-page|vault-page|mute-settings/.test(wears);
  return { route, file, wired, exists, wears, room, reads: exists ? reads(file) : [] };
});

const lines = [
  '# Every page the app routes to',
  '',
  'The list the automation pass drives, recomputed from the wiring rather than remembered:',
  '`node scripts/pages-list.mjs`. A page counts as in the room when its own root carries the room',
  "language's container, which is the same test the design layer uses.",
  '',
  '| Route | Page | Root container | Room container | APIs it reads |',
  '| ----- | ---- | -------------- | -------------- | ------------- |',
  ...rows.map(
    (row) =>
      `| \`${row.route}\` | \`${row.file.replace('src/web/', '')}\` | \`${row.wears || '-'}\` | ${
        row.room ? 'yes' : 'its own shell'
      } | ${row.reads.length} |`,
  ),
  '',
  '## What each page reads',
  '',
  'The stub list for driving a page: every endpoint its own source names, so the pass answers what',
  'the page actually asks for.',
  '',
  ...rows.flatMap((row) => [
    `### \`${row.route}\``,
    '',
    ...(row.reads.length ? row.reads.map((path) => `- \`${path}\``) : ['- reads nothing directly']),
    '',
  ]),
  '## What the list found',
  '',
  ...(rows.some((row) => !row.exists)
    ? rows
        .filter((row) => !row.exists)
        .map((row) => `- \`${row.route}\` routes to a file that is not there.`)
    : ['- Every route has a page.']),
  ...(rows.some((row) => !row.room)
    ? rows
        .filter((row) => !row.room)
        .map(
          (row) =>
            `- \`${row.route}\` paints its own shell${row.wears ? ` (\`${row.wears}\`)` : ''}, which the pass drives on its own terms.`,
        )
    : ['- Every page wears a content page or the panel.']),
  '',
];

writeFileSync('docs/pages-automation.md', `${lines.join('\n').replace(/\n+$/, '')}\n`);
console.log(`${rows.length} routes, ${rows.filter((row) => row.room).length} in the room.`);
