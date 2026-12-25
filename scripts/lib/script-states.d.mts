// The module is a script, so the functions the tests import are declared here.
// Declaring them keeps the whole module from being checked as JavaScript.
export type ScriptRecord = { url: string; status?: number; failure?: string; finished?: boolean };
export type ScriptTree = { url: string; failed?: boolean; canceled?: boolean }[] | null;
export type ScriptState = { src: string; state: string; detail: string };

export declare function scriptStates(
  sources: string[],
  records: ScriptRecord[],
  tree?: ScriptTree,
): ScriptState[];

export declare function describeScripts(
  sources: string[],
  records: ScriptRecord[],
  tree?: ScriptTree,
): string;
