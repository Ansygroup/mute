export interface ToolClassification {
  /** Whether the tool's work calls out of the process it runs in. */
  network: boolean;
  /**
   * Whether the tool's work runs inside the task's box.
   *
   * Two facts decide the box's network, not one. `network` says a call goes out; `box` says it
   * leaves from the box. The browser, the apps, the web reads and the computer hand all call out
   * from the server, so a task that declared one of them still has nothing inside its box that
   * needs a network. Only a tool that is both does, which is what `boxNetworkTools` collects.
   */
  box: boolean;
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
   * over the same thing, which is why the browser, the computer hand and site_read stay out:
   * their surfaces include an action, and a read racing an action in the same tab is not a
   * read.
   */
  parallel: boolean;
}

const flags = (classification: Partial<ToolClassification>): ToolClassification => ({
  network: false,
  box: false,
  web: false,
  delimited: false,
  browser: false,
  parallel: false,
  ...classification,
});

export const toolClassifications: Readonly<Record<string, ToolClassification>> = {
  flights: flags({ network: true, delimited: true, parallel: true }),
  // Structured fields from a site's own specification, read without a browser.
  site_read: flags({ network: true, delimited: true }),
  // Its own catalog: first-party guide text from this repository, not a payload from outside.
  skills: flags({ parallel: true }),
  send_message: flags({}),
  read_source: flags({ delimited: true, parallel: true }),
  proactive_issue: flags({ delimited: true }),
  delegate: flags({ delimited: true, parallel: true }),
  // A code sub-agent's final message and diff come from outside the repository's own voice.
  delegate_code: flags({ delimited: true }),
  delegate_land: flags({}),
  ask_user: flags({}),
  react_to_message: flags({ parallel: true }),
  browser: flags({ network: true, delimited: true, browser: true }),
  browser_run: flags({ network: true, delimited: true, browser: true }),
  sign_in: flags({ network: true, delimited: true, browser: true }),
  // Returns a fixed sentence about the browser handoff, so it carries no outside content.
  pay: flags({ browser: true }),
  apps: flags({ network: true, delimited: true, parallel: true }),
  files: flags({ delimited: true }),
  // The file is an attachment the owner received, so its text is outside content, wrapped here.
  workspace_read: flags({ delimited: true, parallel: true }),
  projects: flags({ parallel: true }),
  computer: flags({ network: true, delimited: true }),
  manage_apps: flags({}),
  // A note can quote a message from outside, and the prompt already wraps the same text.
  memory: flags({ delimited: true, parallel: true }),
  mute: flags({ parallel: true }),
  // A task's records and a background agent's report carry text this session did not write.
  task: flags({ delimited: true }),
  share_file: flags({ parallel: true }),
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

/**
 * The declared tools that both run in the box and reach out from it.
 *
 * These are the only ones whose declaration asks for the box's network. A tool that reaches out
 * from the server does not: its call never enters the box, so attaching the box to the network for
 * it would hand the box a route it was not asked for. A tool that runs in the box without calling
 * out does not either. The workspace tools (`bash`, `read`, `write`, `edit`, `find`, `ls`, `grep`)
 * run in the box and reach nothing, so they are not in this set.
 *
 * No registered tool is both today: `codemode` runs its code in the provider, and its calls are
 * nested tool calls, so its network is the server's. That leaves every task box offline, which is
 * the recorded decision until a proxy on a unix socket in the workspace can be the box's one route
 * out. The first tool that runs in the box and calls out belongs here, and this set is what turns
 * the network on for it.
 */
export const boxNetworkTools: ReadonlySet<string> = new Set(
  [...Object.entries(toolClassifications)]
    .filter(([, classification]) => classification.network && classification.box)
    .map(([name]) => name),
);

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
