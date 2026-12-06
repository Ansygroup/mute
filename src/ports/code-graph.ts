export type CodeGraphFileStatus = 'parsed' | 'unparsed' | 'failed' | 'too_large';

export type CodeGraphSymbolKind =
  'function' | 'class' | 'method' | 'const' | 'interface' | 'type' | 'enum';

export type CodeGraphImportKind = 'static' | 'dynamic' | 'require' | 'reexport';

export interface CodeGraphSymbol {
  name: string;
  kind: CodeGraphSymbolKind;
  lineStart: number;
  lineEnd: number;
  exported: boolean;
}

export interface CodeGraphImportName {
  imported: string;
  local: string;
}

export interface CodeGraphImport {
  specifier: string;
  kind: CodeGraphImportKind;
  line: number;
  names?: CodeGraphImportName[];
}

export interface CodeGraphCall {
  callee: string;
  line: number;
  enclosingSymbol: string | null;
}

export interface CodeGraphTest {
  name: string;
  line: number;
}

export interface ParsedFile {
  path: string;
  language: string;
  status: CodeGraphFileStatus;
  symbols: CodeGraphSymbol[];
  imports: CodeGraphImport[];
  calls: CodeGraphCall[];
  tests: CodeGraphTest[];
  isTestFile: boolean;
}

export interface CodeGraphParser {
  parse(path: string, text: string): Promise<ParsedFile>;
}
