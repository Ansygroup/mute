import { readdir, readFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory()
          ? files(resolve(directory, entry.name))
          : [resolve(directory, entry.name)],
      ),
    )
  ).flat();
}

const sourceRoot = resolve('src');
const failures = [];
const vendor =
  /^(?:@earendil-works\/|@composio\/|@chat-adapter\/|@whiskeysockets\/|chat$|agent-browser$)/;
for (const file of await files(sourceRoot)) {
  if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
  const name = relative(sourceRoot, file).replaceAll('\\', '/');
  // A vendored skill is third-party code kept byte for byte. Its own checksums guard it, so the
  // Rules that shape this repository's own code do not apply inside it.
  if (name.startsWith('runtime/skills/security-audit/')) continue;
  const layer = name.split('/')[0];
  const source = ts.createSourceFile(
    file,
    await readFile(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const problem = (message) => failures.push(`${name}: ${message}`);
  function inspect(node) {
    const specifier =
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier;
    const dynamic =
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0];
    const literal = specifier || dynamic;
    if (literal && ts.isStringLiteralLike(literal)) {
      const dependency = literal.text;
      if (vendor.test(dependency) && layer !== 'providers')
        problem(`Vendor dependency ${dependency} belongs in providers.`);
      if (dependency.startsWith('.')) {
        const target = relative(sourceRoot, resolve(dirname(file), dependency))
          .replaceAll('\\', '/')
          .split('/')[0];
        // The frame is the browser layer beside web, not a part of it: it has its own
        // root, its own tokens and its own primitives, and the shell it replaces was
        // inside web only because web was the only browser layer there was. So it gets
        // the same entry web gets and nothing more. It reads shared, which is the leaf
        // every layer may read, and its own modules. Neither UI layer may import the
        // other, and this map enforces that by leaving each one out of the other's list.
        // The frame is inside this rule, not outside it; the map simply had no entry for
        // the layer the frame occupies.
        //
        // Above both browser layers sits one composition root, src/host, and it is the
        // only code that knows them both. The invariant does not bend for it: the frame
        // and web still do not know about each other, and neither may import host, which
        // this map enforces by leaving host out of each of their lists. Host decides
        // which layer draws inside which and starts what, and it holds no state, no
        // helpers and no second file. A composition root that knows both and is known by
        // neither keeps the boundary; anything more would be a third layer, and that is
        // a change to this map rather than an addition to it.
        const allowed = {
          web: ['web', 'shared'],
          host: ['host', 'web', 'frame', 'shared'],
          frame: ['frame', 'shared'],
          shared: ['shared'],
          ports: ['ports', 'shared'],
          runtime: ['runtime', 'ports', 'shared'],
          providers: ['providers', 'ports', 'shared'],
          server:
            name === 'server/composition.ts'
              ? ['server', 'runtime', 'providers', 'ports', 'shared']
              : ['server', 'ports', 'shared'],
        }[layer];
        if (
          !allowed?.includes(target) &&
          !(
            name === 'server/feedback-delivery.ts' &&
            dependency === '../providers/webhooks/feedback.ts'
          )
        )
          problem(`Import of ${dependency} crosses the ${layer} boundary.`);
      }
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.getText(source) === 'process.env' &&
      ['runtime', 'ports', 'shared', 'web', 'frame'].includes(layer)
    )
      problem('Environment configuration belongs in server composition.');
    ts.forEachChild(node, inspect);
  }
  inspect(source);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else console.log('Architecture boundaries passed.');
