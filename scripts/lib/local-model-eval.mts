// The measurement this road lives or dies by: does the model on the owner's computer choose the
// Right tool and produce a call Mute can run, at Mute's own prompt size?
//
// It is written as one function over an OpenAI-compatible endpoint so the same code runs three ways:
// Against the server Mute installed, against a server the owner already runs, and against a stub in
// The tests. Nothing here decides whether a model is good enough; it reports what each case returned
// So the answer is a table rather than an impression.
//
// A set can hide part of the catalogue behind `mute_tool_search`, which is what the product does
// when a request cannot afford every declaration. When it does, a case may take two turns: the
// model searches, the search result is handed back as a tool message, and the tool it asked for is
// declared on the next request. The table reports that as `searched`, with the turns it cost,
// separately from a call it made on the first turn - a pass that cost an extra round trip is a
// different answer from a pass that did not, and counting them together hides the difference.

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

/** The name the product uses for the tool that loads a tool the request did not declare. */
export const searchToolName = 'mute_tool_search';

/**
 * The line the product adds to its system prompt when tools are deferred.
 *
 * `src/providers/pi/index.ts` appends exactly this as a tool guideline whenever a turn has deferred
 * tools, and it is part of the prompt a keyless turn would really send: a set that hides tools and
 * does not say so is not the product's prompt, it is a harder one. It is added only to the sets
 * that hide something, which is what the product does.
 */
export const deferredGuideline = '\n\nTool guidelines:\n- Use mute_tool_search to load deferred tools.';

/**
 * The declaration of the search tool itself, in the words the product uses for it.
 *
 * A set that hides tools declares this one instead, so the search is always reachable. Its text is
 * part of what the model reads, so it is written to say what the search is for and when to use it
 * rather than what it returns.
 */
export const searchTool: EvalTool = {
  name: searchToolName,
  description:
    'Load a tool that is not declared on this request. Give it the words for what the owner wants to do and it returns the tools that do it; then call the tool it returned. Use it before saying something cannot be done.',
  parameters: {
    type: 'object',
    properties: { query: { type: 'string' } },
    required: ['query'],
  },
};

export interface EvalOptions {
  baseUrl: string;
  model: string;
  tools: readonly EvalTool[];
  system: string;
  cases?: readonly EvalCase[];
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Tools this set does not declare: reachable only through the search call. */
  behind?: readonly EvalTool[];
  /** How many searches one case may take before it is judged on what it has. */
  searchesAllowed?: number;
}

/** How a case got to its answer, which is half of what a tool-count table means. */
export type EvalRoute = 'direct' | 'searched' | 'none';

export interface EvalResult {
  ask: string;
  expected: string;
  returned?: string;
  ok: boolean;
  problem?: string;
  ms: number;
  /** Requests this case cost: one for a direct call, two when it searched first. */
  turns: number;
  route: EvalRoute;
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

type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      tool_calls: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export function evalBody(options: {
  model: string;
  tools: readonly EvalTool[];
  system: string;
  ask: string;
  messages?: readonly ChatMessage[];
}): Record<string, unknown> {
  return {
    model: options.model,
    temperature: 0,
    stream: false,
    messages: options.messages ?? [
      { role: 'system', content: options.system },
      { role: 'user', content: options.ask },
    ],
    tools: options.tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    })),
  };
}

/** Words that carry no capability, so a search on them must not decide which tool comes back. */
const searchStopWords = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'you',
  'your',
  'from',
  'what',
  'when',
  'into',
  'about',
  'them',
  'they',
  'there',
  'here',
  'have',
  'has',
  'are',
  'was',
  'were',
  'will',
  'would',
  'can',
  'could',
  'should',
  'one',
  'two',
  'out',
  'use',
  'using',
  'its',
  'it',
  'my',
  'me',
  'to',
  'in',
  'on',
  'of',
  'a',
  'an',
  'is',
  'i',
  'some',
  'something',
  'anything',
]);

/**
 * What the search returns for a query: the tools whose name or description carries the words.
 *
 * A name match outranks a description match, because the words a person uses for an act are more
 * often in the tool's own name than in its prose. This is the stand-in the eval can run without a
 * session: the product's own search reads the same declarations plus the guidance behind them.
 */
export function searchCatalogue(
  query: string,
  catalogue: readonly EvalTool[],
  limit = 5,
): EvalTool[] {
  const words = [...new Set(query.toLowerCase().split(/[^a-z0-9_]+/))]
    .filter((word) => word.length >= 3 && !searchStopWords.has(word));
  if (!words.length) return [];
  const scored = catalogue.map((tool) => {
    const name = tool.name.toLowerCase();
    const text = `${name} ${tool.description ?? ''}`.toLowerCase();
    let score = 0;
    for (const word of words) {
      if (name === word) score += 6;
      else if (name.includes(word)) score += 4;
      if (text.includes(word)) score += 2;
    }
    return { tool, score };
  });
  return scored
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.tool.name.localeCompare(right.tool.name))
    .slice(0, limit)
    .map((entry) => entry.tool);
}

/** What the model is told it got back: the names it may now call, and what each one is for. */
export function searchResultText(found: readonly EvalTool[]): string {
  if (!found.length) return 'No tool matched those words.';
  return [
    `Loaded: ${found.map((tool) => tool.name).join(', ')}.`,
    ...found.map((tool) => `${tool.name}: ${tool.description ?? ''}`),
  ].join('\n');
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
  options: Omit<EvalOptions, 'tools'> & {
    sets: readonly { name: string; tools: EvalTool[]; behind?: EvalTool[] }[];
  },
): Promise<SetReport[]> {
  const reports: SetReport[] = [];
  for (const set of options.sets) {
    reports.push({
      name: set.name,
      report: await runEval({ ...options, tools: set.tools, behind: set.behind ?? [] }),
    });
  }
  return reports;
}

/** How one case's verdict reads in a table cell: the verdict, the route and what it cost. */
export function routeLabel(result: EvalResult): string {
  const cost = `${result.turns} turn${result.turns === 1 ? '' : 's'}`;
  if (result.ok) return `${result.route}, ${cost}`;
  return result.problem ?? 'failed';
}

/**
 * The comparison as text: one row per case, one column per set, and the prompt size of each set
 * above it, because the size is half of what the table means.
 *
 * No set is summarized into one number anywhere: every count here sits beside the per-case list it
 * came from, because a table whose headline is "5 of 8" is a table that hides which five.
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
      return `${verdict} ${routeLabel(result)}`;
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
  const behind = options.behind ?? [];
  const searchesAllowed = options.searchesAllowed ?? 2;
  // A set that hides tools is told to use the search, in the words the product uses, so the table
  // measures the shape as it would ship rather than a stricter version of it.
  const system = behind.length ? `${options.system}${deferredGuideline}` : options.system;
  const results: EvalResult[] = [];
  let promptChars = 0;
  for (const testCase of cases) {
    const started = Date.now();
    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: testCase.ask },
    ];
    const declared: EvalTool[] = [...options.tools];
    let turns = 0;
    let searched = 0;
    let judged: { ok: boolean; returned?: string; problem?: string; said?: string } = {
      ok: false,
      problem: 'the case ended without an answer',
    };
    for (;;) {
      turns += 1;
      const body = evalBody({
        model: options.model,
        tools: declared,
        system,
        ask: testCase.ask,
        messages,
      });
      // The size a table prints is the request a case starts from, not the one a search grew it
      // into: that first request is the number the sets are being compared on.
      if (turns === 1) promptChars = JSON.stringify(body).length;
      let answer: unknown;
      try {
        const response = await request(`${options.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: options.signal ?? AbortSignal.timeout(options.timeoutMs ?? 300_000),
        });
        if (!response.ok) {
          judged = { ok: false, problem: `HTTP ${response.status} from ${options.baseUrl}` };
          break;
        }
        answer = await response.json();
      } catch (error) {
        judged = { ok: false, problem: error instanceof Error ? error.message : String(error) };
        break;
      }
      const message = (
        answer as {
          choices?: Array<{
            message?: {
              content?: string;
              tool_calls?: Array<{
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
        }
      )?.choices?.[0]?.message;
      const call = message?.tool_calls?.[0];
      // A search is not an answer: it is a request for the tool that answers. It is only followed
      // when this set actually hides something, so a set that declares everything never pays for
      // a turn it did not need.
      if (call?.function?.name === searchToolName && behind.length && searched < searchesAllowed) {
        searched += 1;
        const raw = call.function.arguments ?? '{}';
        let query = '';
        try {
          const parsed = JSON.parse(raw) as { query?: unknown };
          query = typeof parsed.query === 'string' ? parsed.query : '';
        } catch {
          query = raw;
        }
        const found = searchCatalogue(query, behind);
        for (const tool of found)
          if (!declared.some((entry) => entry.name === tool.name)) declared.push(tool);
        messages.push({
          role: 'assistant',
          content: typeof message?.content === 'string' ? message.content : '',
          tool_calls: [
            {
              id: call.id ?? `call_${searched}`,
              type: 'function',
              function: { name: searchToolName, arguments: raw },
            },
          ],
        });
        messages.push({
          role: 'tool',
          tool_call_id: call.id ?? `call_${searched}`,
          content: searchResultText(found),
        });
        continue;
      }
      judged = judge(testCase, answer, declared);
      break;
    }
    results.push({
      ask: testCase.ask,
      expected: testCase.tool || '(no tool)',
      ms: Date.now() - started,
      turns,
      route: searched ? 'searched' : judged.returned ? 'direct' : 'none',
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
