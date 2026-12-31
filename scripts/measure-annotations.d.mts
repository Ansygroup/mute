// The exports the annotation test reads out of the script. The script runs under plain node in the
// measure workflow, so it stays JavaScript; this file is only what the type checker needs to see.
export interface Check {
  key: string | null;
  label: string;
  measured: string;
  ceiling: string;
  unit: string;
}
export const checks: Check[];
export const annotations: (
  numbers: Record<string, unknown> | null | undefined,
  mode: string,
) => string[];
export const modeOf: (file: string) => string;
