// Six questions, one table each, over the tools Mute can call.
//
// The tables are short on purpose: each is meant to be read and argued with on its own, and a
// mistake in one cannot quietly change another. What they answer is not a rank but three separate
// things, because "may Mute do this" and "should the owner have been asked" and "should it be in the
// ledger" fail differently:
//
// - A question asked inside the chat is not a saved note, and neither is a payment. A tool that can
//   only talk to the owner cannot commit him to anything, so it never asks. A tool that writes a file
//   can make a mistake permanent, so it is recorded and not asked about. A tool that spends asks.
// - A tool in more than one table takes the strictest answer. Read-only is the weakest claim, so a
//   tool that both reads and spends is a spending tool.
// - A tool in none of the six tables is treated as doing all of it: money, speaking for the owner,
//   and an account change. An omission makes Mute ask rather than act, which is the same fail-closed
//   rule the approval work uses.
//
// The grey middle - "send it" versus "draft it" - is not here. It needs examples, not a table.

import { toolClassifications } from './tool-classification.ts';

/** Tools that can move the owner's money: a checkout, a purchase, a payment, a booking that charges. */
export const moneyTools: readonly string[] = [
  'apps',
  'browser',
  'browser_run',
  'codemode',
  'computer',
  'delegate',
  'pay',
  'task',
];

/**
 * Tools that put words in front of another person as the owner: a message, a reaction in a chat, a
 * file delivered to someone, or anything that can post through a page or a subagent.
 */
export const speaksForOwnerTools: readonly string[] = [
  'browser',
  'browser_run',
  'codemode',
  'computer',
  'delegate',
  'react_to_message',
  'send_message',
  'share_file',
  'task',
];

/** Tools that change an account, a sign-in, the owner's settings, or this product's own behaviour. */
export const accountChangeTools: readonly string[] = [
  'apps',
  'browser',
  'browser_run',
  'codemode',
  'computer',
  'delegate',
  'delegate_code',
  'delegate_land',
  'manage_apps',
  'mute',
  'pay',
  'sign_in',
  'task',
];

/** Tools that only read. The one exemption from asking, and the list fits on a screen. */
export const readOnlyTools: readonly string[] = [
  'code_graph',
  'fetch_content',
  'flights',
  'get_search_content',
  'mute_tool_search',
  'projects',
  'read_source',
  'site_read',
  'web_search',
  'workspace_read',
];

/**
 * Tools that act only inside the conversation with the owner: a question, a spoken reply, a private
 * note to him about one matter.
 *
 * They are the second kind of authority rather than a lower rank: asking the owner a question cannot
 * commit him to anything, so these never ask permission and are never recorded as an act.
 */
export const conversationTools: readonly string[] = ['ask_user', 'create_audio', 'proactive_issue'];

/**
 * Tools that change state on this machine and nothing outside it: what Mute remembers, the files it
 * can reach, the procedures it keeps, the notes on a project.
 *
 * A saved note is not a bank, so these do not ask. They are recorded, because writing a file is how
 * a mistake becomes permanent. Read against the code, none of them reaches an account: `files` refuses
 * hidden files, secrets, `Library` and `AppData`, and cannot write outside the home folder or the
 * drives the owner gave it, and `memory` and `skills` write only this product's own stores.
 */
export const localStateTools: readonly string[] = ['files', 'memory', 'project_memory', 'skills'];

/**
 * Catalog tools that no table names, so they resolve to the strict answer: `self_improve`,
 * `source_check` and `web_enable`. Their definitions are not in this checkout, so nothing here can
 * classify them from the code, and strict is both the safe reading and the visible one.
 */
export const unclassifiedTools: readonly string[] = ['self_improve', 'source_check', 'web_enable'];

/** Where each tool is declared, so a row names a tool that exists. */
export const toolSources: Readonly<Record<string, string>> = {
  apps: 'src/runtime/tools.ts',
  ask_user: 'src/runtime/tools.ts',
  browser: 'src/runtime/tools.ts',
  browser_run: 'src/runtime/tools.ts',
  code_graph: 'src/runtime/tools.ts',
  codemode: 'src/providers/pi/index.ts',
  computer: 'src/runtime/tools.ts',
  create_audio: 'src/runtime/tools.ts',
  delegate: 'src/runtime/tools.ts',
  delegate_code: 'src/runtime/tools.ts',
  delegate_land: 'src/runtime/tools.ts',
  fetch_content: 'src/runtime/index.ts',
  files: 'src/runtime/tools.ts',
  flights: 'src/runtime/tools.ts',
  get_search_content: 'src/runtime/index.ts',
  manage_apps: 'src/runtime/tools.ts',
  memory: 'src/runtime/tools.ts',
  mute: 'src/runtime/tools.ts',
  mute_tool_search: 'src/providers/pi/index.ts',
  pay: 'src/runtime/tools.ts',
  proactive_issue: 'src/runtime/tools.ts',
  project_memory: 'src/runtime/tools.ts',
  projects: 'src/runtime/tools.ts',
  react_to_message: 'src/runtime/tools.ts',
  read_source: 'src/runtime/tools.ts',
  self_improve: 'src/shared/tool-classification.ts',
  send_message: 'src/runtime/tools.ts',
  share_file: 'src/runtime/tools.ts',
  sign_in: 'src/runtime/tools.ts',
  site_read: 'src/runtime/tools.ts',
  skills: 'src/runtime/tools.ts',
  source_check: 'src/shared/tool-classification.ts',
  task: 'src/runtime/tools.ts',
  web_enable: 'src/shared/tool-classification.ts',
  web_search: 'src/runtime/index.ts',
  workspace_read: 'src/runtime/tools.ts',
};

/**
 * What one tool may do, in the three questions a caller actually has.
 *
 * `mayAct` is the whole answer for a caller that only needs to know whether to proceed; `mustAsk` is
 * the owner's gate; `mustRecord` is the ledger.
 */
export interface ToolAuthority {
  /** True when the tool may run without asking the owner. */
  mayAct: boolean;
  /** True when the owner is asked before it runs. */
  mustAsk: boolean;
  /** True when the act is written to the ledger. */
  mustRecord: boolean;
  /** The tables that claimed it, so a reader can see why. Empty for a tool nothing names. */
  tables: readonly string[];
}

export interface AuthorityTables {
  money: readonly string[];
  speaks: readonly string[];
  account: readonly string[];
  readOnly: readonly string[];
  conversation: readonly string[];
  localState: readonly string[];
}

const tables: AuthorityTables = {
  money: moneyTools,
  speaks: speaksForOwnerTools,
  account: accountChangeTools,
  readOnly: readOnlyTools,
  conversation: conversationTools,
  localState: localStateTools,
};

/**
 * The answer for one tool: the strictest of every table that names it, and the strictest answer of
 * all when none does.
 *
 * The strict tables decide `mustAsk`. A tool in any of them asks, whatever else claims it, which is
 * the precedence rule made executable: a tool that both reads and spends is a spending tool, and a
 * tool that both saves a note and spends money is a spending tool.
 */
export function authorityOf(tool: string, source: AuthorityTables = tables): ToolAuthority {
  const claimed: string[] = [];
  for (const [name, list] of Object.entries(source)) if (list.includes(tool)) claimed.push(name);
  const strict =
    claimed.includes('money') || claimed.includes('speaks') || claimed.includes('account');
  if (!claimed.length) return { mayAct: false, mustAsk: true, mustRecord: true, tables: [] };
  return {
    mayAct: !strict,
    mustAsk: strict,
    mustRecord: strict || claimed.includes('localState'),
    tables: claimed,
  };
}

/**
 * Whether the owner is asked, given what the action's own check decided and which tool is asking.
 *
 * One direction only, and that is the whole safety of the table: it can add a question and it can
 * never remove one. A tool the tables put on the strict side asks even when the action's own check
 * would have let it through, and an action that check already refused still asks whatever the tables
 * say. The worst case of a wrong table is therefore a question the owner did not need, which is the
 * failure this product can live with.
 *
 * A caller that does not name its tool keeps its own decision: the tables are per tool, and a tool
 * with both reads and writes is decided by its action-level check instead.
 */
export function needsOwner(decided: boolean, tool?: string): boolean {
  return decided || (tool ? authorityOf(tool).mustAsk : false);
}

/**
 * Catalog tools that no table names.
 *
 * Read from the tables rather than from the resolved answer: a tool that is genuinely in all three
 * strict tables resolves to the same shape as one that is in none, and only the tables can tell the
 * two apart.
 */
export function toolsWithoutAuthority(
  catalog: readonly string[] = Object.keys(toolClassifications),
  source: AuthorityTables = tables,
) {
  const named = new Set(Object.values(source).flat());
  return catalog.filter((tool) => !named.has(tool));
}

/**
 * Whether a tool may be started before the model has had its first turn.
 *
 * The fast path is the one place Mute acts before it has thought, so its permission is not a list of
 * its own: it is these tables, read here and nowhere else. A tool qualifies only when every table
 * that names it is the read-only table or the local-state table, which is the same verdict
 * `authorityOf` already gives, read rather than repeated. A second list would be a second place to
 * forget a tool, and the tables are the only thing that cannot drift from themselves.
 *
 * A tool in no table is refused, and so is every strict tool: money, speaking for the owner, and an
 * account change always wait for the model and the owner. So does a conversation tool, because the
 * rule names two tables and not four; widening it is the owner's decision, not a caller's.
 *
 * False is not a reason to run a narrower version of the act. A caller that gets false hands the
 * turn to the model.
 */
export function fastPathAllowed(tool: string, source: AuthorityTables = tables): boolean {
  const authority = authorityOf(tool, source);
  if (authority.mustAsk) return false;
  return (
    authority.tables.length > 0 &&
    authority.tables.every((name) => name === 'readOnly' || name === 'localState')
  );
}
