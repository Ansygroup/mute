import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { buildCodeMap } from './code-map.ts';
import { lockKey, lockSetup } from './locks.ts';
import { transaction } from './transaction.ts';

export const codeGraphFileStatuses = ['parsed', 'unparsed', 'failed', 'too_large'] as const;
export const codeGraphEdgeKinds = ['imports', 'calls', 'tests', 'declares'] as const;
export const codeGraphProvenances = ['extracted', 'inferred'] as const;

export type CodeGraphFileStatus = (typeof codeGraphFileStatuses)[number];
export type CodeGraphEdgeKind = (typeof codeGraphEdgeKinds)[number];
export type CodeGraphProvenance = (typeof codeGraphProvenances)[number];

export type CodeGraph = ReturnType<typeof createCodeGraph>;

export const codeGraphLimits = {
  files: 20_000,
  symbolsPerFile: 5000,
  importsPerFile: 2000,
  callsPerFile: 20_000,
  depth: 6,
  defaultDepth: 3,
  rows: 200,
} as const;

const unsafePath = /(^|\/)\.{1,2}(\/|$)|\/\/|\\|\0|^\/|\/$/;

function relativePath(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !unsafePath.test(value), {
      message: 'A path is relative, uses forward slashes and has no "." or ".." parts.',
    });
}

const projectKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, {
  message: 'A project key is 1 to 63 lowercase letters, digits or hyphens.',
});
const rootPath = relativePath(512);
const filePath = relativePath(1024);
const name = z.string().trim().min(1).max(300);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, { message: 'sha256 is 64 lowercase hex.' });
const size = z.number().int().min(0).max(2_147_483_647);
const threadId = z.string().trim().min(1).max(200);
const line = z.number().int().min(1).max(10_000_000);

const listedFile = z.object({ path: filePath, sha256, size }).strict();
const listedFiles = z.array(listedFile).max(codeGraphLimits.files);

const importName = z.union([
  name.transform((value) => ({ imported: value, local: value })),
  z.object({ imported: name, local: name }).strict(),
]);

const parsedFile = z
  .object({
    path: filePath,
    sha256,
    size,
    language: z.string().trim().min(1).max(40),
    status: z.enum(codeGraphFileStatuses),
    test: z.boolean().optional(),
    symbols: z
      .array(
        z
          .object({
            name,
            kind: z.string().trim().min(1).max(40),
            lineStart: line,
            lineEnd: line,
            exported: z.boolean().optional(),
          })
          .strict(),
      )
      .max(codeGraphLimits.symbolsPerFile)
      .default([]),
    imports: z
      .array(
        z
          .object({
            specifier: z.string().min(1).max(1024),
            names: z.array(importName).max(1000).default([]),
          })
          .strict(),
      )
      .max(codeGraphLimits.importsPerFile)
      .default([]),
    calls: z
      .array(z.object({ name, fromSymbol: name.nullable().optional() }).strict())
      .max(codeGraphLimits.callsPerFile)
      .default([]),
  })
  .strict();
const parsedFiles = z.array(parsedFile).max(codeGraphLimits.files);
const removedPaths = z.array(filePath).max(codeGraphLimits.files);

const blastInput = z
  .object({
    paths: z.array(filePath).max(500).optional(),
    symbols: z.array(name).max(200).optional(),
    depth: z.number().int().min(1).max(codeGraphLimits.depth).optional(),
  })
  .strict();

export type CodeGraphListedFile = z.input<typeof listedFile>;
export type CodeGraphParsedFile = z.input<typeof parsedFile>;
type ParsedFile = z.output<typeof parsedFile>;

export type CodeGraphSymbol = {
  path: string;
  name: string;
  kind: string;
  lineStart: number;
  lineEnd: number;
  exported: boolean;
};

export type CodeGraphEdge = {
  kind: CodeGraphEdgeKind;
  fromPath: string;
  fromSymbol: string | null;
  toPath: string | null;
  toName: string | null;
  provenance: CodeGraphProvenance;
  reason: string;
};

export type CodeGraphReach = {
  path: string;
  depth: number;
  hops: string[];
  provenance: CodeGraphProvenance;
  test: boolean;
};

export type CodeGraphResolution =
  | { kind: 'file'; path: string; provenance: CodeGraphProvenance }
  | { kind: 'package'; name: string }
  | { kind: 'missing' };

function failure(message: string) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
  throw failure(`${where}${issue?.message ?? 'Invalid input.'}`);
}

export function checkProject(project: unknown) {
  return parse(projectKey, project);
}

export function checkRoot(root: unknown) {
  return parse(rootPath, root);
}

export function checkPath(path: unknown) {
  return parse(filePath, path);
}

export function isTestPath(path: string) {
  return /(^|\/)(tests?|__tests__)\//.test(path) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
}

export function weakest(...values: CodeGraphProvenance[]): CodeGraphProvenance {
  return values.includes('inferred') ? 'inferred' : 'extracted';
}

const sourceExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
const swappedExtensions: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

function candidates(base: string) {
  const extension = posix.extname(base);
  const stem = extension ? base.slice(0, -extension.length) : base;
  const list = [base];
  for (const swapped of swappedExtensions[extension] ?? []) list.push(stem + swapped);
  for (const added of sourceExtensions) list.push(base + added);
  for (const added of sourceExtensions) list.push(`${base}/index${added}`);
  return [...new Set(list)];
}

export function resolveSpecifier(
  fromPath: string,
  specifier: string,
  indexed: ReadonlySet<string>,
): CodeGraphResolution {
  if (specifier.startsWith('/') || specifier.includes('\\') || specifier.includes('\0'))
    return { kind: 'missing' };
  const relative =
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../');
  if (!relative) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(specifier) && !specifier.startsWith('node:'))
      return { kind: 'missing' };
    return { kind: 'package', name: specifier };
  }
  const base = posix.normalize(posix.join(posix.dirname(fromPath), specifier)).replace(/\/$/, '');
  if (base === '.' || base === '..' || base.startsWith('../')) return { kind: 'missing' };
  if (indexed.has(base)) return { kind: 'file', path: base, provenance: 'extracted' };
  const found = candidates(base).filter((candidate) => indexed.has(candidate));
  if (!found.length) return { kind: 'missing' };
  return {
    kind: 'file',
    path: found[0]!,
    provenance: found.length === 1 ? 'extracted' : 'inferred',
  };
}

function importEdge(
  kind: 'imports' | 'tests',
  fromPath: string,
  specifier: string,
  resolution: CodeGraphResolution,
): CodeGraphEdge {
  if (resolution.kind === 'file')
    return {
      kind,
      fromPath,
      fromSymbol: null,
      toPath: resolution.path,
      toName: specifier,
      provenance: resolution.provenance,
      reason:
        resolution.provenance === 'inferred'
          ? 'relative import with more than one matching file'
          : kind === 'tests'
            ? 'test file imports module'
            : 'relative import',
    };
  return {
    kind,
    fromPath,
    fromSymbol: null,
    toPath: null,
    toName: specifier,
    provenance: 'inferred',
    reason: resolution.kind === 'package' ? 'package import' : 'unresolved import',
  };
}

export function buildFileGraph(raw: CodeGraphParsedFile, indexed: ReadonlySet<string>) {
  return fileGraph(parse(parsedFile, raw), indexed);
}

function fileGraph(file: ParsedFile, indexed: ReadonlySet<string>) {
  const symbols: CodeGraphSymbol[] = file.symbols.map((symbol) => ({
    path: file.path,
    name: symbol.name,
    kind: symbol.kind,
    lineStart: symbol.lineStart,
    lineEnd: Math.max(symbol.lineStart, symbol.lineEnd),
    exported: symbol.exported ?? false,
  }));
  const edges: CodeGraphEdge[] = [];
  const test = file.test ?? isTestPath(file.path);
  const bindings = new Map<string, { path: string; imported: string; specifier: string }>();
  for (const entry of file.imports) {
    const resolution = resolveSpecifier(file.path, entry.specifier, indexed);
    edges.push(importEdge('imports', file.path, entry.specifier, resolution));
    if (test && resolution.kind !== 'package')
      edges.push(importEdge('tests', file.path, entry.specifier, resolution));
    if (resolution.kind !== 'file') continue;
    for (const binding of entry.names)
      bindings.set(binding.local, {
        path: resolution.path,
        imported: binding.imported,
        specifier: entry.specifier,
      });
  }
  const declared = new Set(symbols.map((symbol) => symbol.name));
  const seen = new Set<string>();
  for (const call of file.calls) {
    const parts = call.name.split('.');
    const head = parts[0]!;
    const fromSymbol = call.fromSymbol ?? null;
    let edge: CodeGraphEdge | undefined;
    if (parts.length === 1 && declared.has(head))
      edge = {
        kind: 'calls',
        fromPath: file.path,
        fromSymbol,
        toPath: file.path,
        toName: head,
        provenance: 'inferred',
        reason: 'same-file name',
      };
    else if (bindings.has(head)) {
      const binding = bindings.get(head)!;
      const target = parts.length > 1 ? parts.at(-1)! : binding.imported;
      edge = {
        kind: 'calls',
        fromPath: file.path,
        fromSymbol,
        toPath: binding.path,
        toName: target,
        provenance: 'inferred',
        reason: `imported name from ${binding.specifier}`.slice(0, 300),
      };
    }
    if (!edge) continue;
    const key = `${edge.fromSymbol}\0${edge.toPath}\0${edge.toName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push(edge);
  }
  return { file, symbols, edges };
}

export type CodeGraphReachRow = {
  path: string;
  depth: number;
  weakest: CodeGraphProvenance;
  via: string | null;
};

export function reachRows(
  rows: CodeGraphReachRow[],
  testPaths: ReadonlySet<string>,
  limit: number = codeGraphLimits.rows,
) {
  const byKey = new Map<string, CodeGraphReachRow>();
  const best = new Map<string, CodeGraphReachRow>();
  for (const row of rows) {
    byKey.set(`${row.path}\0${row.depth}\0${row.weakest}`, row);
    const current = best.get(row.path);
    if (
      !current ||
      row.depth < current.depth ||
      (row.depth === current.depth && current.weakest === 'inferred' && row.weakest === 'extracted')
    )
      best.set(row.path, row);
  }
  function parent(row: CodeGraphReachRow, via: string) {
    const strong = byKey.get(`${via}\0${row.depth - 1}\0extracted`);
    if (strong || row.weakest === 'extracted') return strong;
    return byKey.get(`${via}\0${row.depth - 1}\0inferred`);
  }
  function hops(row: CodeGraphReachRow) {
    const trail = [row.path];
    let at: CodeGraphReachRow | undefined = row;
    while (at && at.via !== null && at.depth > 0) {
      trail.push(at.via);
      at = parent(at, at.via);
    }
    return trail.reverse();
  }
  const found: CodeGraphReach[] = [...best.values()]
    .filter((row) => row.depth > 0)
    .sort((a, b) => a.depth - b.depth || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((row) => ({
      path: row.path,
      depth: row.depth,
      hops: hops(row),
      provenance: row.weakest,
      test: testPaths.has(row.path) || isTestPath(row.path),
    }));
  return { rows: found.slice(0, limit), truncated: found.length > limit };
}

type FileRow = { path: string; sha256: string; status: CodeGraphFileStatus };

const chunkSize = 2000;

function chunks<T>(values: T[]) {
  const list: T[][] = [];
  for (let index = 0; index < values.length; index += chunkSize)
    list.push(values.slice(index, index + chunkSize));
  return list;
}

export function createCodeGraph(pool: Pool, ownerId: string) {
  let initialized: Promise<unknown> | undefined;

  async function ready() {
    initialized ??= transaction(async (client) => {
      await lockSetup(client, 'code-graph');
      await client.query(
        `CREATE TABLE IF NOT EXISTS code_graph_roots (
          owner_id text NOT NULL, project text NOT NULL, root text NOT NULL,
          thread_id text NOT NULL,
          indexed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
          file_count integer NOT NULL DEFAULT 0,
          PRIMARY KEY (owner_id,project,root)
        )`,
      );
      await client.query(
        `CREATE TABLE IF NOT EXISTS code_graph_files (
          owner_id text NOT NULL, project text NOT NULL, root text NOT NULL, path text NOT NULL,
          sha256 char(64) NOT NULL, size integer NOT NULL, language text NOT NULL,
          status text NOT NULL CHECK (status IN ('parsed','unparsed','failed','too_large')),
          parsed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
          PRIMARY KEY (owner_id,project,root,path)
        )`,
      );
      await client.query(
        `CREATE TABLE IF NOT EXISTS code_graph_symbols (
          id uuid PRIMARY KEY, owner_id text NOT NULL, project text NOT NULL, root text NOT NULL,
          path text NOT NULL, name text NOT NULL, kind text NOT NULL,
          line_start integer NOT NULL, line_end integer NOT NULL,
          exported boolean NOT NULL DEFAULT false
        )`,
      );
      await client.query(
        `CREATE TABLE IF NOT EXISTS code_graph_edges (
          id uuid PRIMARY KEY, owner_id text NOT NULL, project text NOT NULL, root text NOT NULL,
          kind text NOT NULL CHECK (kind IN ('imports','calls','tests','declares')),
          from_path text NOT NULL, from_symbol text, to_path text, to_name text,
          provenance text NOT NULL CHECK (provenance IN ('extracted','inferred')),
          reason text NOT NULL DEFAULT ''
        )`,
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS code_graph_symbols_name ON code_graph_symbols(owner_id,project,root,name)',
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS code_graph_symbols_path ON code_graph_symbols(owner_id,project,root,path)',
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS code_graph_edges_to_path ON code_graph_edges(owner_id,project,root,to_path)',
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS code_graph_edges_to_name ON code_graph_edges(owner_id,project,root,to_name)',
      );
      await client.query(
        'CREATE INDEX IF NOT EXISTS code_graph_edges_from_path ON code_graph_edges(owner_id,project,root,from_path)',
      );
    }, pool).catch((error: unknown) => {
      initialized = undefined;
      throw error;
    });
    await initialized;
  }

  function scope(project: string, root: string) {
    return [ownerId, checkProject(project), checkRoot(root)] as const;
  }

  async function status(project: string, root: string) {
    const key = scope(project, root);
    await ready();
    const result = await pool.query<{
      thread_id: string;
      indexed_at: Date;
      file_count: number;
      parsed: number;
      unparsed: number;
      failed: number;
      too_large: number;
      symbols: number;
      edges: number;
    }>(
      `SELECT r.thread_id,r.indexed_at,r.file_count,
        (SELECT count(*)::int FROM code_graph_files f WHERE f.owner_id=$1 AND f.project=$2 AND f.root=$3 AND f.status='parsed') AS parsed,
        (SELECT count(*)::int FROM code_graph_files f WHERE f.owner_id=$1 AND f.project=$2 AND f.root=$3 AND f.status='unparsed') AS unparsed,
        (SELECT count(*)::int FROM code_graph_files f WHERE f.owner_id=$1 AND f.project=$2 AND f.root=$3 AND f.status='failed') AS failed,
        (SELECT count(*)::int FROM code_graph_files f WHERE f.owner_id=$1 AND f.project=$2 AND f.root=$3 AND f.status='too_large') AS too_large,
        (SELECT count(*)::int FROM code_graph_symbols s WHERE s.owner_id=$1 AND s.project=$2 AND s.root=$3) AS symbols,
        (SELECT count(*)::int FROM code_graph_edges e WHERE e.owner_id=$1 AND e.project=$2 AND e.root=$3) AS edges
       FROM code_graph_roots r WHERE r.owner_id=$1 AND r.project=$2 AND r.root=$3`,
      [...key],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    return {
      project: key[1],
      root: key[2],
      threadId: row.thread_id,
      indexedAt: row.indexed_at.toISOString(),
      fileCount: row.file_count,
      files: {
        parsed: row.parsed,
        unparsed: row.unparsed,
        failed: row.failed,
        tooLarge: row.too_large,
      },
      symbols: row.symbols,
      edges: row.edges,
    };
  }

  async function plan(project: string, root: string, raw: unknown) {
    const key = scope(project, root);
    const listed = parse(listedFiles, raw);
    await ready();
    const result = await pool.query<FileRow>(
      'SELECT path,sha256,status FROM code_graph_files WHERE owner_id=$1 AND project=$2 AND root=$3',
      [...key],
    );
    const stored = new Map(result.rows.map((row) => [row.path, row.sha256]));
    const seen = new Set<string>();
    const changed: string[] = [];
    for (const file of listed) {
      if (seen.has(file.path)) throw failure(`Listed twice: ${file.path}`);
      seen.add(file.path);
      if (stored.get(file.path) !== file.sha256) changed.push(file.path);
    }
    const removed = [...stored.keys()].filter((path) => !seen.has(path));
    return { changed: changed.sort(), removed: removed.sort() };
  }

  async function insertSymbols(
    client: PoolClient,
    key: readonly string[],
    rows: CodeGraphSymbol[],
  ) {
    for (const part of chunks(rows))
      await client.query(
        `INSERT INTO code_graph_symbols(id,owner_id,project,root,path,name,kind,line_start,line_end,exported)
         SELECT id,$1,$2,$3,path,name,kind,line_start,line_end,exported
         FROM unnest($4::uuid[],$5::text[],$6::text[],$7::text[],$8::int[],$9::int[],$10::boolean[])
           AS t(id,path,name,kind,line_start,line_end,exported)`,
        [
          ...key,
          part.map(() => randomUUID()),
          part.map((row) => row.path),
          part.map((row) => row.name),
          part.map((row) => row.kind),
          part.map((row) => row.lineStart),
          part.map((row) => row.lineEnd),
          part.map((row) => row.exported),
        ],
      );
  }

  async function insertEdges(client: PoolClient, key: readonly string[], rows: CodeGraphEdge[]) {
    for (const part of chunks(rows))
      await client.query(
        `INSERT INTO code_graph_edges(id,owner_id,project,root,kind,from_path,from_symbol,to_path,to_name,provenance,reason)
         SELECT id,$1,$2,$3,kind,from_path,from_symbol,to_path,to_name,provenance,reason
         FROM unnest($4::uuid[],$5::text[],$6::text[],$7::text[],$8::text[],$9::text[],$10::text[],$11::text[])
           AS t(id,kind,from_path,from_symbol,to_path,to_name,provenance,reason)`,
        [
          ...key,
          part.map(() => randomUUID()),
          part.map((row) => row.kind),
          part.map((row) => row.fromPath),
          part.map((row) => row.fromSymbol),
          part.map((row) => row.toPath),
          part.map((row) => row.toName),
          part.map((row) => row.provenance),
          part.map((row) => row.reason),
        ],
      );
  }

  async function replaceFiles(
    project: string,
    root: string,
    thread: string,
    files: unknown,
    removed: unknown = [],
  ) {
    const key = scope(project, root);
    const indexingThread = parse(threadId, thread);
    const batch = parse(parsedFiles, files);
    const gone = parse(removedPaths, removed);
    const paths = batch.map((file) => file.path);
    if (new Set(paths).size !== paths.length) throw failure('A file is listed twice.');
    if (gone.some((path) => paths.includes(path)))
      throw failure('A file cannot be both replaced and removed.');
    await ready();
    return transaction(async (client) => {
      await lockKey(client, `code-graph:${key.join(':')}`);
      const touched = [...paths, ...gone];
      await client.query(
        'DELETE FROM code_graph_symbols WHERE owner_id=$1 AND project=$2 AND root=$3 AND path=ANY($4::text[])',
        [...key, touched],
      );
      await client.query(
        'DELETE FROM code_graph_edges WHERE owner_id=$1 AND project=$2 AND root=$3 AND from_path=ANY($4::text[])',
        [...key, touched],
      );
      await client.query(
        'DELETE FROM code_graph_files WHERE owner_id=$1 AND project=$2 AND root=$3 AND path=ANY($4::text[])',
        [...key, gone],
      );
      for (const part of chunks(batch))
        await client.query(
          `INSERT INTO code_graph_files(owner_id,project,root,path,sha256,size,language,status)
           SELECT $1,$2,$3,path,sha256,size,language,status
           FROM unnest($4::text[],$5::text[],$6::int[],$7::text[],$8::text[]) AS t(path,sha256,size,language,status)
           ON CONFLICT (owner_id,project,root,path) DO UPDATE SET sha256=excluded.sha256,size=excluded.size,
             language=excluded.language,status=excluded.status,parsed_at=clock_timestamp()`,
          [
            ...key,
            part.map((file) => file.path),
            part.map((file) => file.sha256),
            part.map((file) => file.size),
            part.map((file) => file.language),
            part.map((file) => file.status),
          ],
        );
      const indexed = new Set(
        (
          await client.query<{ path: string }>(
            'SELECT path FROM code_graph_files WHERE owner_id=$1 AND project=$2 AND root=$3',
            [...key],
          )
        ).rows.map((row) => row.path),
      );
      const symbols: CodeGraphSymbol[] = [];
      const edges: CodeGraphEdge[] = [];
      for (const file of batch) {
        if (file.status !== 'parsed') continue;
        const graph = fileGraph(file, indexed);
        symbols.push(...graph.symbols);
        edges.push(...graph.edges);
      }
      await insertSymbols(client, key, symbols);
      await insertEdges(client, key, edges);
      await client.query(
        `UPDATE code_graph_edges SET to_path=NULL,provenance='inferred',reason='unresolved import'
         WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind IN ('imports','tests') AND to_path=ANY($4::text[])`,
        [...key, gone],
      );
      await client.query(
        `UPDATE code_graph_edges SET to_path=NULL
         WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind='calls' AND to_path=ANY($4::text[])`,
        [...key, gone],
      );
      const open = await client.query<{
        id: string;
        from_path: string;
        to_name: string;
        kind: string;
      }>(
        `SELECT id,from_path,to_name,kind FROM code_graph_edges
         WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind IN ('imports','tests')
           AND to_path IS NULL AND reason='unresolved import' AND NOT from_path=ANY($4::text[])`,
        [...key, paths],
      );
      const fixed = open.rows.flatMap((row) => {
        const resolution = resolveSpecifier(row.from_path, row.to_name, indexed);
        if (resolution.kind !== 'file') return [];
        const edge = importEdge(
          row.kind === 'tests' ? 'tests' : 'imports',
          row.from_path,
          row.to_name,
          resolution,
        );
        return [
          {
            id: row.id,
            from: row.from_path,
            path: edge.toPath,
            provenance: edge.provenance,
            reason: edge.reason,
            calls: `imported name from ${row.to_name}`.slice(0, 300),
          },
        ];
      });
      for (const part of chunks(fixed))
        await client.query(
          `UPDATE code_graph_edges e SET to_path=t.path,provenance=t.provenance,reason=t.reason
           FROM unnest($4::uuid[],$5::text[],$6::text[],$7::text[]) AS t(id,path,provenance,reason)
           WHERE e.owner_id=$1 AND e.project=$2 AND e.root=$3 AND e.id=t.id`,
          [
            ...key,
            part.map((row) => row.id),
            part.map((row) => row.path),
            part.map((row) => row.provenance),
            part.map((row) => row.reason),
          ],
        );
      for (const part of chunks(fixed))
        await client.query(
          `UPDATE code_graph_edges e SET to_path=t.path
           FROM unnest($4::text[],$5::text[],$6::text[]) AS t(from_path,path,reason)
           WHERE e.owner_id=$1 AND e.project=$2 AND e.root=$3 AND e.kind='calls' AND e.to_path IS NULL
             AND e.from_path=t.from_path AND e.reason=t.reason`,
          [
            ...key,
            part.map((row) => row.from),
            part.map((row) => row.path),
            part.map((row) => row.calls),
          ],
        );
      await client.query(
        `INSERT INTO code_graph_roots(owner_id,project,root,thread_id,file_count) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT (owner_id,project,root) DO UPDATE SET thread_id=excluded.thread_id,
           file_count=excluded.file_count,indexed_at=clock_timestamp()`,
        [...key, indexingThread, indexed.size],
      );
      return {
        replaced: paths.length,
        removed: gone.length,
        symbols: symbols.length,
        edges: edges.length,
        relinked: fixed.length,
        fileCount: indexed.size,
      };
    }, pool);
  }

  async function symbols(project: string, root: string, query: string, limit = 50) {
    const key = scope(project, root);
    const text = parse(name, query);
    const max = parse(z.number().int().min(1).max(codeGraphLimits.rows), limit);
    await ready();
    const pattern = `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const result = await pool.query<{
      path: string;
      name: string;
      kind: string;
      line_start: number;
      line_end: number;
      exported: boolean;
    }>(
      `SELECT path,name,kind,line_start,line_end,exported FROM code_graph_symbols
       WHERE owner_id=$1 AND project=$2 AND root=$3 AND name ILIKE $4
       ORDER BY (name=$5) DESC,name COLLATE "C",path COLLATE "C",line_start LIMIT $6`,
      [...key, pattern, text, max],
    );
    return result.rows.map((row) => ({
      path: row.path,
      name: row.name,
      kind: row.kind,
      lineStart: row.line_start,
      lineEnd: row.line_end,
      exported: row.exported,
    }));
  }

  async function callers(project: string, root: string, symbol: string, path?: string) {
    const key = scope(project, root);
    const target = parse(name, symbol);
    const where = path === undefined ? null : checkPath(path);
    await ready();
    const result = await pool.query<{
      from_path: string;
      from_symbol: string | null;
      to_path: string;
      provenance: CodeGraphProvenance;
      reason: string;
    }>(
      `SELECT from_path,from_symbol,to_path,provenance,reason FROM code_graph_edges
       WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind='calls' AND to_name=$4
         AND to_path IS NOT NULL AND ($5::text IS NULL OR to_path=$5)
       ORDER BY from_path COLLATE "C",from_symbol COLLATE "C" NULLS FIRST LIMIT $6`,
      [...key, target, where, codeGraphLimits.rows],
    );
    return result.rows.map((row) => ({
      path: row.from_path,
      symbol: row.from_symbol,
      target: row.to_path,
      provenance: row.provenance,
      reason: row.reason,
    }));
  }

  async function dependents(project: string, root: string, path: string) {
    const key = scope(project, root);
    const target = checkPath(path);
    await ready();
    const result = await pool.query<{
      from_path: string;
      provenance: CodeGraphProvenance;
      reason: string;
    }>(
      `SELECT from_path,provenance,reason FROM (
         SELECT DISTINCT ON (from_path) from_path,provenance,reason FROM code_graph_edges
         WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind='imports' AND to_path=$4
         ORDER BY from_path,provenance
       ) d ORDER BY from_path COLLATE "C" LIMIT $5`,
      [...key, target, codeGraphLimits.rows],
    );
    return result.rows.map((row) => ({
      path: row.from_path,
      provenance: row.provenance,
      reason: row.reason,
    }));
  }

  async function tests(project: string, root: string, raw: unknown) {
    const key = scope(project, root);
    const targets = parse(z.array(filePath).min(1).max(500), raw);
    await ready();
    const result = await pool.query<{
      from_path: string;
      to_path: string;
      provenance: CodeGraphProvenance;
    }>(
      `SELECT from_path,to_path,provenance FROM (
         SELECT DISTINCT ON (from_path,to_path) from_path,to_path,provenance FROM code_graph_edges
         WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind='tests' AND to_path=ANY($4::text[])
         ORDER BY from_path,to_path,provenance
       ) d ORDER BY from_path COLLATE "C",to_path COLLATE "C" LIMIT $5`,
      [...key, targets, codeGraphLimits.rows],
    );
    return result.rows.map((row) => ({
      test: row.from_path,
      path: row.to_path,
      provenance: row.provenance,
    }));
  }

  async function blastRadius(project: string, root: string, raw: unknown) {
    const key = scope(project, root);
    const input = parse(blastInput, raw);
    const paths = [...new Set(input.paths ?? [])];
    const names = [...new Set(input.symbols ?? [])];
    if (!paths.length && !names.length) throw failure('Give at least one path or symbol.');
    const depth = input.depth ?? codeGraphLimits.defaultDepth;
    await ready();
    const walked = await pool.query<CodeGraphReachRow>(
      `WITH RECURSIVE links AS MATERIALIZED (
         SELECT from_path,to_path,
           CASE WHEN bool_or(provenance='extracted') THEN 'extracted' ELSE 'inferred' END AS provenance
         FROM code_graph_edges
         WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind IN ('imports','calls','tests')
           AND to_path IS NOT NULL AND from_path<>to_path
         GROUP BY from_path,to_path
       ), declared AS (
         SELECT DISTINCT path FROM code_graph_symbols
         WHERE owner_id=$1 AND project=$2 AND root=$3 AND name=ANY($5::text[])
       ), reach(path,depth,weakest,via,walk) AS (
         SELECT p,0,'extracted'::text,NULL::text,true FROM unnest($4::text[]) AS p
         UNION
         SELECT path,0,'extracted'::text,NULL::text,false FROM declared
         UNION
         SELECT e.from_path,1,e.provenance,e.to_path,true FROM code_graph_edges e
         WHERE e.owner_id=$1 AND e.project=$2 AND e.root=$3 AND e.kind='calls'
           AND e.to_name=ANY($5::text[]) AND e.to_path IN (SELECT path FROM declared)
           AND e.from_path<>e.to_path
         UNION
         SELECT l.from_path,r.depth+1,
           CASE WHEN r.weakest='inferred' OR l.provenance='inferred' THEN 'inferred' ELSE 'extracted' END,
           r.path,true
         FROM reach r JOIN links l ON l.to_path=r.path
         WHERE r.walk AND r.depth<$6
       )
       SELECT path,depth,weakest,via FROM reach LIMIT 50000`,
      [...key, paths, names, depth],
    );
    const testFiles = await pool.query<{ from_path: string }>(
      `SELECT DISTINCT from_path FROM code_graph_edges
       WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind='tests'`,
      [...key],
    );
    const seeds = new Set(paths);
    const reached = reachRows(
      walked.rows.filter((row) => !(seeds.has(row.path) && row.depth > 0)),
      new Set(testFiles.rows.map((row) => row.from_path)),
    );
    const files = await pool.query<{ path: string; status: CodeGraphFileStatus }>(
      'SELECT path,status FROM code_graph_files WHERE owner_id=$1 AND project=$2 AND root=$3 AND path=ANY($4::text[])',
      [...key, paths],
    );
    const known = new Map(files.rows.map((row) => [row.path, row.status]));
    const unparsed = paths
      .filter((path) => known.get(path) !== 'parsed')
      .sort()
      .map((path) => ({ path, status: known.get(path) ?? ('missing' as const) }));
    return {
      depth,
      rows: reached.rows,
      truncated: reached.truncated || walked.rows.length >= 50_000,
      unparsed,
    };
  }

  async function map(
    project: string,
    root: string,
    options: { budget?: number; focus?: string[] } = {},
  ) {
    const key = scope(project, root);
    await ready();
    const files = await pool.query<{ path: string; size: number }>(
      `SELECT path,size FROM code_graph_files
       WHERE owner_id=$1 AND project=$2 AND root=$3 AND status='parsed' ORDER BY path`,
      [...key],
    );
    const symbols = await pool.query<{
      path: string;
      name: string;
      kind: string;
      exported: boolean;
    }>(
      `SELECT path,name,kind,exported FROM code_graph_symbols
       WHERE owner_id=$1 AND project=$2 AND root=$3 ORDER BY path,line_start`,
      [...key],
    );
    const edges = await pool.query<{ kind: string; from_path: string; to_path: string | null }>(
      `SELECT kind,from_path,to_path FROM code_graph_edges
       WHERE owner_id=$1 AND project=$2 AND root=$3 AND kind IN ('imports','tests')`,
      [...key],
    );
    return buildCodeMap(
      {
        files: files.rows,
        symbols: symbols.rows,
        edges: edges.rows.map((row) => ({
          kind: row.kind,
          fromPath: row.from_path,
          toPath: row.to_path,
        })),
      },
      {
        budget: options.budget ?? 2_000,
        ...(options.focus?.length ? { focus: options.focus } : {}),
      },
    );
  }

  return {
    ready,
    status,
    plan,
    replaceFiles,
    symbols,
    callers,
    dependents,
    tests,
    blastRadius,
    map,
  };
}
