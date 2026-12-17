import assert from 'node:assert/strict';
import test from 'node:test';

import { finalizeProviderBodies } from '../src/providers/pi/models.ts';

// The road that builds its own runtime, the way the memory curator and the no-access turn road
// Do. Measured 2026-12-17 on soak leg 50070073378: a bare runtime sent `tools: []` to the
// Provider behind text.pollinations.ai, which answers that shape with a 400 whose message names
// A model it does not serve, `openai/gpt-6-luna:classic`, instead of the field it refused. The
// Same request without that field is a 200.

const stubRuntime = () => {
  const bodies: Array<Record<string, unknown>> = [];
  const runtime = {
    streamSimple: async (
      _target: { id?: string },
      _context: unknown,
      options: Record<string, unknown> = {},
    ) => {
      const payload = { model: 'openai-fast', messages: [], tools: [] };
      const body = options.onPayload
        ? await (options.onPayload as (sent: unknown, target: unknown) => unknown)(payload, {
            id: 'openai-fast',
          })
        : payload;
      bodies.push(body as Record<string, unknown>);
    },
  };
  return { runtime, bodies };
};

test('a finalized runtime does not send an empty tools array', async () => {
  const { runtime, bodies } = stubRuntime();
  finalizeProviderBodies(runtime as never);
  await runtime.streamSimple({ id: 'openai-fast' }, {}, {});
  assert.equal(bodies.length, 1);
  assert.equal('tools' in bodies[0]!, false, 'tools: [] must not leave for the provider');
});

test('a caller payload hook still runs first, and its body is the one finalized', async () => {
  const { runtime, bodies } = stubRuntime();
  finalizeProviderBodies(runtime as never);
  await runtime.streamSimple(
    { id: 'openai-fast' },
    {},
    {
      onPayload: (payload: unknown) => ({
        ...(payload as Record<string, unknown>),
        temperature: 0.2,
      }),
    },
  );
  assert.equal(bodies[0]!.temperature, 0.2);
  assert.equal('tools' in bodies[0]!, false);
});

test('finalizing the same runtime twice does not stack the wrapper', async () => {
  const { runtime, bodies } = stubRuntime();
  finalizeProviderBodies(runtime as never);
  finalizeProviderBodies(runtime as never);
  await runtime.streamSimple({ id: 'openai-fast' }, {}, {});
  assert.equal(bodies.length, 1);
  assert.equal('tools' in bodies[0]!, false);
});
