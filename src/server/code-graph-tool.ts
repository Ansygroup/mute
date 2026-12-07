import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CodeGraphParser, ParsedFile } from '../ports/code-graph.ts';
import type { Workspace, WorkspaceFileEntry } from '../ports/computer.ts';
import { untrustedBlock } from '../shared/untrusted.ts';
import {
  checkPath,
  checkRoot,
  codeGraphLimits,
  type CodeGraph,
  type CodeGraphParsedFile,
} from './code-graph.ts';

export const codeGraphToolLimits = {
  maxBytes: 512 * 1024,
  readsPerRun: 1500,
  batch: 400,
  parallel: 8,
  symbolsShown: 50,
} as const;

const sourceFile = /\.[cm]?[jt]sx?$/i;

const root = z.string().min(1).max(512);
const pathList = z.array(z.string().min(1).max(1024)).max(500);
const nameList = z.array(z.string().min(1).max(300)).max(200);

const codeGraphInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('index'), root }).strict(),
  z.object({ action: z.literal('update'), root }).strict(),
  z.object({ action: z.literal('stats'), root }).strict(),
  z
    .object({
      action: z.literal('query'),
      root,
      symbol: z.string().min(1).max(300).optional(),
      file: z.string().min(1).max(1024).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('map'),
      root,
      budget: z.number().int().min(200).max(8_000).optional(),
      focus: pathList.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('blast_radius'),
      root,
      paths: pathList.optional(),
      symbols: nameList.optional(),
      depth: z.number().int().min(1).max(codeGraphLimits.depth).optional(),
    })
    .strict(),
]);

export type CodeGraphToolDependencies = {
  graph: Pick<
    CodeGraph,
    | 'status'
    | 'plan'
    | 'replaceFiles'
    | 'symbols'
    | 'callers'
    | 'dependents'
    | 'tests'
    | 'blastRadius'
    | 'map'
  >;
  parser: CodeGraphParser;
  workspace: Pick<Workspace, 'listFiles' | 'readArtifact'>;
  threadId: string;
  folder: string;
  signal?: AbortSignal;
};

const shown = (source: string, value: unknown) => untrustedBlock(source, JSON.stringify(value));

function listedHash(entry: WorkspaceFileEntry) {
  return entry.sha256 ?? createHash('sha256').update(`too_large:${entry.size}`).digest('hex');
}

function storedFile(entry: WorkspaceFileEntry, parsed: ParsedFile): CodeGraphParsedFile {
  const fits = (value: string, max: number) => value.trim().length > 0 && value.length <= max;
  return {
    path: entry.path,
    sha256: listedHash(entry),
    size: entry.size,
    language: parsed.language.slice(0, 40) || 'none',
    status: parsed.status,
    test: parsed.isTestFile,
    symbols: parsed.symbols
      .filter((symbol) => fits(symbol.name, 300))
      .slice(0, codeGraphLimits.symbolsPerFile)
      .map(({ name, kind, lineStart, lineEnd, exported }) => ({
        name,
        kind,
        lineStart,
        lineEnd,
        exported,
      })),
    imports: parsed.imports
      .filter((entry) => entry.specifier.length <= 1024)
      .slice(0, codeGraphLimits.importsPerFile)
      .map((entry) => ({
        specifier: entry.specifier,
        names: (entry.names ?? [])
          .filter((name) => fits(name.imported, 300) && fits(name.local, 300))
          .slice(0, 1000),
      })),
    calls: parsed.calls
      .filter((call) => fits(call.callee, 300))
      .slice(0, codeGraphLimits.callsPerFile)
      .map((call) => ({
        name: call.callee,
        fromSymbol:
          call.enclosingSymbol && fits(call.enclosingSymbol, 300) ? call.enclosingSymbol : null,
      })),
  };
}

function plain(entry: WorkspaceFileEntry, status: ParsedFile['status'], language: string) {
  return storedFile(entry, {
    path: entry.path,
    language,
    status,
    symbols: [],
    imports: [],
    calls: [],
    tests: [],
    isTestFile: false,
  });
}

async function readOne(
  dependencies: CodeGraphToolDependencies,
  rootPath: string,
  entry: WorkspaceFileEntry,
) {
  if (entry.tooLarge) return plain(entry, 'too_large', 'none');
  if (!sourceFile.test(entry.path)) {
    const parsed = await dependencies.parser.parse(entry.path, '');
    return storedFile(entry, parsed);
  }
  let text: string;
  try {
    const bytes = await dependencies.workspace.readArtifact(
      dependencies.threadId,
      `${dependencies.folder}/${rootPath}/${entry.path}`,
      codeGraphToolLimits.maxBytes,
    );
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return plain(entry, 'failed', 'none');
  }
  return storedFile(entry, await dependencies.parser.parse(entry.path, text));
}

async function index(dependencies: CodeGraphToolDependencies, project: string, rootPath: string) {
  const { workspace, graph, signal } = dependencies;
  if (!workspace.listFiles)
    return 'The code graph cannot index here: this workspace cannot list files.';
  const listing = await workspace.listFiles(
    dependencies.threadId,
    `${dependencies.folder}/${rootPath}`,
    {
      maxFiles: codeGraphLimits.files,
      maxBytes: codeGraphToolLimits.maxBytes,
      signal,
    },
  );
  const byPath = new Map(listing.files.map((entry) => [entry.path, entry]));
  const planned = await graph.plan(
    project,
    rootPath,
    listing.files.map((entry) => ({
      path: entry.path,
      sha256: listedHash(entry),
      size: entry.size,
    })),
  );
  const todo = planned.changed.slice(0, codeGraphToolLimits.readsPerRun);
  const totals = { replaced: 0, removed: 0, symbols: 0, edges: 0, relinked: 0, fileCount: 0 };
  let removed = planned.removed;
  for (let start = 0; start === 0 || start < todo.length; start += codeGraphToolLimits.batch) {
    signal?.throwIfAborted();
    const part = todo.slice(start, start + codeGraphToolLimits.batch);
    const files: CodeGraphParsedFile[] = [];
    for (let at = 0; at < part.length; at += codeGraphToolLimits.parallel)
      files.push(
        ...(await Promise.all(
          part
            .slice(at, at + codeGraphToolLimits.parallel)
            .map((path) => readOne(dependencies, rootPath, byPath.get(path)!)),
        )),
      );
    const result = await graph.replaceFiles(
      project,
      rootPath,
      dependencies.threadId,
      files,
      removed,
    );
    removed = [];
    totals.replaced += result.replaced;
    totals.removed += result.removed;
    totals.symbols += result.symbols;
    totals.edges += result.edges;
    totals.relinked += result.relinked;
    totals.fileCount = result.fileCount;
  }
  return shown('code graph', {
    root: rootPath,
    listed: listing.files.length,
    listingTruncated: listing.truncated,
    changed: planned.changed.length,
    ...totals,
    remaining: planned.changed.length - todo.length,
    next:
      planned.changed.length > todo.length
        ? `Run update again to read the remaining ${planned.changed.length - todo.length} files.`
        : undefined,
  });
}

export async function useCodeGraph(
  dependencies: CodeGraphToolDependencies,
  project: string,
  raw: unknown,
) {
  const input = codeGraphInput.parse(raw);
  const rootPath = checkRoot(input.root);
  const { graph } = dependencies;
  if (input.action === 'index') return index(dependencies, project, rootPath);
  const status = await graph.status(project, rootPath);
  if (!status) return `Nothing is indexed for ${rootPath} yet. Run index {root} first.`;
  if (input.action === 'update') return index(dependencies, project, rootPath);
  if (input.action === 'stats') return shown('code graph', status);
  if (input.action === 'query') {
    if ((input.symbol === undefined) === (input.file === undefined))
      throw new Error('query needs exactly one of symbol or file.');
    if (input.symbol !== undefined)
      return shown('code graph', {
        symbols: await graph.symbols(
          project,
          rootPath,
          input.symbol,
          codeGraphToolLimits.symbolsShown,
        ),
        callers: await graph.callers(project, rootPath, input.symbol),
      });
    const file = checkPath(input.file);
    return shown('code graph', {
      file,
      dependents: await graph.dependents(project, rootPath, file),
      tests: await graph.tests(project, rootPath, [file]),
    });
  }
  if (input.action === 'map') {
    const focus = (input.focus ?? []).map((path) => checkPath(path));
    const result = await graph.map(project, rootPath, {
      ...(input.budget ? { budget: input.budget } : {}),
      ...(focus.length ? { focus } : {}),
    });
    return shown('code graph map', result);
  }
  const paths = (input.paths ?? []).map((path) => checkPath(path));
  return shown(
    'code graph',
    await graph.blastRadius(project, rootPath, {
      ...(paths.length ? { paths } : {}),
      ...(input.symbols?.length ? { symbols: input.symbols } : {}),
      ...(input.depth ? { depth: input.depth } : {}),
    }),
  );
}
