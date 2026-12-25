import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appContractSchema,
  appContractSchemaId,
  appDefinitionSchema,
  appSchemaId,
  futureAppContractSchemaId,
  futureAppSchemaId,
  legacyAppContractSchemaId,
  legacyAppSchemaId,
} from '../src/shared/app-definitions.ts';

// The $schema id is a contract with every app file already written, and with editors
// that fetch it. Both ids parse; only the legacy one is written, because the future
// host does not serve the schema yet. Flipping the writer before it does would hand
// every new app a dead $schema URL, so the writer side is pinned here too.

const definition = ($schema: string) => ({
  $schema,
  displayName: 'Synthetic',
  prompts: ['First synthetic prompt.', 'Second synthetic prompt.'],
  requirements: ['A synthetic requirement.'],
  limitations: ['A synthetic limitation.'],
  connection: { type: 'mcp', server: 'synthetic', authentication: ['bearer'] },
});

const contract = ($schema: string) => ({
  $schema,
  source: 'https://example.test/docs',
  output: { ok: true },
  type: 'http',
  request: { method: 'GET', path: 'synthetic' },
  annotations: { readOnlyHint: true },
});

test('app definitions accept the legacy and future schema ids and no other', () => {
  assert.equal(appDefinitionSchema.safeParse(definition(legacyAppSchemaId)).success, true);
  assert.equal(appDefinitionSchema.safeParse(definition(futureAppSchemaId)).success, true);
  assert.equal(
    appDefinitionSchema.safeParse(definition('https://example.test/app.schema.json')).success,
    false,
  );
  assert.equal(appDefinitionSchema.safeParse(definition(futureAppContractSchemaId)).success, false);
});

test('app contracts accept the legacy and future schema ids and no other', () => {
  assert.equal(appContractSchema.safeParse(contract(legacyAppContractSchemaId)).success, true);
  assert.equal(appContractSchema.safeParse(contract(futureAppContractSchemaId)).success, true);
  assert.equal(
    appContractSchema.safeParse(contract('https://example.test/contract.schema.json')).success,
    false,
  );
  assert.equal(appContractSchema.safeParse(contract(futureAppSchemaId)).success, false);
});

test('writers still emit the legacy ids until the future host serves the schemas', () => {
  assert.equal(appSchemaId, legacyAppSchemaId);
  assert.equal(appContractSchemaId, legacyAppContractSchemaId);
  assert.notEqual(futureAppSchemaId, legacyAppSchemaId);
  assert.notEqual(futureAppContractSchemaId, legacyAppContractSchemaId);
  assert.ok(futureAppSchemaId.startsWith('https://mute.ansygroup.com/'));
  assert.ok(futureAppContractSchemaId.startsWith('https://mute.ansygroup.com/'));
});
