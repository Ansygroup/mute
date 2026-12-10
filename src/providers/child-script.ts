import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess, serviceEnvironment, type ProcessOptions } from './process.ts';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/*
 * One place that starts a node program from a script, because starting one by
 * hand has now cost us two bugs of the same family:
 *
 * 1. `--input-type=module` travels in `process.execArgv`, and a fork inherits it.
 *    A fork that gets a file argument then dies in the module resolver before it
 *    runs a line (ERR_INPUT_TYPE_NOT_ALLOWED).
 * 2. A script written to a temporary directory has no `node_modules` above it, so
 *    a bare import in it (pg, tsx) is unresolvable from there: ERR_MODULE_NOT_FOUND.
 *
 * So the script goes in a fresh directory, a `node_modules` link to this
 * repository's packages sits beside it, and the program is started with the
 * arguments given here rather than with whatever the parent happened to carry.
 */
export interface ChildScriptOptions extends Omit<ProcessOptions, 'input'> {
  /** Arguments placed before the script path. Defaults to `--import tsx <file>`. */
  args?: (file: string) => string[];
  /** Extra environment on top of the service environment. */
  env?: NodeJS.ProcessEnv;
}

export async function runChildScript(
  script: string,
  options: ChildScriptOptions = {},
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const directory = await mkdtemp(join(tmpdir(), 'mute-child-'));
  const file = join(directory, 'child.mjs');
  await writeFile(file, script);
  await symlink(join(repositoryRoot, 'node_modules'), join(directory, 'node_modules'), 'dir');
  try {
    return await runProcess(
      process.execPath,
      options.args ? options.args(file) : ['--import', 'tsx', file],
      { ...options, env: { ...serviceEnvironment(), ...options.env } },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
