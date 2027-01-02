import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const inputs = [
  '.dockerignore',
  'Dockerfile.workspace',
  'Dockerfile.browser',
  'pnpm-workspace.yaml',
  'desktop/pnpm-lock.yaml',
  'desktop/pnpm-workspace.yaml',
  'desktop/runtime/downloads.json',
  'desktop/scripts/build-lima.mjs',
  'desktop/scripts/check-browser-image.mjs',
  'desktop/scripts/empty-entitlements.plist',
  'desktop/scripts/lima-entitlements.plist',
  'desktop/scripts/patch-osx-sign.mjs',
  'desktop/scripts/prepare-runtime.mjs',
  'desktop/scripts/release-tools.mjs',
  'desktop/scripts/runtime-build-lock.json',
  'desktop/scripts/runtime-pack.mjs',
  'desktop/runtime/assets.mjs',
  'src/providers/container-browser/chromium.sh',
  'src/providers/container-browser/xvfb.sh',
  'src/providers/docker/install-rtk.sh',
  'src/providers/docker/save-video.py',
  'src/providers/docker/video-edit.sh',
  'src/providers/docker/video-edit.ts',
  'src/shared/video-captions.ts',
  'src/shared/video-cut.ts',
  'src/shared/video-qc.ts',
  'src/shared/video-memory.ts',
  'src/providers/docker/whisper-model.py',
  'src/providers/docker/workspace-artifacts.txt',
  'src/providers/docker/workspace-ready.py',
  'src/providers/docker/workspace-network.sh',
  'src/providers/docker/workspace-video.txt',
  'scripts/changelog-gen.mjs',
  'scripts/cheatsheet.mjs',
  'scripts/chunk-text.mjs',
  'scripts/code-stats.mjs',
  'scripts/crew-run.mjs',
  'scripts/cron-explain.mjs',
  'scripts/currency-convert.mjs',
  'scripts/daily-briefing.mjs',
  'scripts/design-check.mjs',
  'scripts/design-review.mjs',
  'scripts/doc-search.mjs',
  'scripts/expenses.mjs',
  'scripts/habits.mjs',
  'scripts/hn-top.mjs',
  'scripts/icon-get.mjs',
  'scripts/json-fix.mjs',
  'scripts/lead-score.mjs',
  'scripts/link-check.mjs',
  'scripts/meeting-notes.mjs',
  'scripts/memory-note.mjs',
  'scripts/pomodoro.mjs',
  'scripts/price-watch.mjs',
  'scripts/prompt-check.mjs',
  'scripts/quick-note.mjs',
  'scripts/reflect.mjs',
  'scripts/seo-check.mjs',
  'scripts/slides-build.mjs',
  'scripts/spec-init.mjs',
  'scripts/security-review.mjs',
  'scripts/summarize-url.mjs',
  '.agents/crews/content.json',
  'stubs/empty-onnx-runtime/README.md',
  'stubs/empty-onnx-runtime/index.js',
  'stubs/empty-onnx-runtime/package.json',
];
const windowsInputs = [
  'desktop/licenses/speech.md',
  'desktop/runtime/Dockerfile.windows',
  'desktop/runtime/windows-guest.py',
  'desktop/scripts/engine-dependencies.mjs',
  'desktop/scripts/prepare-windows-runtime.mjs',
];
export const browserEntries = [
  'src/providers/container-browser/worker.ts',
  'src/providers/container-browser/bridge.ts',
];

export const browserTools = ['agent-browser', 'esbuild'];

export async function browserInputs(root = repository) {
  /*
   * TypeScript is imported here rather than at the top of the file, because this module is also
   * imported for `runtimePlatform` alone - by `release-tools.mjs`, and through it by
   * `scripts/first-run-voice.mjs` - in workflows that install the app rather than the repository and
   * therefore have no node_modules. A top-level import made those workflows die in five seconds with
   * "Cannot find package 'typescript'", which is a check that cannot run, and a check that cannot run
   * is the shape we have spent this week killing. Only a caller that actually reads the source graph
   * needs the parser, and every such caller builds the app and has the packages installed.
   */
  let ts;
  try {
    ts = (await import('typescript')).default;
  } catch {
    throw new Error(
      'Reading the browser runtime inputs needs typescript, which this checkout does not have: run pnpm install first.',
    );
  }
  const sources = new Set();
  const packages = new Set(browserTools);
  const visit = async (path) => {
    if (sources.has(path)) return;
    sources.add(path);
    const source = await readFile(join(root, path), 'utf8');
    const sourceFile = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const targets = [];
    const visitNode = (node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        !node.importClause?.isTypeOnly &&
        !(
          !node.importClause?.name &&
          node.importClause?.namedBindings &&
          ts.isNamedImports(node.importClause.namedBindings) &&
          node.importClause.namedBindings.elements.length > 0 &&
          node.importClause.namedBindings.elements.every((specifier) => specifier.isTypeOnly)
        )
      )
        targets.push(node.moduleSpecifier.text);
      else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        !node.isTypeOnly
      )
        targets.push(node.moduleSpecifier.text);
      else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0 &&
        (ts.isStringLiteral(node.arguments[0]) ||
          ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
      )
        targets.push(node.arguments[0].text);
      ts.forEachChild(node, visitNode);
    };
    visitNode(sourceFile);
    for (const target of targets)
      if (target.startsWith('.')) await visit(posix.join(posix.dirname(path), target));
      else if (!target.startsWith('node:')) packages.add(target.match(/^(?:@[^/]+\/)?[^/]+/)[0]);
  };
  for (const entry of browserEntries) await visit(entry);
  return { sources: [...sources].sort(), packages: [...packages].sort() };
}

async function lockedPackages(names) {
  const lock = await readFile(join(repository, 'pnpm-lock.yaml'), 'utf8');
  if (!lock.startsWith("lockfileVersion: '9.0'\n"))
    throw new Error('The runtime fingerprint needs a version 9 pnpm lockfile.');
  const section = (name) =>
    new Map(
      (lock.split(`\n${name}:\n`)[1] ?? '')
        .split(/\n(?=\S)/)[0]
        .split(/^(?= {2}\S)/m)
        .map((entry) => [entry.match(/^ {2}'?([^'\s]+?)'?:(?: \{\})?\n/)?.[1], entry.trim()]),
    );
  const versions = new Map(
    [
      ...(section('importers').get('.') ?? '').matchAll(
        /^ {6}'?([^'\s]+?)'?:\n {8}specifier: .*\n {8}version: (\S+)$/gm,
      ),
    ].map(([, name, version]) => [name, version]),
  );
  const packages = section('packages');
  const snapshots = section('snapshots');
  const queue = names.map((name) => {
    const version = versions.get(name);
    if (!version)
      throw new Error(`The root pnpm importer has no locked version for runtime package ${name}.`);
    return `${name}@${version}`;
  });
  const entries = new Map();
  for (const key of queue) {
    if (entries.has(key)) continue;
    const snapshot = snapshots.get(key);
    const resolution = packages.get(key.replace(/\(.*$/, ''));
    if (!snapshot || !resolution)
      throw new Error(`The pnpm lockfile has no runtime entry for ${key}.`);
    entries.set(key, createHash('sha256').update(`${resolution}\n${snapshot}`).digest('hex'));
    for (const [, name, version] of snapshot.matchAll(/^ {6}'?([^'\s]+?)'?: (\S+)$/gm))
      queue.push(`${name}@${version}`);
  }
  return [...entries].map(([key, hash]) => [`lock:${key}`, hash]);
}

export function runtimePlatform(env = process.env) {
  const target =
    env.MUTE_DESKTOP_TARGET ||
    (process.platform === 'linux'
      ? `linux-${process.arch}`
      : `darwin-${process.platform === 'darwin' ? process.arch : 'arm64'}`);
  if (!['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64'].includes(target))
    throw new Error('Unsupported desktop target.');
  return target;
}

export async function runtimeInputs(platform = runtimePlatform()) {
  const entries = [];
  async function collect(path) {
    const full = join(repository, path);
    const metadata = await lstat(full);
    if ((!metadata.isFile() && !metadata.isDirectory()) || (await realpath(full)) !== full)
      throw new Error('Runtime inputs cannot contain symbolic links.');
    if (metadata.isFile()) {
      entries.push([
        path,
        createHash('sha256')
          .update(await readFile(full))
          .digest('hex'),
      ]);
      return;
    }
    const children = await readdir(full, { withFileTypes: true });
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name)))
      await collect(`${path}/${child.name}`);
  }
  const windows = platform === 'win32-x64';
  const browser = await browserInputs();
  for (const input of [...inputs, ...(windows ? windowsInputs : []), ...browser.sources])
    await collect(input);
  entries.push(...(await lockedPackages(browser.packages)));
  const manifest = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
  entries.push(['pnpm:packageManager', manifest.packageManager]);
  if (!windows) {
    const configuration = JSON.parse(
      await readFile(join(repository, 'desktop/package.json'), 'utf8'),
    );
    entries.push(['@electron/osx-sign', configuration.devDependencies['@electron/osx-sign']]);
    const signingMode =
      process.env.MUTE_SIGNING_MODE ||
      (process.env.MUTE_SIGNING_IDENTITY ? 'self-signed' : 'ad-hoc');
    if (!['ad-hoc', 'self-signed', 'developer-id'].includes(signingMode))
      throw new Error('Unknown runtime signing mode.');
    if (signingMode !== 'ad-hoc') {
      const identity = process.env.MUTE_SIGNING_IDENTITY?.trim();
      const certificate = process.env.MUTE_SIGNING_CERTIFICATE_SHA256?.toLowerCase();
      if (!identity || /[\r\n\0]/.test(identity) || !/^[a-f0-9]{64}$/.test(certificate || ''))
        throw new Error(
          'Signed runtime inputs require the permanent identity and certificate SHA256.',
        );
      entries.push(['signing.identity', identity], ['signing.certificateSha256', certificate]);
    }
    entries.push(['signing.mode', signingMode]);
  }
  const refresh = process.env.MUTE_RUNTIME_REFRESH || 'local';
  if (!/^(?:local|\d{4}-\d{2}-\d{2})$/.test(refresh))
    throw new Error('The runtime refresh must be local or a date.');
  entries.push(['runtime:refresh', refresh]);
  entries.push(['target:platform', platform]);
  entries.sort(([left], [right]) => left.localeCompare(right));
  const lock = JSON.parse(
    await readFile(join(repository, 'desktop/scripts/runtime-build-lock.json'), 'utf8'),
  );
  const fingerprint = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  return {
    fingerprint,
    platform,
    minimumSystemVersion: lock.minimumSystemVersion,
    inputs: entries.map(([path]) => path),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await runtimeInputs()));
