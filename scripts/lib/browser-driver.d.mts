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
