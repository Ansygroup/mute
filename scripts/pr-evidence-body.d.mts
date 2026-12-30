export declare const BEGIN: string;
export declare const END: string;
export declare const REQUIRED_CHECKS: string[];

export interface CheckRun {
  name: string;
  status: string;
  conclusion: string | null;
  started_at?: string;
}

export interface Conclusion {
  name: string;
  status: string;
  conclusion: string | null;
}

export interface ManifestMove {
  moved: { name: string; from: string; to: string }[];
  added: string[];
  removed: string[];
}

export interface Evidence {
  verification: string;
  adversarial: string;
}

export declare function requiredConclusions(checkRuns: CheckRun[]): Conclusion[];

export declare function manifestMove(baseText: string, headText: string): ManifestMove;

export declare function composeEvidence(input: {
  repo: string;
  pr: number;
  headSha: string;
  baseSha: string;
  conclusions: Conclusion[];
  files: string[];
  moves: ManifestMove;
}): Evidence;

export declare function block(evidence: Evidence): string;

export declare function replaceBlock(body: string, next: string): string;
