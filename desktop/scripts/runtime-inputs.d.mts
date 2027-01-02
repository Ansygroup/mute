// What the runtime-inputs scan exports. The script stays JavaScript because the desktop build runs
// it under plain node; this file is only what the type checker needs to see, and `scope` refuses a
// test that imports a script with no declaration beside it.
export const browserEntries: string[];
export const browserTools: string[];
export function browserInputs(root?: string): Promise<{ sources: string[]; packages: string[] }>;
export function runtimePlatform(env?: NodeJS.ProcessEnv): string;
export function runtimeInputs(platform?: string): Promise<[string, string][]>;
