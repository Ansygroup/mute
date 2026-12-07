/**
 * A repository map: one line per file, ranked by how much of the repo leans on it.
 *
 * The map is built only from what the code graph already stores (files, symbols, edges).
 * It adds no parser, no service and no dependency. The point is to let a task see the
 * shape of a repository without reading every file: the map costs a fixed token budget,
 * reading everything costs the sum of the file sizes.
 */

export type CodeMapFile = { path: string; size: number };

export type CodeMapSymbol = {
  path: string;
  name: string;
  kind: string;
  exported: boolean;
};

export type CodeMapEdge = {
  kind: string;
  fromPath: string;
  toPath: string | null;
};

export type CodeMapInput = {
  files: CodeMapFile[];
  symbols: CodeMapSymbol[];
  edges: CodeMapEdge[];
};

export type CodeMapOptions = {
  budget: number;
  focus?: string[];
  symbolsPerFile?: number;
};

export type CodeMapEntry = {
  path: string;
  importedBy: number;
  symbols: string[];
  tokens: number;
};

export type CodeMap = {
  text: string;
  tokens: number;
  files: number;
  omitted: number;
  budget: number;
  totalTokens: number;
};

/** The repo's own token estimate: `ceil(chars / 3.5)`. */
export function estimateTokens(text: string) {
  return Math.ceil(text.length / 3.5);
}

const importKinds = new Set(['imports', 'tests']);
const testFile = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;

/**
 * Rank files by how many files import them, then by exported symbols, then by size.
 * Tests rank below source of the same weight: they lean on the code, not the other way round.
 */
export function rankFiles(input: CodeMapInput, focus: string[] = []) {
  const importedBy = new Map<string, number>();
  for (const edge of input.edges) {
    if (!importKinds.has(edge.kind) || !edge.toPath || edge.toPath === edge.fromPath) continue;
    importedBy.set(edge.toPath, (importedBy.get(edge.toPath) ?? 0) + 1);
  }
  const exported = new Map<string, string[]>();
  for (const symbol of input.symbols) {
    if (!symbol.exported) continue;
    const list = exported.get(symbol.path) ?? [];
    list.push(symbol.name);
    exported.set(symbol.path, list);
  }
  const focused = new Set(focus);
  return input.files
    .map((file) => {
      const imports = importedBy.get(file.path) ?? 0;
      const names = exported.get(file.path) ?? [];
      const weight = imports * 4 + names.length - (testFile.test(file.path) ? 2 : 0);
      return {
        path: file.path,
        importedBy: imports,
        symbols: names,
        tokens: Math.ceil(file.size / 3.5),
        weight: weight + (focused.has(file.path) ? 1_000_000 : 0),
      };
    })
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        b.importedBy - a.importedBy ||
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );
}

/** Build a map whose text fits `budget` tokens (measured with `estimateTokens`). */
export function buildCodeMap(input: CodeMapInput, options: CodeMapOptions): CodeMap {
  const budget = Math.max(1, Math.floor(options.budget));
  const symbolsPerFile = Math.max(0, options.symbolsPerFile ?? 3);
  const ranked = rankFiles(input, options.focus);
  const totalTokens = ranked.reduce((total, entry) => total + entry.tokens, 0);
  const lines: string[] = [];
  const entries: CodeMapEntry[] = [];
  for (const entry of ranked) {
    const shown = entry.symbols.slice(0, symbolsPerFile);
    const line =
      shown.length || entry.importedBy
        ? `${entry.path}  ←${entry.importedBy}  ${shown.join(',')}`
        : entry.path;
    const next = [...lines, line].join('\n');
    if (estimateTokens(next) > budget) break;
    lines.push(line);
    entries.push({
      path: entry.path,
      importedBy: entry.importedBy,
      symbols: shown,
      tokens: entry.tokens,
    });
  }
  const text = lines.join('\n');
  return {
    text,
    tokens: estimateTokens(text),
    files: entries.length,
    omitted: ranked.length - entries.length,
    budget,
    totalTokens,
  };
}
