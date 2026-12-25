// What Mute installs when a keyless first run has to answer a turn: one server binary and one
// Model file, both pinned by address, size and checksum.
//
// Nothing here is a preference. Every number was read from the source that owns it, and the three
// Server archives were downloaded on 2026-12-24 and hashed: each sha256 matched the digest GitHub
// Publishes for that asset on the same release, so the digest is the file's, not a guess.
//
// The model is the owner's decision to take, so this file records one proposal and the candidates
// It beats rather than presenting a choice as settled. What it cannot claim is that a 4B model
// Chooses Mute's tools reliably: that is measured by `scripts/local-model-eval.mts` on a real
// Machine, and the road stays behind its switch until that measurement exists.

// The port, the id and the context are the contract the server reads, so they live in the port and
// Are re-exported here for the rest of the provider.
import { localModelContextTokens, localModelId, localModelPort } from '../../ports/local-model.ts';

export { localModelContextTokens, localModelId, localModelPort };

export interface LocalModelFile {
  /** The id Mute sends and the server reports. */
  id: string;
  /** What the models page calls it. */
  name: string;
  repo: string;
  /** The commit the file is fetched at. A revision is immutable; `main` is not. */
  revision: string;
  file: string;
  url: string;
  bytes: number;
  sha256: string;
  license: string;
  licenseUrl: string;
  /** The context the model was trained for. */
  nativeContextTokens: number;
  /** What the file is, in the words a reviewer needs: quantisation and parameter count. */
  quantization: string;
}

/**
 * Qwen3-4B-Instruct-2507, Q4_K_M, from the publisher that ships GGUF builds of it.
 *
 * The hash is the file's own sha256, read from the hub's `X-Linked-ETag` on 2026-12-24. That header
 * is the file's sha256 rather than an opaque tag: checked against `src/providers/local-tts/models.ts`,
 * whose speech model's etag and pinned hash are the same 64 characters.
 */
export const localModel: LocalModelFile = {
  id: localModelId,
  name: 'Qwen3 4B Instruct',
  repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF',
  revision: 'a06e946bb6b655725eafa393f4a9745d460374c9',
  file: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  url: 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  bytes: 2_497_281_120,
  sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
  license: 'Apache-2.0',
  licenseUrl: 'https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/LICENSE',
  nativeContextTokens: 262_144,
  quantization: '4-bit (Q4_K_M), 4.0B parameters',
};

export interface ServerArchive {
  url: string;
  bytes: number;
  sha256: string;
  format: 'tar.gz' | 'zip';
}

export interface ServerBuild {
  platform: 'linux' | 'darwin' | 'win32';
  arch: 'x64' | 'arm64';
  /** What this build cannot do here, in the owner's words, when it is the wrong one. */
  archive: ServerArchive;
  /** The server's file name inside the archive. */
  binary: string;
  /** The directory the archive's entries sit under, or '' when it is flat. */
  root: string;
}

/**
 * llama.cpp's own nightly builds, release b13691 (published 2026-12-24).
 *
 * The server is one binary and its shared libraries, 16 to 28 MB per platform: no installer, no
 * administrator prompt, no daemon, and one process Mute starts and stops itself. Ollama was the
 * other candidate and it is the wrong shape here: it installs a service of its own with a model
 * store Mute would not own, and its macOS and Windows installers ask for privileges a first run
 * should not need.
 */
export const serverBuilds: readonly ServerBuild[] = [
  {
    platform: 'linux',
    arch: 'x64',
    root: 'llama-b13691',
    binary: 'llama-server',
    archive: {
      url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13691/llama-b13691-bin-ubuntu-x64.tar.gz',
      bytes: 24_821_617,
      sha256: 'da24a3feb72fefded66cdf2f5ba6c397bcd859836ab17a051cf8606a58c2a532',
      format: 'tar.gz',
    },
  },
  {
    platform: 'linux',
    arch: 'arm64',
    root: 'llama-b13691',
    binary: 'llama-server',
    archive: {
      url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13691/llama-b13691-bin-ubuntu-arm64.tar.gz',
      bytes: 20_254_236,
      sha256: '693f2101ed965d13ef016f21e8cee09c5620a23c36c10d618c70cc9252229007',
      format: 'tar.gz',
    },
  },
  {
    platform: 'darwin',
    arch: 'arm64',
    root: 'llama-b13691',
    binary: 'llama-server',
    archive: {
      url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13691/llama-b13691-bin-macos-arm64.tar.gz',
      bytes: 17_910_719,
      sha256: 'c5b336a1c5f40f747e706a44837195e8382eb075d06d8126f9292ecd08f2ad9d',
      format: 'tar.gz',
    },
  },
  {
    platform: 'win32',
    arch: 'x64',
    root: '',
    binary: 'llama-server.exe',
    archive: {
      url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13691/llama-b13691-bin-win-cpu-x64.zip',
      bytes: 27_771_247,
      sha256: '0634dfecdbce421aea94c35b7e4bc0be5f0f60600f2314ae67aaab139de26b6d',
      format: 'zip',
    },
  },
  {
    platform: 'win32',
    arch: 'arm64',
    root: '',
    binary: 'llama-server.exe',
    archive: {
      url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13691/llama-b13691-bin-win-cpu-arm64.zip',
      bytes: 15_596_320,
      sha256: '501bfaaa37cae0bfcd6511511b120d11b09411b708c3ee2f1326e8c4d0efc7ae',
      format: 'zip',
    },
  },
];

/** The build for this computer, or undefined when there is none to install. */
export function serverBuildFor(platform: string, arch: string): ServerBuild | undefined {
  return serverBuilds.find((build) => build.platform === platform && build.arch === arch);
}

/**
 * What an Intel Mac is told, because llama.cpp publishes no x64 macOS build.
 *
 * The sentence names the computer and the way out, and it never says "unsupported platform": the
 * owner needs to know their machine is the reason and that a key still works.
 */
export const noBuildSentence =
  'Mute cannot run its own model on this computer: there is no build of the model server for this processor and system. Add a key in Models, or connect a server you run yourself.';

export interface RejectedModel {
  name: string;
  /** Recorded only where it was read; a size nobody checked is left out rather than estimated. */
  bytes?: number;
  why: string;
}

/**
 * The candidates this one beats, with the reason each was left out. A registry that only names its
 * winner reads as if there were no choice, and the next person re-opens the same question.
 */
export const rejectedModels: readonly RejectedModel[] = [
  {
    name: 'Llama 3.2 3B Instruct (Q4_K_M)',
    why: "Meta's community licence is not an open-source licence and carries acceptable-use terms Mute would have to pass on. Apache-2.0 avoids that decision.",
  },
  {
    name: 'Gemma 3 4B (Q4_K_M)',
    why: 'The Gemma terms of use are not an open-source licence, so shipping the file would make every install subject to them.',
  },
  {
    name: 'Qwen3 4B Instruct (Q8_0)',
    bytes: 4_280_405_600,
    why: '4.3 GB of weights leaves no room for the cache on an 8 GB laptop, and the 4-bit build answers the same prompt.',
  },
  {
    name: 'Qwen3 4B Instruct (UD-IQ2_M)',
    bytes: 1_530_402_400,
    why: 'A 2-bit build saves 1 GB and costs the instruction following a tool call needs. It is worth measuring only if the 4-bit build is too large for the machines Mute targets.',
  },
  {
    name: 'qwen3:0.6b',
    why: "The model Mute's Ollama entry defaults to today. At 0.6B it cannot carry a turn at Mute's prompt size, which is why a keyless install answers nothing.",
  },
];

/** Everything this road downloads, for the disk check and the models page. */
export function installBytes(build: ServerBuild | undefined): number {
  return localModel.bytes + (build?.archive.bytes ?? 0);
}
