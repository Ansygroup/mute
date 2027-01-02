import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';

/**
 * One row per check in `scripts/`, naming the input that must make it refuse.
 *
 * A check exists to refuse something. One that cannot be made to refuse is not a check, it is a
 * sentence, and the night this table was written there were four of those in one night: a money
 * gate that missed a renamed action, an approval card that showed one command and ran two, an
 * evidence gate that went green on an empty body, and a screenshot guard that read one filename
 * and reported the absence of the window. Every one was found by running the gate on a real input,
 * and none by reading it.
 *
 * A row is one of three things:
 *
 *   table   the input is a value the check takes, so the loop builds that value and runs the check
 *           on it. `message` is the line the refusal has to carry, because a check that dies for
 *           any reason at all would otherwise satisfy the row.
 *   file    a test already makes it refuse, named here. The row is a pointer, not the proof; the
 *           named file is where the assertion lives.
 *   exempt  the input is this repository or this machine rather than a value a test can hand over,
 *           with the reason written down.
 *
 * The completeness test at the bottom is the part that keeps this from drifting: a check with no
 * row fails, and a row naming a check that is gone fails too. Without it this table would rot the
 * same way the gates did, quietly, one added check at a time.
 */

type Outcome = { status: number | null; output: string };

function run(
  script: string,
  options: { args?: string[]; cwd?: string; env?: Record<string, string> } = {},
): Outcome {
  const result = spawnSync(process.execPath, [resolve(script), ...(options.args ?? [])], {
    cwd: options.cwd,
    encoding: 'utf8',
    env: { ...process.env, ...options.env },
  });
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

/* The four files `scripts/check-release-promotion.mjs` reads for a release: the release as the API returns
 * it, and one manifest per platform. Small numbers, because what is being proven is the refusal and
 * not the arithmetic. */
const PROMOTE_COMMIT = 'fe6fb2b041d8d1fa05bce4a3c71be3c066cff0f7';
function promoteFixture(options: { drop?: string; source?: string } = {}): Record<string, string> {
  const assets = [
    ['mute-Setup-x64.exe', 1000, `sha256:${'a'.repeat(64)}`],
    ['mute-Runtime-win32-x64.tar.gz.part1', 2000, `sha256:${'c'.repeat(64)}`],
    ['mute-Runtime-win32-x64.tar.gz.part2', 1000, `sha256:${'d'.repeat(64)}`],
    ['mute-linux-x64.tar.gz.part1', 2000, `sha256:${'f'.repeat(64)}`],
    ['mute-linux-x64.tar.gz.part2', 1000, `sha256:${'1'.repeat(64)}`],
    ['SHA256SUMS-win32-x64', 385, 'sha256:5'],
    ['SHA256SUMS-linux-x64', 88, 'sha256:6'],
  ]
    .filter(([name]) => name !== options.drop)
    .map(([name, size, digest]) => ({ name, size, digest, browser_download_url: 'unused' }));
  const source = options.source ?? PROMOTE_COMMIT;
  return {
    'release.json': JSON.stringify({ id: 42, tag_name: 'mute-v0.10.33', prerelease: true, assets }),
    'release-win32-x64.json': JSON.stringify({
      version: '0.10.33',
      source,
      platform: 'win32-x64',
      signing: { mode: 'unsigned' },
      installer: { file: 'mute-Setup-x64.exe', bytes: 1000, sha256: 'a'.repeat(64) },
      runtime: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 3000, sha256: 'b'.repeat(64) },
    }),
    'runtime-release.json': JSON.stringify({
      version: 1,
      platform: 'win32-x64',
      archive: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 3000, sha256: 'b'.repeat(64) },
      installer: { file: 'mute-Setup-x64.exe', bytes: 1000, sha256: 'a'.repeat(64) },
      parts: [
        { path: 'mute-Runtime-win32-x64.tar.gz.part1', bytes: 2000 },
        { path: 'mute-Runtime-win32-x64.tar.gz.part2', bytes: 1000 },
      ],
    }),
    'release-linux-x64.json': JSON.stringify({
      version: 1,
      platform: 'linux-x64',
      release: '0.10.33',
      source,
      archive: { file: 'mute-linux-x64.tar.gz', bytes: 3000, sha256: 'e'.repeat(64) },
    }),
    'SHA256SUMS-win32-x64': [
      `${'a'.repeat(64)}  mute-Setup-x64.exe`,
      `${'b'.repeat(64)}  mute-Runtime-win32-x64.tar.gz`,
      `${'c'.repeat(64)}  mute-Runtime-win32-x64.tar.gz.part1`,
      `${'d'.repeat(64)}  mute-Runtime-win32-x64.tar.gz.part2`,
      '',
    ].join('\n'),
    'SHA256SUMS-linux-x64': `${'e'.repeat(64)}  mute-linux-x64.tar.gz\n`,
    'runs.json': JSON.stringify({
      workflow_runs: [
        { id: 53212307747, head_sha: PROMOTE_COMMIT, status: 'completed', conclusion: 'success' },
      ],
    }),
    'artifacts.json': JSON.stringify({
      artifacts: [
        { name: 'windows-installer', size_in_bytes: 2316761999 },
        { name: 'windows-first-run-voice', size_in_bytes: 3536528 },
      ],
    }),
  };
}

/* The release page's inputs are the same release and the same manifests, plus the entry the
 * generator wrote. It refuses on a platform that is missing, on parts that are not the pack, and on an
 * entry generated for another build - each of which used to be a page that said something untrue. */
function composeFixture(): Record<string, string> {
  return {
    ...promoteFixture(),
    'release-notes.md': `## 0.10.33 - 2027-01-01\n\n### Fixes\n\n- **desktop:** Something. [commit](https://example.invalid) (5ff4d6f)\n\n<details>\n<summary>Build details</summary>\n\nSource: \`${PROMOTE_COMMIT}\`\nPrevious release: \`mute-v0.10.32\`\n\n</details>\n`,
  };
}

function composeArgs(root: string): string[] {
  return [
    '--tag',
    'mute-v0.10.33',
    '--source',
    PROMOTE_COMMIT,
    '--release',
    join(root, 'release.json'),
    '--assets',
    root,
    '--notes',
    join(root, 'release-notes.md'),
    '--out',
    join(root, 'body.md'),
  ];
}

function promoteArgs(root: string): string[] {
  return [
    'mute-v0.10.33',
    '--release',
    join(root, 'release.json'),
    '--assets',
    root,
    '--commit',
    PROMOTE_COMMIT,
    '--runs',
    join(root, 'runs.json'),
    '--artifacts',
    join(root, 'artifacts.json'),
  ];
}

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'gate-red-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

type Row =
  | {
      script: string;
      red: string;
      message: RegExp;
      refuses: () => Outcome;
      accepts?: () => Outcome;
      note?: string;
    }
  | { script: string; provenBy: string }
  | { script: string; exempt: string };

const ROWS: Row[] = [
  {
    script: 'scripts/check-architecture.mjs',
    red: 'a file in the web layer importing the server',
    message: /crosses the web boundary/,
    refuses: () =>
      run('scripts/check-architecture.mjs', {
        cwd: tree({
          'src/web/leak.ts':
            "import { pool } from '../server/db.ts';\nexport const leaked = pool;\n",
        }),
      }),
    accepts: () => run('scripts/check-architecture.mjs'),
  },
  {
    script: 'scripts/check-skill-citations.mjs',
    red: 'a skill citing a path that does not exist',
    message: /docs\/contribute\/missing\.md/,
    refuses: () =>
      run('scripts/check-skill-citations.mjs', {
        args: [
          tree({
            'docs/README.md': '# docs\n',
            '.agents/skills/probe/SKILL.md':
              '---\nname: probe\ndescription: a probe for the gate table\n---\n\nRead `docs/contribute/missing.md` first.\n',
          }),
        ],
      }),
    accepts: () => run('scripts/check-skill-citations.mjs', { args: ['.'] }),
  },
  {
    script: 'scripts/check-engine-source.mjs',
    red: 'a copied module importing one the package does not carry',
    message: /which the package does not carry/,
    refuses: () =>
      run('scripts/check-engine-source.mjs', {
        args: [
          '--root',
          tree({
            'desktop/scripts/engine-source.mjs':
              "export const engineSourcePaths = ['desktop/main/a.mjs'];\nexport function engineSourcePathsFor() {\n  return engineSourcePaths;\n}\n",
            'desktop/main/a.mjs': "import { b } from './b.mjs';\nexport const a = b;\n",
          }),
        ],
      }),
    accepts: () =>
      run('scripts/check-engine-source.mjs', {
        args: [
          '--root',
          tree({
            'desktop/scripts/engine-source.mjs':
              "export const engineSourcePaths = ['desktop/main/a.mjs', 'desktop/main/b.mjs'];\nexport function engineSourcePathsFor() {\n  return engineSourcePaths;\n}\n",
            'desktop/main/a.mjs': "import { b } from './b.mjs';\nexport const a = b;\n",
            'desktop/main/b.mjs': 'export const b = 1;\n',
          }),
        ],
      }),
  },
  {
    script: 'scripts/check-build-trigger.mjs',
    provenBy: 'tests/build-trigger.test.ts',
  },
  {
    script: 'scripts/check-format.mjs',
    red: 'no base commit to diff against, the case it was written to fail instead of checking nothing',
    message: /needs a base commit/,
    refuses: () =>
      run('scripts/check-format.mjs', { cwd: tree({ 'README.md': '# not a repository\n' }) }),
    accepts: () => {
      const root = tree({ 'README.md': '# nothing changed\n' });
      const git = (args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
      git(['init', '-q']);
      git(['add', '.']);
      git([
        '-c',
        'user.email=gate@example.invalid',
        '-c',
        'user.name=gate',
        'commit',
        '-qm',
        'one file',
      ]);
      return run('scripts/check-format.mjs', { cwd: root, env: { FORMAT_BASE: 'HEAD' } });
    },
  },
  {
    script: 'scripts/check-local.mjs',
    red: 'a directory that is not the repository, where every step prints nothing',
    message: /output=EMPTY/,
    refuses: () =>
      run('scripts/check-local.mjs', { cwd: tree({ 'README.md': '# not a repository\n' }) }),
    note: 'No accepting run here: green is the whole local suite on this repository, and `pnpm check:local` is the run that shows it.',
  },
  {
    script: 'scripts/check-module-declarations.mjs',
    provenBy: 'tests/check-module-declarations.test.ts',
  },
  {
    script: 'scripts/check-shard-coverage.mjs',
    provenBy: 'tests/check-shard-coverage.test.ts',
  },
  {
    script: 'scripts/ci-code-scope.mjs',
    provenBy: 'tests/ci-code-scope.test.ts',
  },
  {
    script: 'scripts/pr-evidence.ts',
    provenBy: 'tests/pr-evidence.test.ts',
  },
  {
    script: 'scripts/check-capabilities.mjs',
    exempt:
      'its input is the committed catalog and the tests in place, resolved from the script’s own location, so no value a test supplies makes it refuse. The red is an edit to docs/capabilities/catalog.json.',
  },
  {
    script: 'scripts/check-craft-bridge.mjs',
    exempt:
      'it starts the bridge with npx, which fetches the pinned supergateway and needs the Craft CLI on PATH; CI has neither, which its own header says. tests/craft-bridge.test.ts pins the command it runs but does not make the check refuse.',
  },
  {
    script: 'scripts/check-desktop-hand.mjs',
    exempt:
      'it needs a DeskDive built from source and a display, which its own header gives as the reason it is a script rather than a test.',
  },
  {
    script: 'scripts/check-guide-scripts.mjs',
    exempt:
      'it reads six files out of the working tree and cross-checks all of them. A fixture that satisfied it would be a copy of the repository, and it would break every time the check grew a seventh file.',
  },
  {
    script: 'scripts/check-task-workspace.mjs',
    exempt:
      'it builds a folder with the real writer and compares it to a page in this tree, so the input it takes is the tree. The writer’s red cases are in tests/task-workspace.test.ts.',
  },
  /*
   * The release promotion gate. A release becomes `latest` only when every platform's assets are on
   * it, and these rows are what stops it becoming a sentence: an incomplete release and a stale one
   * both have to refuse, and the complete one has to pass.
   *
   * The good case's real proof is in `tests/promote-release.test.ts`: it runs a stub server and
   * asserts the PATCH that arrives there is `{prerelease:false, make_latest:true}`. The row here
   * proves the decision; that file proves the request.
   */
  {
    script: 'scripts/compose-release-body.mjs',
    red: 'a release with no manifest for one of its platforms',
    message: /the Linux manifest release-linux-x64\.json is not there/,
    refuses: () =>
      run('scripts/compose-release-body.mjs', {
        args: (() => {
          const root = tree(composeFixture());
          rmSync(join(root, 'release-linux-x64.json'), { force: true });
          return composeArgs(root);
        })(),
      }),
    accepts: () =>
      run('scripts/compose-release-body.mjs', { args: composeArgs(tree(composeFixture())) }),
    note:
      'tests/compose-release-body.test.ts carries the rest: parts that are not the pack, an entry ' +
      'generated for another version, and a manifest built from another commit all refuse',
  },
  {
    script: 'scripts/check-previous-release.mjs',
    red: 'a promoted release whose tag is not a version',
    message: /is not a version \(mute-vX\.Y\.Z\)/,
    refuses: () => {
      const root = tree({
        'releases.json': JSON.stringify([
          { tag_name: 'mute-v0.10.32', draft: false, prerelease: false },
          { tag_name: 'mute-v0.11.0-rc', draft: false, prerelease: false },
        ]),
      });
      return run('scripts/check-previous-release.mjs', {
        args: ['--version', '0.10.33', '--releases', join(root, 'releases.json')],
      });
    },
    accepts: () => {
      const root = tree({
        'releases.json': JSON.stringify([
          { tag_name: 'mute-v0.10.32', draft: false, prerelease: false },
        ]),
      });
      return run('scripts/check-previous-release.mjs', {
        args: ['--version', '0.10.33', '--releases', join(root, 'releases.json')],
      });
    },
    note:
      'tests/check-previous-release.test.ts carries the rest: a release list that is not JSON ' +
      'refuses as a read failure and never as "there is no promoted release", and a draft or a ' +
      'prerelease is not a baseline however high its tag',
  },
  {
    script: 'scripts/check-release-promotion.mjs',
    red: "a release that is missing one platform's asset",
    message: /must not be promoted/,
    refuses: () => {
      const root = tree(promoteFixture({ drop: 'mute-linux-x64.tar.gz.part2' }));
      return run('scripts/check-release-promotion.mjs', { args: promoteArgs(root) });
    },
    accepts: () => {
      const root = tree(promoteFixture());
      return run('scripts/check-release-promotion.mjs', { args: promoteArgs(root) });
    },
    note:
      'tests/promote-release.test.ts carries the rest: a stale release refuses, and the good one ' +
      'sends {prerelease:false, make_latest:true} to a stub server that asserts it received it',
  },
];

for (const row of ROWS) {
  if ('provenBy' in row) {
    test(`${row.script} is refused by ${row.provenBy}`, () => {
      assert.ok(existsSync(row.provenBy), `${row.provenBy} is gone`);
      assert.ok(
        readFileSync(row.provenBy, 'utf8').includes(basename(row.script)),
        `${row.provenBy} no longer names ${row.script}, so the row points at nothing`,
      );
    });
    continue;
  }
  if ('exempt' in row) {
    test(`${row.script} is exempt from the table, and says why`, () => {
      assert.ok(existsSync(row.script), `${row.script} is gone`);
      assert.ok(row.exempt.length > 40, 'an exemption is a reason, not a shrug');
    });
    continue;
  }
  test(`${row.script} refuses ${row.red}`, () => {
    const refused = row.refuses();
    assert.notEqual(refused.status, 0, `${row.script} accepted ${row.red}`);
    assert.match(refused.output, row.message, `${row.script} refused for some other reason`);
    if (row.accepts) {
      const accepted = row.accepts();
      assert.equal(
        accepted.status,
        0,
        `${row.script} refuses the case it exists to accept:\n${accepted.output}`,
      );
    }
  });
}

test('every check and composer in scripts/ has a row, and no row names one that is gone', () => {
  const onDisk = [
    ...readdirSync('scripts')
      .filter((name) => /^(check|compose)-.*\.mjs$/.test(name))
      .map((name) => `scripts/${name}`),
    'scripts/ci-code-scope.mjs',
    'scripts/pr-evidence.ts',
  ].sort();
  assert.deepEqual(
    ROWS.map((row) => row.script).sort(),
    onDisk,
    'a check with no row, or a row with no check',
  );
});
