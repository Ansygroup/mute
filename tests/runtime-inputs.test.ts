import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { browserInputs } from '../desktop/scripts/runtime-inputs.mjs';

test('browser runtime inputs include code imports, not prose or type-only imports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mute-runtime-inputs-'));
  const entryDirectory = join(root, 'src/providers/container-browser');
  try {
    await mkdir(entryDirectory, { recursive: true });
    await writeFile(
      join(entryDirectory, 'worker.ts'),
      `/* The old scanner read the phrase from "failed" as a package import. */
import type { Shape } from 'type-only-package';
import { value } from 'runtime-package';
export { item } from 're-exported-package';
void import('dynamic-package');
import './local.ts';
void value;
`,
    );
    await writeFile(
      join(entryDirectory, 'bridge.ts'),
      `// The phrase from 'failed' is documentation, not an import.
export const bridge = true;
`,
    );
    await writeFile(
      join(entryDirectory, 'local.ts'),
      `import 'side-effect-package';
export const local = true;
`,
    );

    const result = await browserInputs(root);
    assert.deepEqual(result.packages, [
      'agent-browser',
      'dynamic-package',
      'esbuild',
      're-exported-package',
      'runtime-package',
      'side-effect-package',
    ]);
    assert.deepEqual(result.sources, [
      'src/providers/container-browser/bridge.ts',
      'src/providers/container-browser/local.ts',
      'src/providers/container-browser/worker.ts',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
