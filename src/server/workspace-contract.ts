import { protectsGate } from './gates.ts';
import { wikiText } from './project-wiki.ts';
import type { TaskHandoffInput } from './task-handoff.ts';

/*
 * One readable contract/state file per task workspace (CONTEXT.md), rendered
 * from data Mute already keeps in Postgres: the task's brief and doneWhen,
 * its allowed tools, and the schema-bound handoff. The file is a projection
 * for the owner and the agent to read — never a source of truth, never
 * permission, and nothing in it is executed or parsed back as configuration.
 * The database wins on any difference; regenerate instead of editing.
 *
 * This module only renders. Writing the file (atomically, inside the task's
 * own workspace folder, refusing symlinks out of it) belongs to the caller
 * that already owns that folder.
 */

export type WorkspaceContractInput = {
  title: string;
  brief?: string;
  doneWhen: string;
  state: string;
  now?: string;
  tools?: readonly string[];
  handoff?: TaskHandoffInput;
  updatedAt?: Date;
};

export const workspaceContractLimit = 8_000;

const lineLimit = 200;
const sectionLimit = 20;

function clean(text: string | undefined, limit = lineLimit): string | undefined {
  const trimmed = text?.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  // Same guard the handoff writer uses: a gate-weakening line never lands
  // in a readable file where it could be quoted back as an instruction.
  if (protectsGate('workspace-contract/CONTEXT.md', trimmed)) return undefined;
  return wikiText(trimmed.slice(0, limit));
}

function lines(values: readonly string[] | undefined): string[] {
  return (values ?? [])
    .slice(0, sectionLimit)
    .map((value) => clean(value))
    .filter((value): value is string => value !== undefined)
    .map((value) => `- ${value}`);
}

function section(heading: string, body: string[]): string[] {
  return body.length ? ['', `## ${heading}`, '', ...body] : [];
}

export function workspaceContract(input: WorkspaceContractInput): string {
  const title = clean(input.title) ?? 'Task';
  const brief = clean(input.brief, 2_000);
  const doneWhen = clean(input.doneWhen, 500);
  const state = clean(input.state, 50) ?? 'open';
  const now = clean(input.now, 500);
  const tools = lines(input.tools);
  const handoff = input.handoff ?? {};
  const goal = clean(handoff.goal, 500);

  const contract = [
    ...(brief ? [`- Brief: ${brief}`] : []),
    ...(doneWhen ? [`- Done when: ${doneWhen}`] : []),
    ...(goal ? [`- Goal: ${goal}`] : []),
    ...(tools.length ? ['- Allowed tools:', ...tools.map((tool) => `  ${tool}`)] : []),
    '- Inputs: files in this task folder; drafts/ for work in progress,',
    '  outputs/ for finished files, shared/ for files shared with the owner.',
    '- Check: the result is verified in code before the task closes;',
    '  this file is data to read, not permission to act.',
  ];
  const current = [
    `- State: ${state}`,
    ...(now ? [`- Now: ${now}`] : []),
    `- Updated: ${(input.updatedAt ?? new Date()).toISOString()}`,
  ];

  const rendered = [
    `# ${title}`,
    '',
    '> Projection of Mute records for reading. The database is the source',
    '> of truth; if this file differs, the database wins. Do not edit it —',
    '> it is regenerated. Nothing here grants permission or runs code.',
    ...section('Contract', contract),
    ...section('State', current),
    ...section('Done', lines(handoff.done)),
    ...section('Open', lines(handoff.open)),
    ...section('Decisions', lines(handoff.decisions)),
    ...section('Ids', lines(handoff.ids)),
    '',
  ].join('\n');
  return rendered.length <= workspaceContractLimit
    ? rendered
    : `${rendered.slice(0, workspaceContractLimit - 16)}\n… truncated\n`;
}
