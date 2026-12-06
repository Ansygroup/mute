import type { StepKind } from './resume-plan.ts';

// What a tool call can do to the world, so a resumed turn can decide without guessing.
// Measured over the 25 tool names this build registers: 4 read, 14 write, 6 send, 1 pay, 0 publish.
// The read names are read, flights, skills and read_source.
// A name this table does not know is treated as external.
// An unknown tool may have sent something already.
// Asking the owner is the safe branch there; re-running it is not.
const kinds: ReadonlyMap<string, StepKind> = new Map<string, StepKind>([
  ['read', 'read'],
  ['flights', 'read'],
  ['skills', 'read'],
  ['read_source', 'read'],
  ['bash', 'write'],
  ['edit', 'write'],
  ['write', 'write'],
  ['browser', 'write'],
  ['browser_run', 'write'],
  ['sign_in', 'write'],
  ['apps', 'write'],
  ['files', 'write'],
  ['computer', 'write'],
  ['manage_apps', 'write'],
  ['memory', 'write'],
  ['mute', 'write'],
  ['task', 'write'],
  ['create_audio', 'write'],
  ['send_message', 'send'],
  ['share_file', 'send'],
  ['react_to_message', 'send'],
  ['proactive_issue', 'send'],
  ['ask_user', 'send'],
  ['delegate', 'send'],
  ['pay', 'pay'],
]);

export function kindOfTool(name: string): StepKind {
  return kinds.get(name) ?? 'send';
}

export function knownToolKinds(): ReadonlyMap<string, StepKind> {
  return kinds;
}
