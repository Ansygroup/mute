#!/usr/bin/env node
// What a long attachment costs the request, with and without workspace_read.
//
// Measurement only; it changes no behavior. Ten requests from
// Evals/token-baseline/attachment-requests.json, each asking about one section of a long note,
// Measured in the two shapes a real note has:
//
//   Before: the note carried into the request whole, which was the only way to answer
//   After:  the workspace_read result, plus the named section when the excerpt left the
//           Section the answer needs out of what it sent
//
// Ruler: estimateTokens, the counter the provider holds a tool result to, plus chars/4 as the
// Documented estimate. The same ruler runs on both sides, so the delta is honest.
//
// Usage: pnpm exec tsx scripts/attachment-read-measure.ts [--json out.json]

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { estimateTokens } from '@earendil-works/pi-coding-agent';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';

const CHARS_PER_TOKEN = 4;
const minimumReduction = 0.4;

type Section = { heading: string; body: string[]; filler: string };
export type Fixture = {
  document: { title: string; intro: string[]; sectionChars: number; sections: Section[] };
  requests: Array<{ id: string; request: string; section: string }>;
};

const fixture = JSON.parse(
  readFileSync(
    new URL('../evals/token-baseline/attachment-requests.json', import.meta.url),
    'utf8',
  ),
) as Fixture;

const estimate = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

function counted(text: string) {
  return estimateTokens({
    role: 'toolResult',
    toolCallId: '',
    toolName: 'read',
    content: [{ type: 'text', text }],
    isError: false,
    timestamp: 0,
  } as never);
}

/** The note the fixture describes, with each section padded to the size a real section is. */
export function buildDocument(source: Fixture = fixture, sectionChars?: number) {
  const { title, intro, sections } = source.document;
  const target = sectionChars ?? source.document.sectionChars;
  const blocks = [title ? `# ${title}` : '', intro.join('\n')];
  for (const section of sections) {
    const lines = [...section.body];
    let index = 1;
    while (lines.join('\n').length < target) {
      lines.push(section.filler.replace('{n}', String(index)));
      index += 1;
    }
    blocks.push(`## ${section.heading}\n\n${lines.join('\n')}`);
  }
  return blocks.filter(Boolean).join('\n\n');
}

function turnFor(document: string, prompt: string): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt,
    workspacePath: '/workspace/thread',
    attachments: [],
    readWorkspaceFile: async () => new TextEncoder().encode(document),
  } as unknown as RuntimeContext;
  return {
    context,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async () => ({ delivered: true, presentation: 'none' as const }),
    pause: async () => true,
    confirm: async (result: unknown) => result,
    visited: () => {},
  } as unknown as Turn;
}

type Tokens = { estimate: number; counted: number };

export type Row = {
  id: string;
  section: string;
  excerptCharacters: number;
  sectionsSent: string[];
  sectionsOmitted: string[];
  secondRead: boolean;
  before: Tokens;
  after: Tokens;
  reduction: { estimate: number; counted: number };
  cited: boolean;
};

export type Shape = {
  name: string;
  sectionChars: number;
  document: { characters: number; sections: number; tokens: Tokens };
  rows: Row[];
  totals: { requests: number; before: Tokens; after: Tokens };
  reduction: { estimate: number; counted: number };
  citations: { ok: number; total: number };
};

export type Report = {
  ruler: string;
  minimumReduction: number;
  shapes: Shape[];
  gate: { minimumReduction: number; pass: boolean };
};

export async function measureShape(source: Fixture, sectionChars: number): Promise<Shape> {
  const document = buildDocument(source, sectionChars);
  // The last line of a section, so an index line that shows its first 120 characters does not
  // Count as having received the section.
  const markers = new Map(
    source.document.sections.map((section) => [section.heading, section.body.at(-1)!]),
  );
  const rows: Row[] = [];

  for (const request of source.requests) {
    const tool = muteTools(turnFor(document, request.request)).find(
      (candidate) => candidate.name === 'workspace_read',
    );
    if (!tool) throw new Error('workspace_read is not a tool');
    const first = (await tool.execute({ path: 'notes.md' })) as {
      excerpt: string;
      sectionsSent: string[];
      sectionsOmitted: string[];
    };
    const needed = markers.get(request.section);
    if (!needed)
      throw new Error(`The fixture names a section that does not exist: ${request.section}`);
    const sent = JSON.stringify(first);
    const second = first.sectionsSent.includes(request.section)
      ? undefined
      : ((await tool.execute({ path: 'notes.md', section: request.section })) as { text: string });
    const received = second ? `${sent}\n${JSON.stringify(second)}` : sent;
    const before = { estimate: estimate(document), counted: counted(document) };
    const after = { estimate: estimate(received), counted: counted(received) };
    rows.push({
      id: request.id,
      section: request.section,
      excerptCharacters: first.excerpt.length,
      sectionsSent: first.sectionsSent,
      sectionsOmitted: first.sectionsOmitted,
      secondRead: Boolean(second),
      before,
      after,
      reduction: {
        estimate: 1 - after.estimate / before.estimate,
        counted: 1 - after.counted / before.counted,
      },
      cited: received.includes(needed),
    });
  }

  const sum = (key: keyof Tokens, side: 'before' | 'after') =>
    rows.reduce((total, row) => total + row[side][key], 0);
  const before = { estimate: sum('estimate', 'before'), counted: sum('counted', 'before') };
  const after = { estimate: sum('estimate', 'after'), counted: sum('counted', 'after') };
  const citations = { ok: rows.filter((row) => row.cited).length, total: rows.length };

  return {
    name: '',
    sectionChars,
    document: {
      characters: document.length,
      sections: source.document.sections.length,
      tokens: { estimate: estimate(document), counted: counted(document) },
    },
    rows,
    totals: { requests: rows.length, before, after },
    reduction: {
      estimate: 1 - after.estimate / before.estimate,
      counted: 1 - after.counted / before.counted,
    },
    citations,
  };
}

export async function measure(source: Fixture = fixture): Promise<Report> {
  const shapes: Shape[] = [];
  for (const [name, sectionChars] of [
    ['sections that fit the excerpt', 3_000],
    ['sections larger than the excerpt', source.document.sectionChars],
  ] as const) {
    const shape = await measureShape(source, sectionChars);
    shapes.push({ ...shape, name });
  }
  const pass = shapes.every(
    (shape) =>
      shape.citations.ok === shape.citations.total &&
      shape.reduction.estimate >= minimumReduction &&
      shape.reduction.counted >= minimumReduction,
  );
  return {
    ruler: `estimateTokens (provider counter) and chars/${CHARS_PER_TOKEN} (documented estimate)`,
    minimumReduction,
    shapes,
    gate: { minimumReduction, pass },
  };
}

const invoked = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (invoked) {
  const report = await measure();
  const jsonFlag = process.argv.indexOf('--json');
  if (jsonFlag >= 0) writeFileSync(process.argv[jsonFlag + 1], JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  for (const shape of report.shapes)
    console.error(
      `${shape.name}: ${(shape.reduction.counted * 100).toFixed(1)}% fewer tokens (${shape.totals.before.counted} → ${shape.totals.after.counted}), ${shape.citations.ok}/${shape.citations.total} cited, ${shape.rows.filter((row) => row.secondRead).length} second reads`,
    );
  if (!report.gate.pass) {
    console.error('gate failed: needs 40% fewer tokens and every request reaching its section');
    process.exit(1);
  }
}
