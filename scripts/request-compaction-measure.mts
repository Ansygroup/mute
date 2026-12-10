#!/usr/bin/env node
// Measures what the request guard sends for eleven fixed request bodies, before and after the
// Staged compaction. Measurement only; it changes no behaviour.
//
// The bodies are fixed by this file, so the same input is measured on both sides of the change:
//   Command: npx tsx scripts/request-compaction-measure.mts [before|after]
//   Run with `before` for the guard as it was and `after` for the guard with the stages wired.
//
// `before` reproduces the old decision, fitting only once a body is over the provider ceiling, so
// The two runs differ in the change and not in the ruler. The ruler is characters of the body
// Actually sent, and a refused body is reported as refused instead of being counted as a size.

import { fitRequest } from '../src/server/request-log.ts';

const LIMIT = 16_000;

const system = { role: 'system', content: 'S'.repeat(6_000) };
const tools = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a file from the workspace.',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
      pad: 'P'.repeat(2_300),
    },
  },
];

type Row = Record<string, unknown>;

function pair(index: number, resultSize: number): Row[] {
  return [
    {
      role: 'assistant',
      content: `working ${index}`,
      tool_calls: [
        {
          id: `call_${index}`,
          type: 'function',
          function: {
            name: 'read_file',
            arguments: JSON.stringify({ path: `/tmp/f${index}.txt` }),
          },
        },
      ],
    },
    {
      role: 'tool',
      tool_call_id: `call_${index}`,
      content: `result ${index} ` + 'R'.repeat(resultSize),
    },
  ];
}

/** Builds a body whose serialized length is exactly `target` characters. */
function build(
  target: number,
  options: { turns: number; bigResult: number; inlined?: number },
): string {
  const fixed: Row[] = [system];
  if (options.bigResult > 0) fixed.push(...pair(90, options.bigResult));
  const normal: Row[][] = [];
  for (let index = 0; index < options.turns; index += 1) normal.push(pair(index, 700));
  const newest: Row = { role: 'user', content: 'please summarise what you found' };
  if (options.inlined)
    newest.recentConversation = Array.from({ length: options.inlined }, (_, row) => ({
      role: row % 2 === 0 ? 'user' : 'assistant',
      text: `earlier ${row} ` + 'H'.repeat(700),
    }));
  const serialise = () =>
    JSON.stringify({ model: 'fixture', messages: [...fixed, ...normal.flat(), newest], tools });
  while (serialise().length > target && normal.length > 0) normal.pop();
  const base = serialise();
  const pad = target - base.length;
  if (pad < 0) throw new Error(`fixture base ${base.length} already over target ${target}`);
  newest.content = (newest.content as string) + 'F'.repeat(pad);
  const body = serialise();
  if (body.length !== target) throw new Error(`fixture ${body.length} != ${target}`);
  return body;
}

const cases: Array<{ name: string; body: string }> = [
  { name: '55pct-minimal', body: build(9_000, { turns: 0, bigResult: 0 }) },
  { name: '62pct-small', body: build(9_920, { turns: 1, bigResult: 0 }) },
  { name: '68pct-big-result', body: build(10_880, { turns: 2, bigResult: 1_400 }) },
  { name: '75pct-big-result', body: build(12_000, { turns: 3, bigResult: 2_400 }) },
  { name: '82pct-big-result', body: build(13_120, { turns: 3, bigResult: 3_400 }) },
  { name: '88pct-big-result', body: build(14_080, { turns: 4, bigResult: 3_600 }) },
  { name: '95pct-big-result', body: build(15_200, { turns: 4, bigResult: 4_700 }) },
  { name: '99pct-big-result', body: build(15_840, { turns: 5, bigResult: 4_600 }) },
  { name: '105pct-wall', body: build(16_800, { turns: 5, bigResult: 4_600 }) },
  { name: '120pct-wall', body: build(19_200, { turns: 6, bigResult: 7_000 }) },
  {
    name: 'inlined-history-143pct',
    body: build(22_939, { turns: 3, bigResult: 900, inlined: 14 }),
  },
];

type Result = { body: string; trimmed: boolean; refused: boolean; fits: boolean; dropped: number };

function before(body: string): Result {
  // What instrumentFetch does on main: fit only once the body is over the provider limit.
  if (body.length <= LIMIT) return { body, trimmed: false, refused: false, fits: true, dropped: 0 };
  const fitted = fitRequest(body, LIMIT);
  return {
    body: fitted.body,
    trimmed: fitted.trimmed,
    refused: fitted.refused,
    fits: fitted.fits,
    dropped: fitted.dropped,
  };
}

async function after(body: string): Promise<Result> {
  const mod = (await import('../src/server/request-log.ts')) as unknown as {
    compactRequest?: (body: string, limit?: number) => Result;
  };
  if (!mod.compactRequest) throw new Error('compactRequest is not exported yet');
  const fitted = mod.compactRequest(body, LIMIT);
  return {
    body: fitted.body,
    trimmed: fitted.trimmed,
    refused: fitted.refused,
    fits: fitted.fits,
    dropped: fitted.dropped,
  };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

const mode = process.argv[2] === 'after' ? 'after' : 'before';
const rows: Array<{
  name: string;
  raw: number;
  sent: number | null;
  trimmed: boolean;
  refused: boolean;
  ms: number;
}> = [];
for (const item of cases) {
  const started = performance.now();
  const result = mode === 'after' ? await after(item.body) : before(item.body);
  const ms = performance.now() - started;
  rows.push({
    name: item.name,
    raw: item.body.length,
    sent: result.refused ? null : result.body.length,
    trimmed: result.trimmed,
    refused: result.refused,
    ms,
  });
}

const sent = rows.filter((row) => row.sent !== null).map((row) => row.sent as number);
const times = rows.map((row) => row.ms);
console.log(`mode=${mode} limit=${LIMIT} cases=${rows.length}`);
for (const row of rows)
  console.log(
    `${row.name.padEnd(22)} raw=${String(row.raw).padStart(6)} sent=${String(row.sent ?? 'refused').padStart(7)} share=${row.sent === null ? '  -  ' : (row.sent / LIMIT).toFixed(3)} trimmed=${row.trimmed ? 'yes' : 'no '} ms=${row.ms.toFixed(2)}`,
  );
console.log(
  `sent p50=${percentile(sent, 50)} p95=${percentile(sent, 95)} p100=${percentile(sent, 100)} refusals=${rows.filter((row) => row.refused).length} trimmed=${rows.filter((row) => row.trimmed).length} band60to100-p100=${percentile(
    rows
      .filter((row) => row.raw > 9_600 && row.raw <= LIMIT && row.sent !== null)
      .map((row) => row.sent as number),
    100,
  )}`,
);
console.log(
  `time p50=${percentile(times, 50).toFixed(2)}ms p100=${percentile(times, 100).toFixed(2)}ms`,
);
