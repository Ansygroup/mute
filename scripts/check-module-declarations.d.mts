// The checker is a script, so the functions its own test imports are declared here - which is also
// the rule it enforces, applied to itself.
export type MissingDeclaration = {
  file: string;
  line: number;
  specifier: string;
  expected: string;
};

export declare function moduleImports(
  text: string,
): { specifier: string; line: number; silenced: boolean }[];
export declare function missingDeclarations(root: string): MissingDeclaration[];
