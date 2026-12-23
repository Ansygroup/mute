import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';

// A Word file used to read as headings and body run together, so `section` could never find one
// And everything past the 4,000-character excerpt was unreachable. Word's own headings now mark
// Sections, which is the path the tool description already promised.

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

function turnReading(bytes: Uint8Array): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt: 'what does the file say',
    workspacePath: '/workspace/thread',
    attachments: [],
    readWorkspaceFile: async () => bytes,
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

async function read(bytes: Uint8Array, input: Record<string, unknown>) {
  const tool = muteTools(turnReading(bytes)).find((item) => item.name === 'workspace_read');
  assert.ok(tool);
  return (await tool.execute(input)) as Record<string, unknown>;
}

test("a Word file's headings are sections, and a named one comes back in full", async () => {
  const result = await read(fixture('sections.docx'), {
    path: 'sections.docx',
    section: 'Experience',
  });
  assert.equal(result.section, 'Experience');
  assert.match(String(result.text), /Led the migration of a monolith to services/);
  assert.doesNotMatch(String(result.text), /BSc Computer Science/);
  assert.deepEqual(result.sectionsOmitted, ['Profile', 'Education']);
});

test('a Word file with no headings still says it has none', async () => {
  const result = await read(fixture('headingless.docx'), { path: 'headingless.docx' });
  assert.match(String(result.note), /This file has no sections/);
  assert.deepEqual(result.sectionsSent, []);
  assert.deepEqual(result.sectionsOmitted, []);
  assert.equal(String(result.excerpt).length, 4_000);
});

test('a Word file longer than the excerpt is read past 4,000 characters, one section at a time', async () => {
  const whole = await read(fixture('long.docx'), { path: 'long.docx' });
  assert.ok(Number(whole.characters) > 4_000, 'the file is longer than one read');
  assert.deepEqual(whole.sectionsSent, [], 'nothing is sent as text before a section is named');
  assert.deepEqual(whole.sectionsOmitted, ['Term', 'Payment', 'Termination', 'Appendix']);
  assert.ok(String(whole.excerpt).length <= 4_000);

  // The marker sits in the last section, well past the 4,000 characters a whole-file read returns.
  const appendix = await read(fixture('long.docx'), { path: 'long.docx', section: 'Appendix' });
  assert.equal(appendix.section, 'Appendix');
  assert.match(
    String(appendix.text),
    /Appendix marker: the schedule below is part of this agreement/,
  );
  assert.ok(
    Number(String(appendix.text).length) > 1_000,
    'the named section is returned whole, not cut to fit',
  );
});
