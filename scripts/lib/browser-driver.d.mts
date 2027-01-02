// The driver is a script, so the functions the tests import are declared here.
// Declaring them keeps the whole module from being checked as JavaScript.

/**
 * The script the composer dump evaluates in the page to name a connection state, as source text.
 * Exported so a test can run the same code against a fixture rather than a copy of it.
 */
export declare const PILL_MATCHER: string;
export declare function removeProfile(
  profile: string,
  options?: { attempts?: number; waitMs?: number; remove?: (target: string) => void },
): number;

export declare function openBrowser(options: {
  outDir: string;
  redact: (text: string) => string;
  carries: (text: string) => boolean;
  width?: number;
  height?: number;
  launchDeadlineMs?: number;
  launchAttempts?: number;
}): Promise<unknown>;

/**
 * The most the composer wait may ever be, however long the app's own startup was.
 * Declared here because the script is JavaScript: the test imports it and the declaration is what
 * makes the import a type error when the export is removed or renamed.
 */
export declare const composerCapMs: number;

/** The editor's budget: the app's own measured startup, floored at 15 s and capped at `composerCapMs`. */
export declare function composerBudget(options?: {
  timeoutMs?: number;
  runtimeMs?: number;
  capMs?: number;
}): number;

/** The wait after the composer's control was clicked, as a loop with no page in it. */
export declare function composerWait(options: {
  editable: () => Promise<string>;
  settling?: () => Promise<boolean>;
  budget: number;
  capMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  tickMs?: number;
}): Promise<{
  reached: boolean;
  selector?: string;
  reason?: 'timeout' | 'preparing';
  spentMs: number;
  preparingMs: number;
}>;
