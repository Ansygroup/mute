import assert from 'node:assert/strict';
import test from 'node:test';

import { toolExposure } from '../src/providers/pi/index.ts';
import { systemPrompt } from '../src/runtime/prompt.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';

// The prompt is built without a tool list, so it cannot gate on what the request declares: a tool
// It names by its id is named in every turn. This pins the tools the prompt names that an ordinary
// Turn does not declare, so a change that defers one more named tool fails here instead of in a
// Live turn, where the model obeys the prompt, calls the tool, and the provider rejects the turn.
// The three entries below were already deferred before this change and are not caused by it:
// Pay and sign_in sit behind their own approval paths, and task is heavy by design and reached
// Through the tool search. Settling whether the prompt should keep naming them needs a model.
const known = ['pay', 'sign_in', 'task'];

const workspace = {
  path: '/tmp/synthetic-workspace',
  instructions: 'Synthetic workspace instructions for the prompt audit.',
  available: () => true,
  exec: async () => ({ exitCode: 0 }),
  endTask: async () => 'closed' as const,
  runConnectedCli: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
};

test('the prompt names no tool an ordinary turn fails to declare', () => {
  const prompt = systemPrompt(workspace as never);
  const options = {
    freeTier: false,
    freeTierCore: new Set<string>(),
    restricted: false,
    compact: false,
  };
  const entries = Object.entries(toolDefinitions as Record<string, { name?: string }>).map(
    ([key, value]) =>
      ({ ...(value as Record<string, unknown>), name: value?.name ?? key }) as {
        name: string;
        eager?: boolean;
        deferred?: unknown;
      },
  );
  const named = entries.filter((tool) => new RegExp(`\\b${tool.name}\\b`).test(prompt));
  assert.ok(named.length > 0, 'the prompt names tools, so the audit has something to check');
  const undeclared = named
    .filter((tool) => toolExposure(tool, options) === 'deferred')
    .map((tool) => tool.name)
    .sort();
  assert.deepEqual(undeclared, known);
});
