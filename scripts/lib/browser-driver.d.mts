// The driver is a script, so the functions the tests import are declared here.
// Declaring them keeps the whole module from being checked as JavaScript.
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
