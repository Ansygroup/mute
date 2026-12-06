# Empty ONNX runtime

`@huggingface/transformers` declares `onnxruntime-node` as a plain dependency, so
every install downloaded a 288 MB native runtime whether or not anything used it.
The root `pnpm.overrides` points that one edge here instead.

Why this is safe:

- transformers is imported in `tests/channels.test.ts` only, for `RawAudio` and
  `PreTrainedTokenizer`. Nothing in `src/`, `desktop/` or `scripts/` imports it,
  and no production path reaches it.
- The local voice does not go through transformers. It picks its runtime in
  `src/providers/local-tts/runtime.ts`: `LOCAL_VOICE_RUNTIME`, then an installed
  `onnxruntime-node`, then `onnxruntime-web` on WebAssembly. A module that
  resolves but has no `InferenceSession.create` is treated as absent, so this
  stub can never be mistaken for a working runtime.
- It is a local package, not a name from the npm registry: nothing here is
  downloaded from a publisher nobody vetted.
