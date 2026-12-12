export interface ToolClassification {
  network: boolean;
  web: boolean;
  delimited: boolean;
  browser: boolean;
}

const flags = (classification: Partial<ToolClassification>): ToolClassification => ({
  network: false,
  web: false,
  delimited: false,
  browser: false,
  ...classification,
});

export const toolClassifications: Readonly<Record<string, ToolClassification>> = {
  flights: flags({ network: true, delimited: true }),
  // Structured fields from a site's own specification, read without a browser.
  site_read: flags({ network: true, delimited: true }),
  // Its own catalog: first-party guide text from this repository, not a payload from outside.
  skills: flags({}),
  send_message: flags({}),
  read_source: flags({ delimited: true }),
  proactive_issue: flags({ delimited: true }),
  delegate: flags({ delimited: true }),
  // A code sub-agent's final message and diff come from outside the repository's own voice.
  delegate_code: flags({ delimited: true }),
  delegate_land: flags({}),
  ask_user: flags({}),
  react_to_message: flags({}),
  browser: flags({ network: true, delimited: true, browser: true }),
  browser_run: flags({ network: true, delimited: true, browser: true }),
  sign_in: flags({ network: true, delimited: true, browser: true }),
  // Returns a fixed sentence about the browser handoff, so it carries no outside content.
  pay: flags({ browser: true }),
  apps: flags({ network: true, delimited: true }),
  files: flags({ delimited: true }),
  // The file is an attachment the owner received, so its text is outside content, wrapped here.
  workspace_read: flags({ delimited: true }),
  projects: flags({}),
  computer: flags({ network: true, delimited: true }),
  manage_apps: flags({}),
  // A note can quote a message from outside, and the prompt already wraps the same text.
  memory: flags({ delimited: true }),
  mute: flags({}),
  // A task's records and a background agent's report carry text this session did not write.
  task: flags({ delimited: true }),
  share_file: flags({}),
  create_audio: flags({}),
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
