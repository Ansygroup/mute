export declare const ENV_PREFIX: string;
export declare const DEPRECATED_ENV_PREFIX: string;
export declare function applyEnvNamespace(
  env?: Record<string, string | undefined>,
  warn?: (line: string) => void,
): string[];
