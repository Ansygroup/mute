#!/usr/bin/env node
/* Fails when the frame's route table and the server's page set disagree.
   access.ts is authoritative: a route in the table that is missing there loses
   its deep link and its chat link, so this exits 1 and names them. Entries in
   access.ts with no route are listed and do not fail: some are pages the server
   serves as files, and one is stale.

   Usage: node src/frame/scripts/check-routes.mjs [repo-root] */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] ?? resolve(here, '../../..'));

const routesSource = readFileSync(resolve(root, 'src/frame/routes.ts'), 'utf8');
const accessSource = readFileSync(resolve(root, 'src/server/access.ts'), 'utf8');

const routes = [
  ...routesSource.matchAll(
    /\{\s*path:\s*'([^']+)',\s*label:\s*(label|literal)\('([^']*)'\)([^}]*)\}/g,
  ),
].map(([, path, kind, label, rest]) => ({
  path,
  label,
  fromTable: kind === 'label',
  built: !/built:\s*false/.test(rest),
  live: /live:\s*true/.test(rest),
}));

/*
 * The server's page set, in either of the two shapes it has been written in: a literal `pages` set,
 * or a set built from app-pages.json (which is what the settings pages moved to). Reading the second
 * shape matters, because a check that can only read the first stops being able to run the day the
 * table becomes the source, and a guard that cannot run is worse than no guard.
 */
const setBody =
  accessSource.match(/const pages = new Set\(\[([\s\S]*?)\]\)/) ??
  accessSource.match(/const pagePaths[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/);
if (!setBody) {
  console.error('Could not find the `pages` set in src/server/access.ts. The check cannot run.');
  process.exit(2);
}
// The spread's own filter names '/settings' and '/settings/' as patterns, not as pages: drop that
// Segment before reading the quoted paths out of the set, or those two arrive as phantom entries.
const written = setBody[1].replace(/\.\.\.Object\.keys\(appPages\)[^\n]*/g, '');
const literalPaths = [...written.matchAll(/'([^']+)'/g)].map(([, path]) => path);
// When the set spreads the table in, those keys are pages too, and they are not written out above.
const tablePaths = setBody[1].includes('Object.keys(appPages)')
  ? Object.keys(
      JSON.parse(readFileSync(resolve(root, 'src/shared/app-pages.json'), 'utf8')),
    ).filter((path) => path === '/settings' || path.startsWith('/settings/'))
  : [];
const pages = new Set([...literalPaths, ...tablePaths]);

/*
 * Routes known to be unserved, with the reason they are allowed to stay that way. This is not a
 * suppression list: an entry here is a decision someone made and wrote down, and the check still
 * fails for every route that is not on it. Remove the line when the decision changes; nothing else
 * in the file needs to move.
 */
const knownOpen = new Set([
  // Nothing is exempt today. A route that is decided to be unserved for a while goes here with the
  // reason, so the exception is written down where the next person reads it.
]);

const missing = routes.filter((route) => !pages.has(route.path));
const knownMissing = missing.filter((route) => knownOpen.has(route.path));
const failures = missing.filter((route) => !knownOpen.has(route.path));
const serverOnly = [...pages].filter((path) => !routes.some((route) => route.path === path));
const literals = routes.filter((route) => !route.fromTable);
const notBuilt = routes.filter((route) => !route.built);

console.log(`routes in the frame: ${routes.length}`);
console.log(`pages in access.ts:  ${pages.size}`);
console.log(
  `labels from app-pages.json: ${routes.length - literals.length}, literals: ${literals.length}`,
);
console.log(
  `routes not built yet: ${notBuilt.length}${notBuilt.length ? ` (${notBuilt.map((r) => r.path).join(', ')})` : ''}`,
);

if (knownMissing.length) {
  console.log(`\n${knownMissing.length} route(s) unserved on purpose, waiting on a decision:`);
  for (const route of knownMissing) console.log(`  ${route.path}`);
}

if (failures.length) {
  console.error(`\n${failures.length} route(s) the server does not treat as a page navigation:`);
  for (const route of failures) console.error(`  ${route.path}`);
  console.error('\nAdd them to the `pages` set in src/server/access.ts. Do not remove the route.');
}

if (serverOnly.length) {
  console.log(
    `\n${serverOnly.length} entr(ies) in access.ts with no frame route (server-served files, or stale):`,
  );
  for (const path of serverOnly) console.log(`  ${path}`);
}

if (literals.length) {
  console.log(
    `\n${literals.length} label(s) not in app-pages.json, so no message can link to them yet:`,
  );
  for (const route of literals) console.log(`  ${route.path}  ${route.label}`);
}

process.exit(failures.length ? 1 : 0);
