import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';

const known = new Uint8Array(readFileSync(new URL('./fixtures/known.docx', import.meta.url)));

function turnReading(bytes: Uint8Array): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt: 'what number is in the file',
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

// Measured 2026-12-09: a Word file holds 119 zero bytes in its first 8,192 bytes.
// The binary check ran before the Word branch and refused the file as "neither".
test('workspace_read returns the text of a Word file', async () => {
  const tool = muteTools(turnReading(known)).find((item) => item.name === 'workspace_read');
  assert.ok(tool);
  const result = (await tool.execute({ path: 'known.docx' })) as Record<string, unknown>;
  assert.match(JSON.stringify(result), /42,777/);
});

test('workspace_read still refuses a binary file that is not a Word file', async () => {
  const bytes = new Uint8Array(64);
  const tool = muteTools(turnReading(bytes)).find((item) => item.name === 'workspace_read');
  assert.ok(tool);
  await assert.rejects(() => tool.execute({ path: 'blob.bin' }), /neither/);
});
