// The walk imports `run` from this module, and importing it made the type-check program read the
// whole release tool - which pulls `@electron/fuses` and `@electron/osx-sign` out of
// `desktop/package.json`, dependencies the check job does not install. This is the repository's own
// route for that (`browser-driver.d.mts`, `first-run-keyless.d.mts`, `first-run-outcome.d.mts`):
// declare the surface the importer uses, and leave the rest of the file to the jobs that run it.
export declare function run(
  command: string,
  args: string[],
  options?: {
    output?: 'combined' | 'stdout';
    timeout?: number;
    tee?: boolean;
    env?: NodeJS.ProcessEnv;
    cwd?: string;
  },
): Promise<string>;
