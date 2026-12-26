// The exports the licence-exit test reads out of the script. The script runs under plain node,
// so it stays JavaScript; this file is only what the type checker needs to see.
export type LicenceClass = 'derived-base' | 'own' | 'third-party-dependency' | 'unknown';

export interface LicenceRule {
  path?: string;
  prefix?: string;
  class: string;
  source: string;
  licence: string;
  evidence: string;
  obligation: string;
}

// Input stays loose on purpose: the manifest is untrusted data, and validateManifest is the
// check that refuses a rule without evidence. The output records below are the precise part.
export interface LicenceManifest {
  rules: Array<Partial<LicenceRule> & Record<string, unknown>>;
  dependencyLicences?: Record<string, { licence?: string; evidence?: string }>;
}

export interface ClassifiedPath {
  path: string;
  class: LicenceClass;
  source: string | null;
  licence: string | null;
  evidence: string | null;
  obligation: string;
}

export interface PackageRecord {
  path: string;
  name: string | null;
  declaredLicence: string | null;
}

export interface DependencyRecord {
  name: string;
  range: string;
  field: string;
  manifestPath: string;
  class: 'third-party-dependency';
  licence: string | null;
  evidence: string | null;
  obligation: string;
}

export interface Obligation {
  class: LicenceClass;
  source: string | null;
  licence: string | null;
  obligation: string;
  files: number;
  lines: number;
}

export interface InventoryResult {
  ok: boolean;
  problems: string[];
  byClass: Record<LicenceClass, { files: number; lines: number }>;
  totalFiles: number;
  totalLines: number;
  classified: Array<ClassifiedPath & { lines: number }>;
  unknownFiles: string[];
  packages: PackageRecord[];
  dependencies: DependencyRecord[];
  unknownDependencies: string[];
  obligations: Obligation[];
  licenceFree: boolean;
}

export const classes: LicenceClass[];
export const packageManifestPaths: string[];
export const normalisePath: (path: string) => string;
export const validateManifest: (manifest: unknown) => string[];
export const classifyPath: (path: string, manifest: LicenceManifest) => ClassifiedPath;
export const collectDependencies: (
  packageManifests: Array<{ path: string; json: unknown }>,
  manifest: LicenceManifest,
) => { packages: PackageRecord[]; dependencies: DependencyRecord[] };
export const inventory: (input: {
  files: Array<{ path: string; lines?: number }>;
  manifest: LicenceManifest;
  packageManifests?: Array<{ path: string; json: unknown }>;
}) => InventoryResult;
export const formatReport: (result: InventoryResult) => string;
export const readTree: (root: string) => Array<{ path: string; lines: number }>;
