/**
 * Tools that may run in the same step as each other.
 *
 * A read that does not depend on another read's result was costing its own step, and a step is a
 * whole request: measured 2026-12-22, 8,303 tokens on a keyed road and about 4,000 on the free
 * tier. The pure reads are here so one step can carry several of them. Nothing that writes, and
 * nothing that carries page or app state, joins this set: those stay in order.
 */
export const parallelTools = new Set([
  'mute',
  'flights',
  'delegate',
  'parts',
  'share_file',
  'create_audio',
  'skills',
  'apps',
  'memory',
  'react_to_message',
  'workspace_read',
  'read_source',
  'site_read',
  'projects',
]);
