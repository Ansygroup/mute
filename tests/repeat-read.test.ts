import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceSession } from '../src/ports/computer.ts';
import { createContextOutput } from '../src/providers/pi/context-output.ts';

function workspace(): WorkspaceSession {
  return {
    path: '/workspace/thread',
    available: () => true,
    exec: async () => ({ exitCode: 0 }),
  } as unknown as WorkspaceSession;
}

const body = (text: string) => [{ type: 'text' as const, text }];
const invoice = 'invoice 4471 | 2,340 EGP | due 2026-12-14\n'.repeat(200);

test('a result this turn already sent answers with a reference, not the body again', async () => {
  const output = createContextOutput(workspace());
  const content = body(invoice);
  await output.save(content, 200);
  const again = output.repeat(content);
  assert.ok(again, 'a repeat of the same content must be recognised');
  const answer = JSON.parse(again!) as { unchanged?: boolean; workspaceFile?: string };
  assert.equal(answer.unchanged, true);
  assert.match(answer.workspaceFile ?? '', /^\.mute\/outputs\//);
  assert.ok(again!.length < 500, 'the reference must be a line, not the body');
});

test('the reference alone is enough for a later step: it names the path and the size', async () => {
  const output = createContextOutput(workspace());
  const saved = JSON.parse(await output.save(body(invoice), 200)) as { workspaceFile: string };
  const answer = JSON.parse(output.repeat(body(invoice))!) as {
    characters?: number;
    workspaceFile?: string;
    note?: string;
  };
  assert.equal(answer.workspaceFile, saved.workspaceFile, 'the pointer must be the same file');
  assert.equal(answer.characters, invoice.length, 'the size tells the step how much is there');
  assert.match(answer.note ?? '', /workspace_read/, 'the step is told how to read it whole');
});

test('a write to the file after a repeat is new content, so the body comes back', async () => {
  const output = createContextOutput(workspace());
  await output.save(body(invoice), 200);
  assert.ok(output.repeat(body(invoice)), 'the first read is remembered');
  const written = `${invoice}invoice 4471 | 2,340 EGP | paid 2026-12-20\n`;
  assert.equal(
    output.repeat(body(written)),
    undefined,
    'content that changed must never be answered with a reference',
  );
  await output.save(body(written), 200);
  const afterWrite = JSON.parse(output.repeat(body(written))!) as { workspaceFile?: string };
  assert.notEqual(
    afterWrite.workspaceFile,
    JSON.parse(await output.save(body(invoice), 200)).workspaceFile,
    'the changed body is remembered under its own content, not under the old one',
  );
  assert.ok(
    output.repeat(body(invoice)),
    'the old body stays a reference: those bytes were already sent',
  );
});

test('a short confirmation is never collapsed: two writes read as two writes', async () => {
  const output = createContextOutput(workspace());
  const confirmation = body('Successfully replaced 1 block in invoices.txt');
  await output.save(confirmation, 200);
  assert.equal(
    output.repeat(confirmation),
    undefined,
    'a write confirmation must be sent again, not called unchanged',
  );
  output.shown(confirmation);
  assert.equal(output.repeat(confirmation), undefined);
});

test('different content is never a repeat', async () => {
  const output = createContextOutput(workspace());
  await output.save(body(invoice), 200);
  assert.equal(output.repeat(body('a different body entirely')), undefined);
});
