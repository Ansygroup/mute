// Declared here for the same reason `first-run-outcome.d.mts` is: the module is JavaScript because
// the walk runs it under plain node, and this is the surface the TypeScript tests read.
export declare const PAGE_ERROR_CAP_PREFIX: string;

export interface PageErrorsRead {
  /** False when the file is absent: the app never reached its first log line. */
  present: boolean;
  /** Entries recorded, not counting the cap line. */
  count: number;
  capped: boolean;
  /** The newest entries, for a run's evidence folder. */
  entries: string[];
  unreadable: string | null;
}

export declare function readPageErrors(path: string): Promise<PageErrorsRead>;

/** One sentence saying which of the three states the file is in, never mistakable for a clean page. */
export declare function pageErrorSummary(read: PageErrorsRead): string;
