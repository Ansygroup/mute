// The driver is a script, so the functions the tests and the walk scripts use are declared here.
// Declaring them keeps the whole module from being checked as JavaScript, and it is also the surface
// a caller can see: a method the driver returns but this file does not name is a method the harness
// cannot call without a type error, which is how the missing `attachTo` below went unnoticed.

export declare function removeProfile(
  profile: string,
  options?: { attempts?: number; waitMs?: number; remove?: (target: string) => void },
): number;

/** What a page evaluation may return: the driver passes the value straight through. */
export type Evaluated<T = unknown> = T;

/** One press the walk made, and the step it was on. */
export interface WalkPress {
  label?: string;
  step?: string;
}

export interface WalkResult {
  reached: boolean;
  steps?: string[];
  presses?: WalkPress[];
  attempts?: unknown[];
  frames?: unknown[];
}

export interface DrivenBrowser {
  evaluate<T = unknown>(expression: string): Promise<Evaluated<T>>;
  shot(name: string): Promise<void>;
  close(): Promise<void> | void;
  reload(): Promise<void>;
  reattach(): Promise<void>;
  patchAccount(change: Record<string, unknown>): Promise<boolean>;
  visibleText(): Promise<string>;
  composer(): Promise<string>;
  openComposer(timeoutMs?: number): Promise<string>;
  typeMessage(text: string): Promise<unknown>;
  submitMessage(): Promise<unknown>;
  onboardingStep(): Promise<unknown>;
  pressOnward(...args: unknown[]): Promise<unknown>;
  walkSteps(options: { until: () => Promise<boolean>; timeoutMs?: number }): Promise<WalkResult>;
  /** What the page reported to the console and the network, as the driver recorded it. */
  met(): { console?: string[]; requests?: unknown[] };
  diagnostics(...args: unknown[]): Promise<unknown>;
  waitForText(needle: string, label?: string): Promise<string>;
  clickSelector(selector: string): Promise<void>;
  clickText(label: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
}

export declare function openBrowser(options: {
  outDir: string;
  redact: (text: string) => string;
  carries: (text: string) => boolean;
  /** Attach to an app that is already listening on this debugging port instead of launching one. */
  attachTo?: number;
  /** The page the driver should treat as the app's own, by URL prefix. */
  pageUrlPrefix?: string;
  width?: number;
  height?: number;
  launchDeadlineMs?: number;
  launchAttempts?: number;
}): Promise<DrivenBrowser>;
