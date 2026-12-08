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
  skills: flags({}),
  send_message: flags({}),
  read_source: flags({ delimited: true }),
  proactive_issue: flags({ delimited: true }),
  delegate: flags({ delimited: true }),
  delegate_code: flags({}),
  delegate_land: flags({}),
  ask_user: flags({}),
  react_to_message: flags({}),
  browser: flags({ network: true, delimited: true, browser: true }),
  browser_run: flags({ network: true, delimited: true, browser: true }),
  sign_in: flags({ network: true, delimited: true, browser: true }),
  pay: flags({ browser: true }),
  apps: flags({ network: true, delimited: true }),
  files: flags({ delimited: true }),
  workspace_read: flags({}),
  projects: flags({}),
  computer: flags({ network: true, delimited: true }),
  manage_apps: flags({}),
  memory: flags({}),
  mute: flags({}),
  task: flags({}),
  share_file: flags({}),
  create_audio: flags({}),
  self_improve: flags({}),
  project_memory: flags({}),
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
