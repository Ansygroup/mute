// The copy list the packaged engine reads. The script stays JavaScript because the desktop build
// runs it under plain node; this file is only what the type checker needs to see.
export const engineSourcePaths: string[];
export const engineSourceBuiltPaths: string[];
export const engineSourcePathsFor: (platform?: string) => string[];
