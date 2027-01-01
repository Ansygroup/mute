import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/*
 * A declaration that nothing compares against the implementation is a comment with a file extension.
 *
 * Measured on 2026-01-01, on `3d158454` with the first-run patches applied: renaming
 * `preparationTimedOutMs` to `prepTimeoutMs` in `scripts/lib/first-run-outcome.mjs`, leaving
 * `first-run-outcome.d.mts` declaring the old name twice, left `pnpm run typecheck` clean at 1,549
 * files, `pnpm run check:scripts` clean at 71 and all 16 tests passing. Nothing refused, and the
 * declaration described a field the implementation no longer had.
 *
 * Three gates miss it for three different reasons, and that is why this file exists rather than a
 * fourth gate: typecheck reads the `.d.mts` and never the `.mjs`, so it checks the declaration
 * against the test; `check:scripts` typechecks the `.mjs` on its own terms, where a consistent
 * rename is invisible; and `check:declarations` only asks whether a declaration exists. Two files
 * nobody compares.
 *
 * So this compares them, at runtime: every name a declaration promises must be an export of the
 * module beside it, and an interface that has a runtime sample must have exactly the fields the
 * declaration names. It does not require the reverse - a declaration is allowed to cover only the
 * surface the checks read, which is what `browser-driver.d.mts` does on purpose.
 */

const directory = fileURLToPath(new URL('../scripts/lib/', import.meta.url));
const libs = ['browser-driver', 'first-run-keyless', 'first-run-outcome'];

function declarationText(name: string): string {
  return readFileSync(`${directory}${name}.d.mts`, 'utf8');
}

/** The names a declaration promises exist at runtime: functions, consts and classes, not types. */
function declaredRuntimeNames(text: string): string[] {
  return [
    ...text.matchAll(/export\s+(?:declare\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]*)/g),
  ]
    .map((match) => match[1])
    .sort();
}

/** The fields an interface declares, in the order they are written. */
function declaredFields(text: string, interfaceName: string): string[] {
  const body = new RegExp(`export interface ${interfaceName} \\{([^}]*)\\}`, 's').exec(text)?.[1];
  assert.ok(body, `the declaration has no ${interfaceName} interface to compare against`);
  return [...body.matchAll(/^\s*([A-Za-z_$][\w$]*)\??:/gm)].map((match) => match[1]).sort();
}

for (const name of libs) {
  test(`${name}: every name its declaration promises is exported by the module`, async () => {
    const declared = declaredRuntimeNames(declarationText(name));
    assert.ok(declared.length, `${name}.d.mts declares nothing, which is not a declaration`);
    const module = await import(`../scripts/lib/${name}.mjs`);
    const missing = declared.filter((exported) => !(exported in module));
    assert.deepEqual(
      missing,
      [],
      `${name}.d.mts names ${missing.join(', ')}, which ${name}.mjs does not export. The declaration describes a module that no longer exists.`,
    );
  });
}

test('first-run-outcome: the facts a classify() call produces are exactly the declared fields', async () => {
  const outcome = await import('../scripts/lib/first-run-outcome.mjs');
  const facts = outcome.classify({ record: '', walk: { reached: false } }).facts;
  assert.deepEqual(
    Object.keys(facts).sort(),
    declaredFields(declarationText('first-run-outcome'), 'OutcomeFacts'),
    'OutcomeFacts in the declaration and the object classify() returns must name the same fields',
  );
});
