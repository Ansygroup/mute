// The self-host bundle is a script, not part of the typecheck project, so the function its test
// imports is declared here - the same way the scripts under scripts/lib/ are.
export declare function imageIdentities(
  file: string,
  references: string[],
  options: { architecture: string; revision: string },
): Promise<Array<{ reference: string; config: string; target: string }>>;
