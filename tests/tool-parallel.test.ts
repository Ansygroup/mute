import assert from 'node:assert/strict';
import test from 'node:test';
import { classificationOf } from '../src/shared/autonomy.ts';
import { parallelTools, toolClassifications } from '../src/shared/tool-classification.ts';

// The set is pinned, not derived: a tool becomes parallel by being named here, so a tool that
// Gains an action later cannot inherit parallelism from a flag somebody set for a read.
//
// `site_read` joins it because the runtime's own set (src/runtime/parallel-tools.ts) has always
// carried it and this list was the only place that said otherwise. Its surface is a read: the tool
// refuses any operation that writes, carries no session, and the read set it is built from declares
// 314 GET and 9 POST operations, every one of them a read.
const readOnlyParallel = [
  'apps',
  'create_audio',
  'delegate',
  'flights',
  'memory',
  'mute',
  'parts',
  'projects',
  'react_to_message',
  'read_source',
  'share_file',
  'site_read',
  'skills',
  'workspace_read',
];

test('only the pinned tools run in parallel with each other', () => {
  assert.deepEqual([...parallelTools].sort(), readOnlyParallel);
});

test('a parallel tool is a tool the registry classifies, so a typo cannot disable one quietly', () => {
  for (const name of parallelTools)
    assert.ok(toolClassifications[name], `${name} is a tool the classification record names`);
});

test('the gate still decides each parallel call, so none of them is refused outright', () => {
  // Parallel changes when a call runs, not whether it is checked: `never` tools may not be
  // Raised on an initiative path at all, and nothing parallel may be one of those.
  for (const name of parallelTools) assert.notEqual(classificationOf(name), 'never');
});
