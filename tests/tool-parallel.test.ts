import assert from 'node:assert/strict';
import test from 'node:test';
import { classificationOf } from '../src/shared/autonomy.ts';
import { parallelTools, toolClassifications } from '../src/shared/tool-classification.ts';
import { parallelTools as parallelReadTools } from '../src/runtime/parallel-tools.ts';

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

// Two declarations say which tools may run beside each other: the record's flag and the runtime's
// own set, and a tool is parallel when either names it (src/runtime/index.ts, the `parallel` the
// provider builds). While the two agree the union is one list; the day one moves alone the union is
// larger than both, and a tool carrying an action joins a batch. `site_read` sat in exactly that
// gap - carried by the runtime set, refused by the flag - until 2027-01-02.
test('the runtime set and the record name the same parallel tools, in both directions', () => {
  const onlyInRuntime = [...parallelReadTools].filter((name) => !parallelTools.has(name)).sort();
  const onlyInRecord = [...parallelTools].filter((name) => !parallelReadTools.has(name)).sort();
  assert.deepEqual(
    onlyInRuntime,
    [],
    'these run beside another call although the record does not mark them parallel',
  );
  assert.deepEqual(
    onlyInRecord,
    [],
    'these are marked parallel in the record and missing from the runtime set',
  );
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
