import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';
import { briefDeclaration } from '../src/shared/tool-declaration.ts';

const turn = {
  context: {
    threadId: 't',
    turnId: 'u',
    sessionId: 's',
    prompt: 'p',
    attachments: [],
  } as unknown as RuntimeContext,
  computer: {},
  execution: {},
  reply: async () => ({ delivered: true, presentation: 'none' as const }),
  pause: async () => true,
  confirm: async (result: unknown) => result,
  visited: () => {},
} as unknown as Turn;

// Measured 2026-12-09: with workspace_read declared, a free-tier turn still asked for bash.
// The brief declaration keeps only the first sentence, so that sentence carries the route.
test('the brief declaration of the file reader says to use it instead of bash', () => {
  const tool = muteTools(turn).find((item) => item.name === 'workspace_read');
  assert.ok(tool);
  const brief = briefDeclaration(tool as { description?: string; parameters?: unknown });
  assert.match(brief.description ?? '', /instead of bash/);
  assert.match(brief.description ?? '', /Word/);
});
