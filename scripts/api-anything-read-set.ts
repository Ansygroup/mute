import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildApiAnythingReadSet } from '../src/shared/api-anything-read-set.ts';

// Regenerates src/shared/api-anything-read-set.json from an installed api-anything package.
// Run it whenever the pinned version in src/apps/api-anything/io.mute.mute/app.json changes, with the
// Installed package directory, such as node_modules/api-anything, as its one argument.
const args = process.argv.slice(2);
const check = args.includes('--check');
const directory = args.find((value) => !value.startsWith('--'));
if (!directory) throw new Error('Name the installed api-anything package directory.');
const root = resolve(directory);
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  name?: string;
  version?: string;
};
const sitesDirectory = join(root, 'sites');
const sites = readdirSync(sitesDirectory)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(join(sitesDirectory, file), 'utf8')));
const readSet = buildApiAnythingReadSet({
  package: manifest.name ?? 'api-anything',
  version: manifest.version ?? '0.0.0',
  sites,
});
const target = join('src', 'shared', 'api-anything-read-set.json');
const next = `${JSON.stringify(readSet, null, 2)}\n`;
if (check) {
  const committed = readFileSync(target, 'utf8');
  if (committed !== next)
    throw new Error(
      `${target} is stale against ${readSet.package} ${readSet.version}: regenerate it with this script.`,
    );
  console.log(`${target}: current with ${readSet.package} ${readSet.version}.`);
} else {
  writeFileSync(target, next);
}
const operations = Object.values(readSet.sites).flatMap((hosts) =>
  Object.values(hosts).flatMap((entry) => [...entry.get, ...entry.post]),
);
console.log(
  `${target}: ${Object.keys(readSet.sites).length} sites, ${operations.length} reads, ${readSet.package} ${readSet.version}.`,
);
