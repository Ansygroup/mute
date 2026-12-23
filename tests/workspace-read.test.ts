import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { hasFileContent } from '../src/shared/no-training.ts';
import { muteTools } from '../src/runtime/tools.ts';

// A text attachment reaches the model as {name, mimeType, workspaceFile} and nothing read its
// Text. The tool has to exist on the path the model calls tools through, and it has to cut the
// File the same way a guide is cut, so a 200 KB note does not ride into the request whole.

const headings = ['Overview', 'Pricing', 'Deployment', 'Rollback', 'Appendix'];

const preamble = [
  '# Product notes',
  '',
  'These notes describe the product for a reader who has not seen it yet.',
  'They are kept in one file so a search finds every part of the story.',
].join('\n');

const sections: Record<string, string[]> = {
  Overview: [
    'The product is a small workshop that keeps a family organized.',
    'It has one window, a few buttons and a single list of open jobs.',
    'Everything it shows comes from what the family typed in itself.',
  ],
  Pricing: [
    'The pricing page lists three plans for a household.',
    'Seats are counted per adult, and a child seat is free on every plan.',
    'An invoice is sent once a month, and a yearly plan is invoiced up front.',
    'A refund is offered inside the first month, before the second invoice.',
  ],
  Deployment: ['A deployment copies the workshop into one container on one machine.'],
  Rollback: [
    'A rollback restores the copy taken before the last deployment.',
    'The old copy is kept for seven days, then it is dropped.',
  ],
  Appendix: [
    'The glossary explains the words used above.',
    'Links to the handbook and to the changelog live at the end of the file.',
  ],
};

const deployLine = (index: number) =>
  `deployment step ${index}: the installer writes this line into the log so the reader can follow the container start.`;

const render = () =>
  [preamble, ...headings.map((heading) => `## ${heading}\n\n${sections[heading].join('\n')}`)].join(
    '\n\n',
  );

while (render().length < 200_000)
  sections.Deployment.push(deployLine(sections.Deployment.length + 1));

const notes = render();

const plain = Array.from(
  { length: 3_000 },
  (_, index) => `Line ${index + 1}: a paragraph of a file that has no headings at all in it.`,
).join('\n');

function turnFor(text: string, prompt: string, reads: string[] = []): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt,
    workspacePath: '/workspace/thread',
    attachments: [
      {
        path: '/workspace/thread/notes.md',
        mimeType: 'text/markdown',
        workspaceFile: 'notes.md',
      },
    ],
    readWorkspaceFile: async (path: string) => {
      reads.push(path);
      return new TextEncoder().encode(text);
    },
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

function workspaceRead(turn: Turn) {
  const tool = muteTools(turn).find((candidate) => candidate.name === 'workspace_read');
  assert.ok(tool, 'workspace_read is not a tool');
  return tool;
}

test('the attachment text comes back inside 4,000 characters, and every heading is accounted for', async () => {
  assert.ok(notes.length >= 200_000, `the fixture is ${notes.length} characters, not ~200 KB`);
  assert.ok(sections.Deployment.join('\n').length > 4_000, 'Deployment is longer than one excerpt');
  const reads: string[] = [];
  const result = (await workspaceRead(
    turnFor(notes, 'what does the pricing section say about seats and an invoice', reads),
  ).execute({ path: 'notes.md' })) as Record<string, unknown>;

  assert.deepEqual(reads, ['notes.md']);
  assert.equal(result.file, 'notes.md');
  assert.equal(result.mimeType, 'text/markdown');
  assert.equal(result.characters, notes.length);
  assert.equal(result.section, null);

  const excerpt = String(result.excerpt);
  assert.ok(excerpt.length <= 4_000, `the excerpt is ${excerpt.length} characters`);
  assert.match(excerpt, /These notes describe the product/);

  const sent = result.sectionsSent as string[];
  const omitted = result.sectionsOmitted as string[];
  assert.deepEqual(sent, ['Pricing'], 'the request shares its words with Pricing');
  assert.deepEqual(omitted, ['Overview', 'Deployment', 'Rollback', 'Appendix']);
  assert.deepEqual([...sent, ...omitted].sort(), [...headings].sort(), 'no heading is dropped');
  assert.match(excerpt, /Seats are counted per adult/);
  assert.doesNotMatch(excerpt, /A rollback restores the copy/);
  for (const heading of omitted) assert.match(excerpt, new RegExp(heading));
});

test('a named section comes back whole, even when it is longer than the excerpt', async () => {
  const result = (await workspaceRead(
    turnFor(notes, 'what does the pricing section say about seats'),
  ).execute({ path: 'notes.md', section: 'Deployment' })) as Record<string, unknown>;

  const text = String(result.text);
  assert.equal(result.section, 'Deployment');
  assert.ok(text.length > 4_000, `the section is ${text.length} characters`);
  assert.match(text, /A deployment copies the workshop into one container/);
  assert.match(text, /deployment step 2:/);
  assert.match(text, new RegExp(`deployment step ${sections.Deployment.length}:`));
  assert.deepEqual(result.sectionsOmitted, ['Overview', 'Pricing', 'Rollback', 'Appendix']);
  assert.equal(result.excerpt, undefined, 'a named section is not cut into an excerpt');
});

test('a request that matches no heading still gets the opening block and the rest named', async () => {
  const result = (await workspaceRead(
    turnFor(notes, 'what does the pricing section say about seats'),
  ).execute({ path: 'notes.md', request: 'zzz qqq' })) as Record<string, unknown>;

  const excerpt = String(result.excerpt);
  assert.ok(excerpt.length <= 4_000, `the excerpt is ${excerpt.length} characters`);
  assert.match(excerpt, /These notes describe the product/);
  assert.deepEqual(result.sectionsSent, []);
  assert.deepEqual(result.sectionsOmitted, headings);
  for (const heading of headings) assert.match(excerpt, new RegExp(heading));
});

test('a file with no headings comes back as its first 4,000 characters, and says so', async () => {
  const result = (await workspaceRead(turnFor(plain, 'summarise the attached note')).execute({
    path: 'notes.md',
  })) as Record<string, unknown>;

  assert.equal(result.characters, plain.length);
  assert.equal(result.excerpt, plain.slice(0, 4_000));
  assert.deepEqual(result.sectionsSent, []);
  assert.deepEqual(result.sectionsOmitted, []);
  assert.match(String(result.note), /no sections/i);
});

test('what a workspace_read returns counts as the owner file content a training provider may not see', () => {
  const read = {
    role: 'toolResult',
    toolName: 'workspace_read',
    content: [{ type: 'text', text: 'x' }],
  };
  assert.equal(hasFileContent([read]), true);
  assert.equal(
    hasFileContent([{ role: 'user', content: [{ type: 'text', text: 'summarise it' }] }, read]),
    true,
  );
});

const shortNote = [
  '# Notes',
  '',
  'These notes describe the product for a reader who has not seen it.',
  '',
  '## Security',
  '',
  'Every photo is encrypted at rest with a key the household holds.',
  '',
  '## Data retention',
  '',
  'The data in the account is kept for thirty days after it is closed.',
].join('\n');

const longSection = Array.from(
  { length: 400 },
  (_, index) =>
    `deployment step ${index + 1}: the installer writes this line into the log so the reader can follow the container start.`,
).join('\n');

const longNote = [
  '# Notes',
  '',
  'These notes describe the product for a reader who has not seen it.',
  '',
  '## Deployment',
  '',
  longSection,
  '',
  '## Overview',
  '',
  'A short overview of the product.',
].join('\n');

test('a section the request names is sent, and a shared word is not enough', async () => {
  const named = (await workspaceRead(turnFor(shortNote, 'notes')).execute({
    path: 'notes.md',
    request: 'what does the data retention section say about closing the account',
  })) as Record<string, unknown>;
  assert.deepEqual(named.sectionsSent, ['Data retention']);
  assert.match(String(named.excerpt), /thirty days after it is closed/);

  const shared = (await workspaceRead(turnFor(shortNote, 'notes')).execute({
    path: 'notes.md',
    request: 'is our data encrypted at rest',
  })) as Record<string, unknown>;
  assert.deepEqual(shared.sectionsSent, [], 'one shared word sends no section text');
  assert.match(String(shared.excerpt), /Security: /);
  assert.match(String(shared.excerpt), /Data retention: /);
});

test('a matching section longer than the budget comes back cut, not dropped', async () => {
  assert.ok(longSection.length > 20_000);
  const result = (await workspaceRead(turnFor(longNote, 'notes')).execute({
    path: 'notes.md',
    request: 'what does the deployment section say about a container rollout',
  })) as Record<string, unknown>;

  const excerpt = String(result.excerpt);
  assert.ok(excerpt.length <= 4_000, `the excerpt is ${excerpt.length} characters`);
  assert.deepEqual(result.sectionsSent, ['Deployment']);
  assert.deepEqual(result.sectionsCut, ['Deployment']);
  assert.deepEqual(result.sectionsOmitted, ['Overview']);
  assert.match(excerpt, /deployment step 1:/, 'the section comes back from its start');
  assert.match(excerpt, /The rest of "Deployment" was cut/);
  assert.match(excerpt, /Overview/, 'the section left out is still named');
});

test('a request that only mentions a heading gets an index, never that section text', async () => {
  const result = (await workspaceRead(turnFor(longNote, 'notes')).execute({
    path: 'notes.md',
    request: 'what is the procedure to undo a bad deployment',
  })) as Record<string, unknown>;

  const excerpt = String(result.excerpt);
  assert.ok(excerpt.length <= 4_000, `the excerpt is ${excerpt.length} characters`);
  assert.deepEqual(result.sectionsSent, [], 'no section text for a section nobody named');
  assert.deepEqual(result.sectionsCut, []);
  assert.ok(excerpt.length < 1_500, `an index is short, and this is ${excerpt.length} characters`);
  assert.doesNotMatch(excerpt, /deployment step 5:/, 'Deployment text is not sent');
  assert.match(excerpt, /Deployment: /, 'Deployment is named in the index');
  assert.match(excerpt, /Overview: /);
  assert.deepEqual(result.sectionsOmitted, ['Deployment', 'Overview']);
});

test('a section named with a section word or with "in" is sent', async () => {
  for (const request of [
    'What is in the Data retention section?',
    'Tell me about the data retention part',
    'What is in Data retention?',
  ]) {
    const result = (await workspaceRead(turnFor(shortNote, 'notes')).execute({
      path: 'notes.md',
      request,
    })) as Record<string, unknown>;
    assert.deepEqual(result.sectionsSent, ['Data retention'], request);
  }
});
