import assert from 'node:assert/strict';
import { test } from 'node:test';
import { briefDeclaration, leanDeclaration } from '../src/shared/tool-declaration.ts';
import { wordingDeclaration, wordingDescriptions } from '../src/shared/tool-wording.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';

const all = Object.values(toolDefinitions as unknown as Record<string, { name: string }>);
const size = (value: unknown) => JSON.stringify(value).length;

// The comparison the gate can dispatch is only worth reading if the two sets differ in one thing:
// how much the model has to read. A lean set that quietly dropped a tool, or a required parameter,
// would turn a smaller table into a different measurement.
test('the lean set keeps every tool the brief set declares', () => {
  const brief = all.map((tool) => briefDeclaration(tool as never) as { name: string });
  const lean = all.map((tool) => leanDeclaration(tool as never) as { name: string });
  assert.deepEqual(
    lean.map((tool) => tool.name),
    brief.map((tool) => tool.name),
  );
});

test('the lean set keeps every required parameter and its type', () => {
  for (const tool of all) {
    const brief = briefDeclaration(tool as never) as {
      name: string;
      parameters?: { properties?: Record<string, unknown>; required?: string[] };
    };
    const lean = leanDeclaration(tool as never) as {
      name: string;
      parameters?: { properties?: Record<string, unknown>; required?: string[] };
    };
    assert.deepEqual(lean.parameters?.required ?? [], brief.parameters?.required ?? [], brief.name);
    for (const name of brief.parameters?.required ?? [])
      assert.deepEqual(
        lean.parameters?.properties?.[name],
        brief.parameters?.properties?.[name],
        `${brief.name}.${name}`,
      );
  }
});

// Smaller, in the only sense that matters here: the JSON the request carries. The floor is set by
// the parameter schemas and the JSON around them rather than by prose - measured 2026-12-28, the
// brief set is 7,013 characters of which 2,589 are descriptions and 2,427 are schemas - so this
// asserts the prose halved and the whole set shrank, not a number the schemas make unreachable.
test('the lean set cuts the prose and shrinks the set', () => {
  const prose = (build: (tool: never) => unknown) =>
    all.reduce(
      (total, tool) =>
        total + ((build(tool as never) as { description?: string }).description ?? '').length,
      0,
    );
  const brief = size(all.map((tool) => briefDeclaration(tool as never)));
  const lean = size(all.map((tool) => leanDeclaration(tool as never)));
  assert.ok(lean < brief * 0.9, `lean ${lean} is not under 90% of brief ${brief}`);
  const briefProse = prose(briefDeclaration as never);
  const leanProse = prose(leanDeclaration as never);
  assert.ok(
    leanProse < briefProse * 0.6,
    `lean prose ${leanProse} is not under 60% of brief prose ${briefProse}`,
  );
});

test('a lean description stays one short line', () => {
  for (const tool of all) {
    const lean = leanDeclaration(tool as never) as { name: string; description?: string };
    assert.ok(
      (lean.description?.length ?? 0) <= 65,
      `${lean.name} is ${lean.description?.length} characters`,
    );
  }
});

// The comparison is the artefact the decision is read from, so it has to carry both tables, both
// prompt sizes and the per-case verdicts rather than a summary nobody can check.
test('the comparison shows each set, its prompt size and every case', async () => {
  const { comparisonTable } = await import('../scripts/lib/local-model-eval.mts');
  const report = (name: string, ok: boolean, chars: number) => ({
    name,
    report: {
      passed: ok ? 1 : 0,
      total: 1,
      promptChars: chars,
      promptTokens: Math.ceil(chars / 4),
      results: [
        {
          ask: 'Send me the summary here when you have finished.',
          expected: 'send_message',
          ok,
          ...(ok ? { returned: 'send_message' } : { problem: 'answered in words' }),
          ms: 12,
        },
      ],
    },
  });
  const text = comparisonTable([report('brief', false, 12_518), report('lean', true, 10_051)]);
  assert.match(text, /brief: 0\/1 passed, prompt 12,518 characters/);
  assert.match(text, /lean: 1\/1 passed, prompt 10,051 characters/);
  assert.match(text, /send_message\s+FAIL .*ok /);
});

// The vocabulary comparison: same tools, same required parameters, same size, different words. Any
// of those moving would make the table answer a different question than the one being asked.
test('the wording set keeps every tool and every required parameter', () => {
  for (const tool of all) {
    const brief = briefDeclaration(tool as never) as {
      name: string;
      parameters?: { properties?: Record<string, unknown>; required?: string[] };
    };
    const wording = wordingDeclaration(tool as never) as {
      name: string;
      parameters?: { properties?: Record<string, unknown>; required?: string[] };
    };
    assert.equal(wording.name, brief.name);
    assert.deepEqual(wording.parameters, brief.parameters, brief.name);
  }
});

test('the wording set is the same size as the brief set, within a hundred characters', () => {
  const brief = size(all.map((tool) => briefDeclaration(tool as never)));
  const wording = size(all.map((tool) => wordingDeclaration(tool as never)));
  assert.ok(
    Math.abs(wording - brief) <= 100,
    `wording ${wording} is ${wording - brief} characters from brief ${brief}`,
  );
});

test('every tool has a wording description, and none is longer than the cap', () => {
  for (const tool of all) {
    const name = (tool as { name: string }).name;
    assert.ok(wordingDescriptions[name], `${name} has no wording description`);
    const wording = wordingDeclaration(tool as never) as { description?: string };
    assert.ok(
      (wording.description?.length ?? 0) <= 140,
      `${name} is ${wording.description?.length}`,
    );
  }
});

// The three the gate's table missed, and the word each ask uses that the shipped description did not
// contain. This is the whole point of the set, so it is asserted rather than hoped for.
test('the three missed tools now say the word the person types', () => {
  const said = (name: string) =>
    (
      (
        wordingDeclaration(
          all.find((tool) => (tool as { name: string }).name === name) as never,
        ) as {
          description?: string;
        }
      ).description ?? ''
    ).toLowerCase();
  assert.match(said('mute'), /reminder/);
  assert.match(said('mute'), /schedule/);
  assert.match(said('memory'), /remember/);
  assert.match(said('send_message'), /summary/);
});
