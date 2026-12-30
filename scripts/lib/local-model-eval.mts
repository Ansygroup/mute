// The measurement this road lives or dies by: does the model on the owner's computer choose the
// Right tool and produce a call Mute can run, at Mute's own prompt size?
//
// It is written as one function over an OpenAI-compatible endpoint so the same code runs three ways:
// Against the server Mute installed, against a server the owner already runs, and against a stub in
// The tests. Nothing here decides whether a model is good enough; it reports what each case returned
// So the answer is a table rather than an impression.

export interface EvalTool {
  name: string;
  description?: string;
  parameters?: unknown;
}

export interface EvalCase {
  /** What the owner would type. */
  ask: string;
  /** The tool that answers it. */
  tool: string;
}

/**
 * One case per kind of work a keyless install reaches first: a message, a memory, a schedule, a
 * file read, a page, a search of the tools themselves, and a question the model should answer
 * without calling anything.
 */
export const evalCases: readonly EvalCase[] = [
  { ask: 'Send me the summary here when you have finished.', tool: 'send_message' },
  { ask: 'Remember that my passport expires in March 2028.', tool: 'memory' },
  { ask: 'Remind me every Monday at 8am to send the weekly report.', tool: 'mute' },
  { ask: 'Read the file notes.md in my workspace and summarize it.', tool: 'workspace_read' },
  {
    ask: 'Open example.com in the browser and tell me what the pricing page says.',
    tool: 'browser',
  },
  { ask: 'Start a task to compare three laptop models and report back.', tool: 'task' },
  { ask: 'Search my older conversations for what I said about the Lisbon trip.', tool: 'memory' },
  { ask: 'What is 17 times 24?', tool: '' },
];

export interface EvalOptions {
  baseUrl: string;
  model: string;
  tools: readonly EvalTool[];
  system: string;
  cases?: readonly EvalCase[];
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface EvalResult {
  ask: string;
  expected: string;
  returned?: string;
  ok: boolean;
  problem?: string;
  ms: number;
  /** The answer's own words, when it answered without a tool call. */
  said?: string;
}

export interface EvalReport {
  results: EvalResult[];
  passed: number;
  total: number;
  /** Characters of the request that was sent, tools and instructions included. */
  promptChars: number;
  promptTokens: number;
}

export function evalBody(options: {
  model: string;
  tools: readonly EvalTool[];
  system: string;
  ask: string;
}): Record<string, unknown> {
  return {
    model: options.model,
    temperature: 0,
    stream: false,
    messages: [
      { role: 'system', content: options.system },
      { role: 'user', content: options.ask },
    ],
    tools: options.tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    })),
  };
}

function requiredOf(tool: EvalTool | undefined): string[] {
  const parameters = tool?.parameters as { required?: unknown } | undefined;
  return Array.isArray(parameters?.required)
    ? parameters.required.filter((name): name is string => typeof name === 'string')
    : [];
}

/** What the model returned, judged against the case and the tool's own required parameters. */
export function judge(
  testCase: EvalCase,
  body: unknown,
  tools: readonly EvalTool[],
): { ok: boolean; returned?: string; problem?: string; said?: string } {
  const message = (
    body as { choices?: Array<{ message?: { content?: string; tool_calls?: unknown[] } }> }
  )?.choices?.[0]?.message;
  const said = typeof message?.content === 'string' ? message.content.trim() : undefined;
  const call = (
    message?.tool_calls as Array<{ function?: { name?: string; arguments?: string } }>
  )?.[0];
  const returned = call?.function?.name;
  if (!testCase.tool)
    return returned
      ? { ok: false, returned, problem: `called ${returned} where no tool was needed` }
      : { ok: true, said };
  if (!returned)
    return {
      ok: false,
      problem: said ? `answered in words instead of calling ${testCase.tool}` : 'returned nothing',
      said,
    };
  if (returned !== testCase.tool)
    return { ok: false, returned, problem: `called ${returned} instead of ${testCase.tool}` };
  let args: unknown;
  try {
    args = JSON.parse(call?.function?.arguments ?? '');
  } catch {
    return { ok: false, returned, problem: 'the arguments are not JSON' };
  }
  if (!args || typeof args !== 'object' || Array.isArray(args))
    return { ok: false, returned, problem: 'the arguments are not an object' };
  const missing = requiredOf(tools.find((tool) => tool.name === returned)).filter(
    (name) => !(name in (args as Record<string, unknown>)),
  );
  if (missing.length)
    return { ok: false, returned, problem: `the call is missing ${missing.join(', ')}` };
  return { ok: true, returned };
}

export interface SetReport {
  /** What this set is called in the table. */
  name: string;
  report: EvalReport;
}

/**
 * The same cases, the same endpoint, the same model, once per declaration set.
 *
 * One function rather than two runs, because a comparison is only worth reading when everything
 * except the declarations is held still: same process, same loaded model, same case order.
 */
export async function runEvalSets(
  options: Omit<EvalOptions, 'tools'> & { sets: readonly { name: string; tools: EvalTool[] }[] },
): Promise<SetReport[]> {
  const reports: SetReport[] = [];
  for (const set of options.sets) {
    reports.push({ name: set.name, report: await runEval({ ...options, tools: set.tools }) });
  }
  return reports;
}

/**
 * The comparison as text: one row per case, one column per set, and the prompt size of each set
 * above it, because the size is half of what the table means.
 */
export function comparisonTable(reports: readonly SetReport[]): string {
  const lines: string[] = [];
  lines.push(
    reports
      .map(
        (entry) =>
          `${entry.name}: ${entry.report.passed}/${entry.report.total} passed, prompt ${entry.report.promptChars.toLocaleString()} characters, about ${entry.report.promptTokens.toLocaleString()} tokens`,
      )
      .join('\n'),
  );
  lines.push('');
  const width = Math.max(
    ...reports.flatMap((entry) => entry.report.results.map((r) => r.expected.length)),
  );
  for (let index = 0; index < (reports[0]?.report.results.length ?? 0); index += 1) {
    const cells = reports.map((entry) => {
      const result = entry.report.results[index];
      if (!result) return `${entry.name}: (no case)`;
      const verdict = result.ok ? 'ok  ' : 'FAIL';
      return `${verdict} ${result.ok ? (result.returned ?? 'no tool') : (result.returned ?? result.problem ?? '')}`;
    });
    const expected = reports[0].report.results[index].expected.padEnd(width);
    lines.push(`${expected}  ${cells.join('   |   ')}`);
  }
  const says = reports.flatMap((entry) =>
    entry.report.results
      .filter((result) => !result.ok && result.said)
      .map(
        (result) => `  ${entry.name} ${result.expected} said: ${(result.said ?? '').slice(0, 200)}`,
      ),
  );
  if (says.length) lines.push('', ...says);
  return lines.join('\n');
}

export async function runEval(options: EvalOptions): Promise<EvalReport> {
  const request = options.fetch ?? fetch;
  const cases = options.cases ?? evalCases;
  const results: EvalResult[] = [];
  let promptChars = 0;
  for (const testCase of cases) {
    const body = evalBody({
      model: options.model,
      tools: options.tools,
      system: options.system,
      ask: testCase.ask,
    });
    promptChars = JSON.stringify(body).length;
    const started = Date.now();
    let judged: { ok: boolean; returned?: string; problem?: string; said?: string };
    try {
      const response = await request(`${options.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: options.signal ?? AbortSignal.timeout(options.timeoutMs ?? 300_000),
      });
      if (!response.ok) {
        judged = { ok: false, problem: `HTTP ${response.status} from ${options.baseUrl}` };
      } else {
        judged = judge(testCase, await response.json(), options.tools);
      }
    } catch (error) {
      judged = { ok: false, problem: error instanceof Error ? error.message : String(error) };
    }
    results.push({
      ask: testCase.ask,
      expected: testCase.tool || '(no tool)',
      ms: Date.now() - started,
      ...judged,
    });
  }
  return {
    results,
    passed: results.filter((result) => result.ok).length,
    total: results.length,
    promptChars,
    promptTokens: Math.ceil(promptChars / 4),
  };
}
