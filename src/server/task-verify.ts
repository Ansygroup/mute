import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { promisify } from 'node:util';
import { pathsInText } from './project-extract.ts';

/*
 * A review that reads words can be fooled by words. Before a finish note counts, the parts of it a
 * machine can check are checked: a file it names has to exist and to have been touched during the
 * task, a commit it names has to be in the repo, and a claim that the tests ran is only run again
 * when the project says how. Everything that fails comes back as a defect, which the review turns
 * into the next pass's brief. Nothing here is expensive: no suite runs unless the note claims one.
 */

const run = promisify(execFile);

export const fileSlackMs = 5 * 60_000;
export const testTimeoutMs = 120_000;
export const checkLimit = 10;

export type ClaimDefect = { code: string; detail: string };

const commitish = /\b[0-9a-f]{7,40}\b/g;
const claimsTests =
  /(\b\d+\s*(?:tests?|passing|passed|green)\b)|(\btests?\b[^.\n]{0,40}\b(?:pass|passed|fails?|failing|green|ran|run)\b)/i;

export function claimsTestsRan(text: string) {
  return claimsTests.test(text);
}

function inside(workspace: string, path: string) {
  const full = resolve(workspace, path);
  return full === workspace || full.startsWith(`${workspace}/`) ? full : undefined;
}

export async function verifyClaims(input: {
  result: string;
  workspace: string;
  since: number;
  until?: number;
  touched?: readonly string[];
  testCommand?: string;
  git?: (args: string[], cwd: string) => Promise<boolean>;
  tests?: (command: string, cwd: string) => Promise<{ ok: boolean; output?: string }>;
}): Promise<ClaimDefect[]> {
  const defects: ClaimDefect[] = [];
  const touched = new Set((input.touched ?? []).map((path) => path.replace(/^\.\//, '')));
  for (const path of pathsInText(input.result, checkLimit)) {
    const clean = path.replace(/^\.\//, '');
    const full = isAbsolute(clean) ? clean : inside(input.workspace, clean);
    if (!full) continue;
    if (touched.has(clean)) continue;
    let at: number;
    try {
      at = (await stat(full)).mtimeMs;
    } catch {
      defects.push({ code: 'file-missing', detail: `${path} is not there.` });
      continue;
    }
    if (at < input.since - fileSlackMs)
      defects.push({
        code: 'file-untouched',
        detail: `${path} was not touched during this task.`,
      });
  }

  const git =
    input.git ??
    (async (args: string[], cwd: string) => {
      try {
        await run('git', args, { cwd, timeout: 15_000 });
        return true;
      } catch {
        return false;
      }
    });
  const commits = [...new Set([...input.result.matchAll(commitish)].map((match) => match[0]))];
  // No repository, no commit claim to check: an id in the note is not a missing commit.
  if (commits.length && (await git(['rev-parse', '--is-inside-work-tree'], input.workspace))) {
    for (const commit of commits.slice(0, 5)) {
      if (await git(['cat-file', '-e', `${commit}^{commit}`], input.workspace)) continue;
      defects.push({ code: 'commit-missing', detail: `Commit ${commit} is not in the repo.` });
    }
  }

  const command = input.testCommand?.trim();
  if (command && claimsTestsRan(input.result)) {
    const tests =
      input.tests ??
      (async (line: string, cwd: string) => {
        try {
          await run('/bin/sh', ['-c', line], { cwd, timeout: testTimeoutMs, maxBuffer: 1 << 20 });
          return { ok: true };
        } catch (error) {
          const output = (error as { stderr?: string }).stderr ?? String(error);
          return { ok: false, output: output.slice(-400) };
        }
      });
    const outcome = await tests(command, input.workspace);
    if (!outcome.ok)
      defects.push({
        code: 'tests-failed',
        detail: `The note says the tests ran, and "${command}" did not pass.${outcome.output ? ` ${outcome.output}` : ''}`,
      });
  }
  return defects;
}
