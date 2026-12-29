// Nothing the owner sees is titled from a raw action name.
//
// src/server/action-presentation.ts derives an app label from the first segment of
// an action name, so a `NOD_browser` action reaching actionTitle would be shown as
// "Nod browser". It never gets there: approvalTitle has a prefix table with a
// catch-all `['NOD_', 'Change a Mute setting']`, and the one action without a gate
// is named explicitly. Both of those are single lines nobody would notice removing,
// so this test walks every action name the product actually uses and asserts what
// the owner would see for each.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { actionTitle, approvalTitle, recordedTitle } from '../src/server/action-presentation.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

async function sources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') found.push(...(await sources(path)));
    } else if (['.ts', '.tsx', '.mjs'].includes(extname(entry.name))) found.push(path);
  }
  return found;
}

/** Every action name the product compares against, taken from the source itself. */
async function actionNames(): Promise<string[]> {
  const names = new Set<string>();
  for (const path of await sources(join(root, 'src'))) {
    const text = await readFile(path, 'utf8');
    for (const match of text.matchAll(/\bNOD_[A-Za-z0-9_]+\b/g)) {
      // `NOD_` and `NOD_memory_` are prefixes in the title table, not action names.
      if (match[0].endsWith('_')) continue;
      names.add(match[0]);
    }
  }
  return [...names].sort();
}

test('every action name in the product has a human title and no raw app label', async () => {
  const names = await actionNames();
  assert.ok(
    names.length > 20,
    `only ${names.length} action names were read, so this proved little`,
  );
  const titled = names.map((name) => {
    // The activity list is the other surface that titles an action, and it is the one
    // where a raw name would leak: recordedTitle falls through to actionTitle for
    // anything its early return does not catch, and actionTitle derives "Nod" from the
    // first segment of a NOD_ name.
    const recorded = recordedTitle(name);
    assert.doesNotMatch(recorded, /\bNOD\b|\bNod\b/, `${name} is recorded as ${recorded}`);
    const { title, app } = approvalTitle(name);
    assert.ok(title.trim().length > 0, `${name} has no title`);
    assert.equal(
      app,
      '',
      `${name} is presented with an app label, which means a raw name was used`,
    );
    assert.doesNotMatch(title, /\bNOD\b|\bNod\b/, `${name} is titled from its raw name: ${title}`);
    assert.notEqual(
      title.toLowerCase(),
      name.toLowerCase().replaceAll('_', ' '),
      `${name} is titled with its own name`,
    );
    return `${name}: ${title}`;
  });
  assert.ok(titled.length > 0);
});

test('the one action without a gate keeps its own human title', () => {
  // NOD_read_source is the exception: it has no approval gate, so it is titled by
  // actionTitle rather than by the approval table. That title has to exist and has to
  // stay human, because this is the action the early return in approvalTitle excludes.
  assert.deepEqual(actionTitle('NOD_read_source'), { app: '', label: 'Read source observations' });
  // It has no entry of its own in the approval table, so approvalTitle gives it the
  // catch-all. That is acceptable only while a read action never opens an approval
  // card; if one ever does, it needs its own row here rather than "Change a Mute
  // setting".
  assert.equal(approvalTitle('NOD_read_source').title, 'Change a Mute setting');
});

test('the raw-name title function sees the current spelling, and the approval table still intercepts', () => {
  // A stored action reaches this module in the old spelling. actionTitle canonicalises it first,
  // so the raw path no longer derives "Nod" from the prefix - it derives the current name, and
  // approvalTitle still intercepts before it can reach the owner.
  assert.equal(actionTitle('NOD_browser').app, 'Mute');
  assert.equal(approvalTitle('NOD_browser').app, '');
});

test('a stored action and its current spelling read the same to the owner', () => {
  // The card is titled from the approval row's action column, which still holds the old spelling
  // for everything written before the rename. A comparison against the current spelling only would
  // drop the label and leave the command, which is the quiet version of this defect.
  for (const verb of [
    'browser',
    'vault_allow',
    'limits_update',
    'model_select',
    'schedule_pause',
    'notification_preferences_update',
  ]) {
    assert.deepEqual(
      approvalTitle(`NOD_${verb}`),
      approvalTitle(`MUTE_${verb}`),
      `approvalTitle disagrees for ${verb}`,
    );
    assert.equal(
      recordedTitle(`NOD_${verb}`),
      recordedTitle(`MUTE_${verb}`),
      `recordedTitle disagrees for ${verb}`,
    );
  }
  assert.deepEqual(
    actionTitle('NOD_read_source'),
    actionTitle('MUTE_read_source'),
    'the one action named outside the table disagrees',
  );
});
