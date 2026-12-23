// The ONNX runtime the voice needs, from whichever place it is available.
//
// The native runtime is a 288 MB dependency and every install does not need it
// To be that big, so it is optional. Three cases, all of them handled: it is
// Installed; it is not installed but sits in the directory LOCAL_VOICE_RUNTIME
// Names (how CI installs it, outside node_modules); or neither, which fails in
// Plain words rather than falling back to a paid voice.

import { createRequire } from 'node:module';
import { join } from 'node:path';

// The runtime is an optional dependency, so its types are described here rather
// Than imported: a build without it installed still type-checks.
export interface OnnxValue {
  data: ArrayLike<number> | ArrayLike<bigint>;
  dims: readonly number[];
}

export interface OnnxSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, OnnxValue>>;
  release?(): Promise<void>;
}

export type OnnxTensor = new (
  type: 'float32' | 'int64',
  data: Float32Array | BigInt64Array,
  dims: number[],
) => unknown;

export interface OnnxRuntime {
  InferenceSession: { create(path: string): Promise<OnnxSession> };
  Tensor: OnnxTensor;
  /** Which runtime answered, for the owner-side log only. */
  name: 'native' | 'wasm';
  /** Where it came from: the install, the configured directory, or WebAssembly. */
  from: 'install' | 'directory' | 'wasm';
}

let cached: Promise<OnnxRuntime> | undefined;

/** A module that answers as a runtime, not just a package name that resolves. */
function usable(ort: unknown): ort is { InferenceSession: unknown; Tensor: unknown } {
  const candidate = ort as
    { InferenceSession?: { create?: unknown }; Tensor?: unknown } | undefined;
  return (
    typeof candidate?.InferenceSession?.create === 'function' &&
    typeof candidate.Tensor === 'function'
  );
}

function shape(ort: { InferenceSession: unknown; Tensor: unknown }): OnnxRuntime {
  return {
    InferenceSession: ort.InferenceSession as OnnxRuntime['InferenceSession'],
    Tensor: ort.Tensor as OnnxTensor,
    name: 'native',
    from: 'install',
  };
}

/** A runtime installed somewhere other than this project's node_modules. */
async function fromDirectory(directory: string): Promise<OnnxRuntime | undefined> {
  try {
    const require = createRequire(join(directory, 'noop.cjs'));
    const ort = require('onnxruntime-node') as unknown;
    if (!usable(ort)) return undefined;
    return { ...shape(ort), from: 'directory' };
  } catch {
    return undefined;
  }
}

async function installed(): Promise<OnnxRuntime | undefined> {
  try {
    // Required, not imported: the package is optional, so a build without it has
    // No types for it either, and a require keeps that out of the type check.
    const ort: unknown = createRequire(import.meta.url)('onnxruntime-node');
    if (!usable(ort)) return undefined;
    return shape(ort);
  } catch {
    return undefined;
  }
}

async function wasm(): Promise<OnnxRuntime | undefined> {
  try {
    const ort: unknown = await import('onnxruntime-web');
    if (!usable(ort)) return undefined;
    return {
      InferenceSession: ort.InferenceSession as unknown as OnnxRuntime['InferenceSession'],
      Tensor: ort.Tensor as unknown as OnnxTensor,
      name: 'wasm',
      from: 'wasm',
    };
  } catch {
    return undefined;
  }
}

/**
 * The runtime to use. `MUTE_ONNX_RUNTIME` forces one of them, which is how the
 * Tests prove the fallback runs the same model.
 */
export function onnxRuntime(): Promise<OnnxRuntime> {
  cached ??= (async () => {
    const configured = process.env.LOCAL_VOICE_RUNTIME?.trim();
    const forced = process.env.MUTE_ONNX_RUNTIME?.trim();
    const order =
      forced === 'none'
        ? []
        : forced === 'wasm'
          ? [wasm, installed]
          : [
              ...(configured ? [() => fromDirectory(configured)] : []),
              installed,
              ...(forced === 'native' ? [] : [wasm]),
            ];
    for (const load of order) {
      const found = await load();
      if (found) return found;
    }
    throw new Error(
      'The voice could not start on this computer. Install Mute again, or point LOCAL_VOICE_RUNTIME at the runtime directory.',
    );
  })();
  return cached;
}
