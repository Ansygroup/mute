import { execFile } from 'node:child_process';

/**
 * Seam to the native core (`native/mute-core`, Rust, zero dependencies,
 * protocol `mute-core/1`). This module is the stable interface; call
 * sites keep their current behaviour until a wiring batch opts in:
 *
 * - Update verification: FAIL-CLOSED. If the binary is missing, times
 *   out, or rejects, `verifyUpdate` throws. A caller that opts in must
 *   not install on a throw. The existing digest comparison in
 *   desktop/main/updates.mjs stays the integrity root until the native
 *   SHA-256 is a vetted implementation (the hand-rolled one is slower
 *   than OpenSSL and is a second check, not a root of trust).
 * - Ledger hash / provenance policy: fail-closed for policy (unknown
 *   anything denies), `undefined` for a hash the caller can recompute
 *   later; receipts and the Postgres ledger are unchanged.
 *   `ledgerAnchorBatch` anchors many entries in one process with
 *   per-entry hashes identical to sequential `ledgerHash`; anything
 *   short of a complete well-formed reply is `undefined` for the whole
 *   batch, so no entry may be marked done from a failed anchor.
 * - Search: returns `undefined` when the binary is unavailable so the
 *   caller falls back to the existing Postgres search. Arabic queries
 *   are the reason to prefer the native index where it exists.
 *
 * The binary path is explicit (`MUTE_NATIVE_BIN` or the `bin` option).
 * Nothing is searched on PATH and nothing is downloaded: a missing
 * binary is a visible state, not a silent fallback for security checks.
 */

export type NativePlatform =
  'linux-x64' | 'linux-x64-rpm' | 'win32-x64' | 'darwin-arm64' | 'darwin-x64';

export interface UpdateManifestInput {
  currentVersion: string;
  version: string;
  platform: NativePlatform;
  file: string;
  bytes: number;
  sha256: string;
  source: string;
  signing: string;
  installedSha256?: string;
  /** Downloaded artifact to stream-check. Omit for metadata-only. */
  path?: string;
}

export type ProvenanceSource = 'owner' | 'user' | 'tool' | 'web' | 'model' | 'unknown';
export type PolicyDecision = 'allow' | 'confirm' | 'deny';

export interface NativeCoreOptions {
  bin?: string;
  timeoutMs?: number;
}

interface RunResult {
  code: number;
  stdout: string;
}

function run(
  options: NativeCoreOptions,
  args: string[],
  input?: string | Buffer,
): Promise<RunResult | undefined> {
  const bin = options.bin ?? process.env.MUTE_NATIVE_BIN;
  if (!bin) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const child = execFile(
      bin,
      args,
      {
        timeout: options.timeoutMs ?? 30_000,
        maxBuffer: 8 * 1024 * 1024,
        shell: false,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error && typeof (error as { code?: unknown }).code !== 'number') {
          // Spawn failure / timeout / maxBuffer: unavailable, not a verdict.
          resolve(undefined);
          return;
        }
        resolve({
          code: error ? Number((error as { code: number }).code) : 0,
          stdout: String(stdout),
        });
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

const rejectReason = (stdout: string): string => {
  const match = /^reject ([a-z0-9-]+)\s*$/m.exec(stdout);
  return match ? match[1] : 'unavailable';
};

/**
 * Verify an update manifest (and the downloaded file, when `path` is
 * given). Throws on rejection AND on unavailability: opting in means
 * the native check is required, so there is no quiet path around it.
 */
export async function verifyUpdate(
  manifest: UpdateManifestInput,
  options: NativeCoreOptions = {},
): Promise<'metadata' | 'file'> {
  if (!Number.isSafeInteger(manifest.bytes) || manifest.bytes < 1)
    throw new Error('Native update verification rejected: bad-bytes');
  const args = [
    'verify-update',
    '--current',
    manifest.currentVersion,
    '--version',
    manifest.version,
    '--platform',
    manifest.platform,
    '--file',
    manifest.file,
    '--bytes',
    String(manifest.bytes),
    '--sha256',
    manifest.sha256,
    '--source',
    manifest.source,
    '--signing',
    manifest.signing,
    ...(manifest.installedSha256 ? ['--installed-sha256', manifest.installedSha256] : []),
    ...(manifest.path ? ['--path', manifest.path] : []),
  ];
  const result = await run(options, args);
  if (!result || result.code !== 0)
    throw new Error(
      `Native update verification rejected: ${result ? rejectReason(result.stdout) : 'unavailable'}`,
    );
  if (result.stdout.trim() === 'ok file') return 'file';
  if (result.stdout.trim() === 'ok metadata') return 'metadata';
  throw new Error('Native update verification rejected: bad-response');
}

/** Hash one ledger entry. `undefined` = binary unavailable; the caller
 *  records the entry without a native anchor and can backfill. */
export async function ledgerHash(
  entry: {
    prev: string;
    seq: number;
    atMs: number;
    kind: 'event' | 'approval' | 'receipt' | 'endorsement' | 'update';
    source: ProvenanceSource;
    payload: string | Buffer;
  },
  options: NativeCoreOptions = {},
): Promise<string | undefined> {
  const result = await run(
    options,
    [
      'ledger-hash',
      '--prev',
      entry.prev,
      '--seq',
      String(entry.seq),
      '--at',
      String(entry.atMs),
      '--kind',
      entry.kind,
      '--source',
      entry.source,
    ],
    entry.payload,
  );
  const hex = result?.stdout.trim() ?? '';
  return result?.code === 0 && /^[a-f0-9]{64}$/.test(hex) ? hex : undefined;
}

export type LedgerKind = 'event' | 'approval' | 'receipt' | 'endorsement' | 'update';

export interface LedgerBatchEntry {
  atMs: number;
  kind: LedgerKind;
  source: ProvenanceSource;
  payload: string | Buffer;
}

/** Caps mirrored from native/mute-core/src/ledger.rs. */
export const MAX_BATCH_ENTRIES = 4096;
export const MAX_BATCH_PAYLOAD_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY_PAYLOAD_BYTES = 64 * 1024;

/**
 * Anchor many ledger entries in ONE native process (sprint-30).
 *
 * Per-entry spawn measured p50 ~6.1 ms (sprint-29) and capped cheap
 * rule/cache completions at ~120 tasks/s; this pays the spawn once
 * while keeping per-entry granularity: hash[i] is byte-identical to
 * sequential `ledgerHash` chaining, so existing heads stay valid and a
 * batch can be split/resumed at any point.
 *
 * Evidence-gated done, fail-closed: returns one hash per entry ONLY on
 * a complete, well-formed reply (exact count, sequential seq, hex).
 * Missing binary, timeout, rejection, or any malformed/short/extra
 * line returns `undefined` for the WHOLE batch — the caller must not
 * mark any of these entries done/anchored, and may retry the batch
 * (anchoring is pure; retrying the same prev/seq is idempotent).
 * Invalid input (empty/oversized batch, bad seq/atMs) is likewise
 * `undefined`, never a partial anchor.
 */
export async function ledgerAnchorBatch(
  batch: { prev: string; seq: number; entries: LedgerBatchEntry[] },
  options: NativeCoreOptions = {},
): Promise<string[] | undefined> {
  const { prev, seq, entries } = batch;
  if (!/^[a-f0-9]{64}$/.test(prev)) return undefined;
  if (!Number.isSafeInteger(seq) || seq < 0) return undefined;
  if (!entries.length || entries.length > MAX_BATCH_ENTRIES) return undefined;
  if (seq + entries.length - 1 > Number.MAX_SAFE_INTEGER) return undefined;
  const frames: Buffer[] = [];
  let total = 0;
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.atMs)) return undefined;
    const payload = Buffer.isBuffer(entry.payload)
      ? entry.payload
      : Buffer.from(entry.payload, 'utf8');
    if (payload.length > MAX_ENTRY_PAYLOAD_BYTES) return undefined;
    total += payload.length;
    if (total > MAX_BATCH_PAYLOAD_BYTES) return undefined;
    frames.push(
      Buffer.from(`${entry.atMs} ${entry.kind} ${entry.source} ${payload.length}\n`, 'utf8'),
      payload,
    );
  }
  const result = await run(
    options,
    ['ledger-anchor-batch', '--prev', prev, '--seq', String(seq)],
    Buffer.concat(frames),
  );
  if (!result || result.code !== 0) return undefined;
  const lines = result.stdout.split('\n');
  if (lines[lines.length - 1] !== '') return undefined;
  lines.pop();
  if (lines.length !== entries.length) return undefined;
  const hashes: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^([0-9]+) ([a-f0-9]{64})$/.exec(lines[i]);
    if (!match || Number(match[1]) !== seq + i) return undefined;
    hashes.push(match[2]);
  }
  return hashes;
}

/** Provenance policy for a sensitive tool call. Fail-closed: any
 *  unavailability or malformed answer is `deny`. */
export async function provenancePolicy(
  tool: string,
  sources: ProvenanceSource[],
  options: NativeCoreOptions = {},
): Promise<PolicyDecision> {
  if (!sources.length) return 'deny';
  const result = await run(options, ['policy', '--tool', tool, '--sources', sources.join(',')]);
  const decision = result?.stdout.trim();
  return decision === 'allow' || decision === 'confirm' || decision === 'deny' ? decision : 'deny';
}

/**
 * Arabic-normalising BM25 over a caller-supplied corpus (notes/episodes,
 * not the full message history). `undefined` = unavailable, fall back
 * to the existing Postgres search.
 */
export async function nativeSearch(
  docs: Array<{ id: string; text: string }>,
  query: string,
  top = 10,
  options: NativeCoreOptions = {},
): Promise<Array<{ id: string; score: number }> | undefined> {
  const corpus = docs
    .map((doc) => `${doc.id.replace(/[\t\r\n]/g, ' ')}\t${doc.text.replace(/[\t\r\n]/g, ' ')}`)
    .join('\n');
  const result = await run(
    options,
    ['search', '--query', query, '--top', String(Math.min(Math.max(top, 1), 100))],
    corpus,
  );
  if (!result || result.code !== 0) return undefined;
  const hits: Array<{ id: string; score: number }> = [];
  for (const line of result.stdout.split('\n')) {
    if (!line) continue;
    const tab = line.lastIndexOf('\t');
    const score = tab > 0 ? Number(line.slice(tab + 1)) : Number.NaN;
    if (!Number.isFinite(score)) return undefined;
    hits.push({ id: line.slice(0, tab), score });
  }
  return hits;
}

/** Protocol string of the configured binary, or undefined. */
export async function nativeCoreVersion(
  options: NativeCoreOptions = {},
): Promise<string | undefined> {
  const result = await run(options, ['version']);
  const version = result?.stdout.trim();
  return result?.code === 0 && version === 'mute-core/1' ? version : undefined;
}
