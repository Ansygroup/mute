export interface ToolClassification {
  network: boolean;
  web: boolean;
  delimited: boolean;
  browser: boolean;
  /**
   * Whether several calls to this tool in one assistant message may run at the same time.
   *
   * The agent loop runs a batch concurrently only when every call in it is parallel: one
   * sequential call makes the whole batch sequential (pi-agent-core 1.8.0, agent-loop.js,
   * `hasSequentialToolCall`). So this flag is what decides whether three independent reads cost
   * one wait or three, and it belongs beside the other facts about a tool's surface.
   *
   * Parallel does not weaken a check: the autonomy gate runs inside each call's own execute
   * (src/runtime/index.ts, `guard`), so a batch cannot carry a commit past a check it would
   * have met on its own. What it does require is that two calls running at once cannot fight
   * over the same thing, which is why the browser and the computer hand stay out: their
   * surfaces include an action, and a read racing an action in the same tab is not a read.
   *
   * `site_read` was in that sentence and did not belong in it. Its tool description refuses any
   * operation that writes and carries no session or cookie, and the read set it is built from
   * (src/shared/api-anything-read-set.json) declares 314 GET and 9 POST operations, every one a
   * read - the POSTs are searches that use POST as transport. The runtime's own set in
   * `src/runtime/parallel-tools.ts` has always included it, so the entry now states what the code
   * already did rather than lending it the browser's reason.
   */
  parallel: boolean;
  /**
   * What this tool can do outside Mute's own workspace and record.
   *
   * The floor under the autonomy map: `unattended` requires `none`, whatever a tool is called. It
   * does not derive the whole map, and should not try - `flights` is unattended and `web_search` is
   * the owner's although both only reach the network, because the map carries exposure as well as
   * effect. `pay` and `sign_in` are the two the map keeps `never`, and their values here have to
   * agree with that pair so the two declarations cannot drift apart.
   */
  sideEffect: 'none' | 'reaches' | 'spends' | 'changes';
}

const flags = (classification: Partial<ToolClassification>): ToolClassification => ({
  network: false,
  web: false,
  delimited: false,
  browser: false,
  parallel: false,
  sideEffect: 'none',
  ...classification,
});

export const toolClassifications: Readonly<Record<string, ToolClassification>> = {
  flights: flags({ network: true, delimited: true, parallel: true }),
  // Structured fields from a site's own specification, read without a browser. Read-only, with no
  // session: `sideEffect` is stated rather than inherited so the value sits beside the reason.
  site_read: flags({ network: true, delimited: true, parallel: true, sideEffect: 'none' }),
  // Its own catalog: first-party guide text from this repository, not a payload from outside.
  skills: flags({ parallel: true }),
  send_message: flags({ sideEffect: 'reaches' }),
  read_source: flags({ delimited: true, parallel: true }),
  proactive_issue: flags({ delimited: true }),
  delegate: flags({ delimited: true, parallel: true }),
  // Each part is a subagent's own answer, so the whole result is outside text; the parts of one
  // plan run at the same time by design, which is what the parallel flag says here.
  parts: flags({ delimited: true, parallel: true }),
  // A code sub-agent's final message and diff come from outside the repository's own voice.
  delegate_code: flags({ delimited: true }),
  delegate_land: flags({ sideEffect: 'reaches' }),
  ask_user: flags({ sideEffect: 'reaches' }),
  react_to_message: flags({ sideEffect: 'reaches', parallel: true }),
  // It carries the owner's signed-in sessions, so a step there can send, buy or change an account.
  // `none` on this one would be the most wrong value in the file.
  browser: flags({ sideEffect: 'changes', network: true, delimited: true, browser: true }),
  // Same surface, many steps in one call: it can reach what `browser` reaches and more of it.
  browser_run: flags({ sideEffect: 'changes', network: true, delimited: true, browser: true }),
  sign_in: flags({ sideEffect: 'changes', network: true, delimited: true, browser: true }),
  // Returns a fixed sentence about the browser handoff, so it carries no outside content.
  pay: flags({ sideEffect: 'spends', browser: true }),
  apps: flags({ network: true, delimited: true, parallel: true }),
  files: flags({ sideEffect: 'changes', delimited: true }),
  // The file is an attachment the owner received, so its text is outside content, wrapped here.
  workspace_read: flags({ delimited: true, parallel: true }),
  projects: flags({ parallel: true }),
  computer: flags({ sideEffect: 'changes', network: true, delimited: true }),
  manage_apps: flags({ sideEffect: 'changes' }),
  // A note can quote a message from outside, and the prompt already wraps the same text.
  memory: flags({ delimited: true, parallel: true }),
  // Mute's own settings are the owner's: schedules, limits, models, notification rules and the
  // bug report all change what he sees, so a background turn may not rewrite them with nobody
  // watching. Nothing leaves the turn, which is why this is `changes` and not `reaches`.
  mute: flags({ sideEffect: 'changes', parallel: true }),
  // A task's records and a background agent's report carry text this session did not write.
  task: flags({ delimited: true }),
  share_file: flags({ sideEffect: 'reaches', parallel: true }),
  create_audio: flags({ parallel: true }),
  self_improve: flags({}),
  project_memory: flags({}),
  // It wraps its own result in the block before returning, so marking it here would double it.
  code_graph: flags({}),
  web_enable: flags({}),
  web_search: flags({ network: true, web: true, delimited: true }),
  fetch_content: flags({ network: true, web: true, delimited: true }),
  get_search_content: flags({ network: true, web: true, delimited: true }),
  source_check: flags({ network: true, delimited: true }),
  mute_tool_search: flags({}),
  codemode: flags({ network: true, delimited: true }),
};

export function classificationFor(name: string): ToolClassification | undefined {
  return toolClassifications[name];
}

const classified = (flag: keyof ToolClassification): ReadonlySet<string> =>
  new Set(
    Object.entries(toolClassifications)
      .filter(([, classification]) => classification[flag])
      .map(([name]) => name),
  );

export const networkTools: ReadonlySet<string> = classified('network');
export const webTools: ReadonlySet<string> = classified('web');
export const delimitedTools: ReadonlySet<string> = classified('delimited');
export const browserTools: ReadonlySet<string> = classified('browser');
export const parallelTools: ReadonlySet<string> = classified('parallel');

// A task's tool list is the only thing that decides what it can call, so a name in it that matches
// no tool leaves the task with its reporting tools alone and no network, and nothing says why.
const mcpEntry = /^mcp__[a-z\d]+(?:_[a-z\d]+)*(?:__[a-z\d]+(?:_[a-z\d]+)*)?$/;
// The old product name, still declared by skill files that predate the rename.
const legacyToolNames = new Set(['nod']);

/**
 * The workspace tools every session has from the coding agent: a shell, reads, writes and edits.
 * A task names them in its tool list like any other tool, so they belong in the set it may declare.
 */
export const workspaceToolNames: ReadonlySet<string> = new Set([
  'read',
  'write',
  'edit',
  'bash',
  'find',
  'ls',
  'grep',
]);

const normalizeToolName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z\d]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** Declared names that match no tool, an MCP server namespace, or a name the agent can call. */
export function unknownDeclaredTools(names: readonly string[]): string[] {
  return names.filter(
    (name) =>
      !(name in toolClassifications) &&
      !workspaceToolNames.has(name) &&
      !legacyToolNames.has(name) &&
      !mcpEntry.test(name),
  );
}

/** The declared tools a misspelled name was most likely meant to be, nearest spelling first. */
export function nearestToolNames(name: string, limit = 3): string[] {
  const wanted = normalizeToolName(name);
  if (!wanted) return [];
  const known = [...Object.keys(toolClassifications), ...workspaceToolNames];
  const exact = known.filter((knownName) => normalizeToolName(knownName) === wanted);
  if (exact.length) return exact.slice(0, limit);
  return known
    .filter((knownName) => {
      const candidate = normalizeToolName(knownName);
      return candidate.startsWith(wanted) || wanted.startsWith(candidate);
    })
    .slice(0, limit);
}
