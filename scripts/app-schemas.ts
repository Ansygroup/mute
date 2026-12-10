import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { z } from 'zod';
import {
  appDefinitionSchema,
  appContractSchema,
  appSchemaId,
  appContractSchemaId,
} from '../src/shared/app-definitions.ts';

export const appSchemaFiles = {
  'app.schema.json': {
    ...z.toJSONSchema(appDefinitionSchema, { io: 'input' }),
    $id: appSchemaId,
    title: 'Mute app profile v1',
  },
  'contract.schema.json': {
    ...z.toJSONSchema(appContractSchema, { io: 'input' }),
    $id: appContractSchemaId,
    title: 'Mute app contract fixture v1',
  },
};

export const appSchemaDirectory = fileURLToPath(
  new URL('../docs/public/schemas/apps/v1/', import.meta.url),
);

/**
 * Writes the file the way `pnpm format` would, so a generated file cannot fail the format check
 * that every pull request runs. `JSON.stringify` alone expands every array, and Prettier does not.
 */
export async function writeGenerated(path: string, text: string): Promise<void> {
  const { format, resolveConfig } = await import('prettier');
  const config = await resolveConfig(path);
  await writeFile(path, await format(text, { ...config, filepath: path }));
}

if (import.meta.main) {
  await mkdir(appSchemaDirectory, { recursive: true });
  for (const [name, schema] of Object.entries(appSchemaFiles))
    await writeGenerated(join(appSchemaDirectory, name), `${JSON.stringify(schema, null, 2)}\n`);
  console.log('Updated the Mute app v1 schemas.');
}
