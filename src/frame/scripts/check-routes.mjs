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

const setBody = accessSource.match(/const pages = new Set\(\[([\s\S]*?)\]\)/);
if (!setBody) {
  console.error('Could not find the `pages` set in src/server/access.ts. The check cannot run.');
  process.exit(2);
}
const pages = new Set([...setBody[1].matchAll(/'([^']+)'/g)].map(([, path]) => path));

const missing = routes.filter((route) => !pages.has(route.path));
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

if (missing.length) {
  console.error(`\n${missing.length} route(s) the server does not treat as a page navigation:`);
  for (const route of missing) console.error(`  ${route.path}`);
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

process.exit(missing.length ? 1 : 0);
