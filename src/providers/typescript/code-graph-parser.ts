import type {
  CodeGraphCall,
  CodeGraphImport,
  CodeGraphImportName,
  CodeGraphParser,
  CodeGraphSymbol,
  CodeGraphSymbolKind,
  CodeGraphTest,
  ParsedFile,
} from '../../ports/code-graph.ts';

type Ts = typeof import('typescript');
type Node = import('typescript').Node;
type SourceFile = import('typescript').SourceFile;
type ImportClause = import('typescript').ImportClause;

export const codeGraphMaxBytes = 512 * 1024;

const languages: Record<string, [string, 'TS' | 'TSX' | 'JS' | 'JSX']> = {
  '.ts': ['typescript', 'TS'],
  '.mts': ['typescript', 'TS'],
  '.cts': ['typescript', 'TS'],
  '.tsx': ['tsx', 'TSX'],
  '.js': ['javascript', 'JS'],
  '.mjs': ['javascript', 'JS'],
  '.cjs': ['javascript', 'JS'],
  '.jsx': ['jsx', 'JSX'],
};

const testCallees = new Set(['test', 'it', 'describe']);

let loaded: Promise<Ts> | undefined;
const typescript = () =>
  (loaded ??= import('typescript').then(
    (module) => (module as unknown as { default?: Ts }).default ?? module,
  ));

const extensionOf = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
};

export const isCodeGraphTestFile = (path: string) =>
  /(?:^|\/)(?:tests?|__tests__)\//.test(path) || /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(path);

function extract(ts: Ts, source: SourceFile) {
  const symbols: CodeGraphSymbol[] = [];
  const imports: CodeGraphImport[] = [];
  const calls: CodeGraphCall[] = [];
  const tests: CodeGraphTest[] = [];
  const localExports = new Set<string>();
  const topLevel = new Map<string, CodeGraphSymbol[]>();
  const enclosing: string[] = [];
  const line = (position: number) => source.getLineAndCharacterOfPosition(position).line + 1;
  const literal = (node: Node | undefined) =>
    node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : undefined;
  const exported = (node: Node) =>
    ts.canHaveModifiers(node) &&
    Boolean(ts.getModifiers(node)?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword));
  const add = (node: Node, name: string, kind: CodeGraphSymbolKind, isExported: boolean) => {
    const symbol = {
      name,
      kind,
      lineStart: line(node.getStart(source)),
      lineEnd: line(node.end),
      exported: isExported,
    };
    symbols.push(symbol);
    if (node.parent === source || node.parent?.parent?.parent === source)
      topLevel.set(name, [...(topLevel.get(name) ?? []), symbol]);
    return symbol;
  };
  const calleeName = (node: Node): string | undefined => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return node.text;
    if (node.kind === ts.SyntaxKind.ThisKeyword) return 'this';
    if (node.kind === ts.SyntaxKind.SuperKeyword) return 'super';
    if (ts.isPropertyAccessExpression(node)) {
      const owner = calleeName(node.expression);
      return owner && `${owner}.${node.name.text}`;
    }
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node))
      return calleeName(node.expression);
    return undefined;
  };
  const importNames = (clause: ImportClause | undefined) => {
    const names: CodeGraphImportName[] = [];
    if (!clause) return names;
    if (clause.name) names.push({ imported: 'default', local: clause.name.text });
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings))
      names.push({ imported: '*', local: bindings.name.text });
    else if (bindings)
      for (const item of bindings.elements)
        names.push({ imported: (item.propertyName ?? item.name).text, local: item.name.text });
    return names;
  };
  const within = (name: string | undefined, node: Node) => {
    if (name) enclosing.push(name);
    ts.forEachChild(node, visit);
    if (name) enclosing.pop();
  };
  function visit(node: Node): void {
    if (ts.isImportDeclaration(node)) {
      const specifier = literal(node.moduleSpecifier);
      if (specifier !== undefined) {
        const names = importNames(node.importClause);
        imports.push({
          specifier,
          kind: 'static',
          line: line(node.getStart(source)),
          ...(names.length ? { names } : {}),
        });
      }
      return;
    }
    if (ts.isExportDeclaration(node)) {
      const specifier = literal(node.moduleSpecifier);
      if (specifier !== undefined)
        imports.push({ specifier, kind: 'reexport', line: line(node.getStart(source)) });
      else if (node.exportClause && ts.isNamedExports(node.exportClause))
        for (const item of node.exportClause.elements)
          localExports.add((item.propertyName ?? item.name).text);
      return;
    }
    if (ts.isExportAssignment(node)) {
      if (ts.isIdentifier(node.expression)) localExports.add(node.expression.text);
      ts.forEachChild(node, visit);
      return;
    }
    if (ts.isImportEqualsDeclaration(node)) {
      if (ts.isExternalModuleReference(node.moduleReference)) {
        const specifier = literal(node.moduleReference.expression);
        if (specifier !== undefined)
          imports.push({ specifier, kind: 'require', line: line(node.getStart(source)) });
      }
      return;
    }
    if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      const specifier = ts.isLiteralTypeNode(argument) ? literal(argument.literal) : undefined;
      if (specifier !== undefined)
        imports.push({ specifier, kind: 'static', line: line(node.getStart(source)) });
      ts.forEachChild(node, visit);
      return;
    }
    if (ts.isFunctionDeclaration(node)) {
      const name = node.name?.text ?? 'default';
      if (node.body) add(node, name, 'function', exported(node));
      within(name, node);
      return;
    }
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const name = node.name?.text ?? (ts.isClassDeclaration(node) ? 'default' : undefined);
      if (name) add(node, name, 'class', ts.isClassDeclaration(node) && exported(node));
      within(name, node);
      return;
    }
    if (
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    ) {
      const owner = ts.isClassLike(node.parent) ? node.parent.name?.text : undefined;
      const member = ts.isConstructorDeclaration(node)
        ? 'constructor'
        : ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name)
          ? node.name.text
          : undefined;
      const name = owner && member ? `${owner}.${member}` : undefined;
      if (name && ts.isClassLike(node.parent)) add(node, name, 'method', false);
      within(name ?? enclosing.at(-1), node);
      return;
    }
    if (ts.isInterfaceDeclaration(node)) {
      add(node, node.name.text, 'interface', exported(node));
      return;
    }
    if (ts.isTypeAliasDeclaration(node)) {
      add(node, node.name.text, 'type', exported(node));
      ts.forEachChild(node, visit);
      return;
    }
    if (ts.isEnumDeclaration(node)) {
      add(node, node.name.text, 'enum', exported(node));
      ts.forEachChild(node, visit);
      return;
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      ts.isVariableDeclarationList(node.parent) &&
      node.parent.flags & ts.NodeFlags.Const &&
      ts.isVariableStatement(node.parent.parent) &&
      node.parent.parent.parent === source
    ) {
      const initializer = node.initializer;
      const callable =
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer));
      const isExported = exported(node.parent.parent);
      if (callable || isExported) {
        add(node, node.name.text, callable ? 'function' : 'const', isExported);
        within(node.name.text, node);
        return;
      }
    }
    if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const specifier = literal(first);
        if (specifier !== undefined)
          imports.push({ specifier, kind: 'dynamic', line: line(node.getStart(source)) });
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        node.arguments.length === 1 &&
        literal(first) !== undefined
      ) {
        imports.push({
          specifier: literal(first) ?? '',
          kind: 'require',
          line: line(node.getStart(source)),
        });
      } else {
        const callee = calleeName(node.expression);
        if (callee) {
          const at = line(node.getStart(source));
          calls.push({ callee, line: at, enclosingSymbol: enclosing.at(-1) ?? null });
          const name = literal(first);
          if (testCallees.has(callee.split('.')[0]) && name !== undefined)
            tests.push({ name, line: at });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  for (const name of localExports)
    for (const symbol of topLevel.get(name) ?? []) symbol.exported = true;
  return { symbols, imports, calls, tests };
}

export function typescriptCodeGraphParser(): CodeGraphParser {
  return {
    parse: async (path, text) => {
      const extension = extensionOf(path);
      const known = languages[extension];
      const empty = {
        path,
        language: known?.[0] ?? (extension.slice(1) || 'none'),
        symbols: [],
        imports: [],
        calls: [],
        tests: [],
        isTestFile: isCodeGraphTestFile(path),
      };
      if (!known) return { ...empty, status: 'unparsed' };
      if (Buffer.byteLength(text, 'utf8') > codeGraphMaxBytes)
        return { ...empty, status: 'too_large' };
      const ts = await typescript();
      try {
        const source = ts.createSourceFile(
          path,
          text,
          ts.ScriptTarget.Latest,
          true,
          ts.ScriptKind[known[1]],
        );
        const diagnostics = (source as unknown as { parseDiagnostics?: readonly unknown[] })
          .parseDiagnostics;
        if (diagnostics?.length) return { ...empty, status: 'failed' };
        return { ...empty, status: 'parsed', ...extract(ts, source) } satisfies ParsedFile;
      } catch {
        return { ...empty, status: 'failed' };
      }
    },
  };
}
