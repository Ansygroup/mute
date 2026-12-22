// With no runtime anywhere, the voice says so in plain words. It never falls
// Back to a paid voice, because that would turn a broken install into a bill.

import assert from 'node:assert/strict';
import test from 'node:test';

process.env.MUTE_ONNX_RUNTIME = 'none';

test('a machine with no runtime refuses in plain words', async () => {
  const { onnxRuntime } = await import('../src/providers/local-tts/runtime.ts');
  await assert.rejects(
    () => onnxRuntime(),
    (error: Error) => {
      assert.match(error.message, /could not start on this computer/i);
      for (const name of ['onnx', 'wasm', 'runtime package'])
        assert.equal(error.message.toLowerCase().includes(name), false, error.message);
      return true;
    },
  );
});
