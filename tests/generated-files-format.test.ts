import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { format, resolveConfig } from 'prettier';
import { appSchemaDirectory, appSchemaFiles } from '../scripts/app-schemas.ts';

const generated = [
  ...Object.keys(appSchemaFiles).map((name) => join(appSchemaDirectory, name)),
  new URL('../docs/capabilities/catalog.json', import.meta.url).pathname,
  new URL('../docs/public/capabilities/index.html', import.meta.url).pathname,
];

/**
 * The format check only looks at files a change touches, so a generated file that is written
 * without Prettier passes on `main` and fails the moment someone regenerates it. Each generated
 * file has to be exactly what Prettier writes.
 */
for (const path of generated)
  test(`${path.slice(path.indexOf('docs/'))} is what prettier writes`, async () => {
    const text = await readFile(path, 'utf8');
    const config = await resolveConfig(path);
    assert.equal(await format(text, { ...config, filepath: path }), text);
  });

test('the committed app schemas are the ones the generator builds', async () => {
  for (const [name, schema] of Object.entries(appSchemaFiles))
    assert.deepEqual(JSON.parse(await readFile(join(appSchemaDirectory, name), 'utf8')), schema);
});
