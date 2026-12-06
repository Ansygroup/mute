import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  proactiveSourcesSchema,
  proactiveUpdateSchema,
  sourceReadSchema,
  sourceVersions,
} from '../src/shared/proactivity.ts';

// Contract tests for the source-read and private-update schemas.
// They pin the four accepted read shapes, the exact rejection messages, every save field
// Limit, source de-duplication and normalisation, and the four actions.
// Nothing here needs a database; the server-side rules (matterKey de-duplication, the
// Evidence/delivery notification gate, state transitions) are covered separately.

const issue = (over: Record<string, unknown> = {}) => ({
  action: 'save',
  matterKey: 'invoice-2214',
  primary: { sourceId: 'gmail', id: 'msg-1' },
  category: 'billing',
  title: 'Invoice 2214 is due',
  summary: 'Invoice 2214 is due on the 9th.',
  benefit: 'Paying before the 9th avoids the late fee.',
  delayCost: 'A late fee after the 9th.',
  draft: 'Draft reply approving the invoice.',
  unknowns: ['whether finance already approved it'],
  sources: [{ sourceId: 'gmail', id: 'msg-1', version: 'v1' }],
  impact: 'medium',
  evidence: 'strong',
  deadline: '2026-12-09T00:00:00Z',
  nextCheck: null,
  materialChange: 'none',
  ...over,
});

describe('read_source input shapes', () => {
  test('accepts each of the four documented shapes', () => {
    assert.ok(sourceReadSchema.safeParse({ sourceId: 'gmail' }).success);
    assert.ok(sourceReadSchema.safeParse({ sourceId: 'gmail', ids: ['a', 'b'] }).success);
    assert.ok(sourceReadSchema.safeParse({ sourceId: 'gmail', query: 'invoice' }).success);
    assert.ok(
      sourceReadSchema.safeParse({ sourceId: 'gmail', tool: 'search', args: { q: 'x' } }).success,
    );
  });

  test('rejects two selectors at once with the documented message', () => {
    const result = sourceReadSchema.safeParse({ sourceId: 'gmail', ids: ['a'], query: 'q' });
    assert.equal(result.success, false);
    assert.equal(result.error?.issues[0]?.message, 'Use ids, query or tool, not more than one.');
  });

  test('rejects args without a tool', () => {
    const result = sourceReadSchema.safeParse({ sourceId: 'gmail', args: { q: 'x' } });
    assert.equal(result.success, false);
    assert.equal(result.error?.issues[0]?.message, 'args belong to a tool read.');
  });

  test('falls back to the shape message for anything else', () => {
    const result = sourceReadSchema.safeParse({ ids: ['a'] });
    assert.equal(result.success, false);
    assert.equal(
      result.error?.issues[0]?.message,
      'Use {sourceId}, {sourceId,ids}, {sourceId,query}, or {sourceId,tool,args?}.',
    );
  });

  test('bounds ids at ten and keeps unknown fields out', () => {
    assert.equal(
      sourceReadSchema.safeParse({
        sourceId: 'gmail',
        ids: Array.from({ length: 11 }, (_, i) => `i${i}`),
      }).success,
      false,
    );
    assert.equal(sourceReadSchema.safeParse({ sourceId: 'gmail', extra: 1 }).success, false);
    assert.equal(
      sourceReadSchema.safeParse({ sourceId: 'gmail', query: 'x'.repeat(1001) }).success,
      false,
    );
  });
});

describe('proactive_issue actions', () => {
  test('list, read and resolve parse; save needs every field', () => {
    assert.ok(proactiveUpdateSchema.safeParse({ action: 'list' }).success);
    assert.ok(proactiveUpdateSchema.safeParse({ action: 'read', id: crypto.randomUUID() }).success);
    assert.ok(
      proactiveUpdateSchema.safeParse({
        action: 'resolve',
        id: crypto.randomUUID(),
        sources: [{ sourceId: 'gmail', id: 'msg-1', version: 'v2' }],
      }).success,
    );
    assert.ok(proactiveUpdateSchema.safeParse(issue()).success);
    for (const key of ['matterKey', 'primary', 'category', 'title', 'summary', 'draft', 'sources'])
      assert.equal(
        proactiveUpdateSchema.safeParse(issue({ [key]: undefined })).success,
        false,
        `save must reject a missing ${key}`,
      );
  });

  test('delivery defaults to offer and stays a closed choice', () => {
    const parsed = proactiveUpdateSchema.parse(issue());
    assert.equal(parsed.action === 'save' && parsed.delivery, 'offer');
    assert.equal(proactiveUpdateSchema.safeParse(issue({ delivery: 'private' })).success, true);
    assert.equal(proactiveUpdateSchema.safeParse(issue({ delivery: 'public' })).success, false);
  });

  test('enforces every documented length limit', () => {
    const limits: Array<[string, string, number]> = [
      ['matterKey', 'm', 200],
      ['category', 'c', 60],
      ['title', 't', 120],
      ['summary', 's', 600],
      ['benefit', 'b', 600],
      ['delayCost', 'd', 600],
      ['draft', 'x', 20000],
    ];
    for (const [field, fill, max] of limits) {
      assert.equal(
        proactiveUpdateSchema.safeParse(issue({ [field]: fill.repeat(max) })).success,
        true,
        `${field} must accept ${max} characters`,
      );
      assert.equal(
        proactiveUpdateSchema.safeParse(issue({ [field]: fill.repeat(max + 1) })).success,
        false,
        `${field} must reject ${max + 1} characters`,
      );
    }
  });

  test('caps unknowns at eight and sources at six', () => {
    assert.equal(
      proactiveUpdateSchema.safeParse(
        issue({ unknowns: Array.from({ length: 8 }, (_, i) => `u${i}`) }),
      ).success,
      true,
    );
    assert.equal(
      proactiveUpdateSchema.safeParse(
        issue({ unknowns: Array.from({ length: 9 }, (_, i) => `u${i}`) }),
      ).success,
      false,
    );
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ sourceId: 'gmail', id: `m${i}`, version: 'v1' }));
    assert.equal(proactiveUpdateSchema.safeParse(issue({ sources: many(6) })).success, true);
    assert.equal(proactiveUpdateSchema.safeParse(issue({ sources: many(7) })).success, false);
  });

  test('impact, evidence and materialChange are closed sets', () => {
    assert.equal(proactiveUpdateSchema.safeParse(issue({ impact: 'urgent' })).success, false);
    assert.equal(proactiveUpdateSchema.safeParse(issue({ evidence: 'likely' })).success, false);
    assert.equal(
      proactiveUpdateSchema.safeParse(issue({ materialChange: 'changed' })).success,
      false,
    );
    for (const impact of ['low', 'medium', 'high'])
      assert.equal(proactiveUpdateSchema.safeParse(issue({ impact })).success, true);
    for (const evidence of ['strong', 'uncertain'])
      assert.equal(proactiveUpdateSchema.safeParse(issue({ evidence })).success, true);
  });

  test('timestamps are ISO with an offset or null', () => {
    assert.equal(proactiveUpdateSchema.safeParse(issue({ deadline: null })).success, true);
    assert.equal(proactiveUpdateSchema.safeParse(issue({ deadline: '2026-12-09' })).success, false);
    assert.equal(
      proactiveUpdateSchema.safeParse(issue({ nextCheck: '2026-12-06T09:00:00+02:00' })).success,
      true,
    );
  });
});

describe('source evidence normalisation', () => {
  test('duplicate sources collapse to one', () => {
    const parsed = proactiveSourcesSchema.parse([
      { sourceId: 'gmail', id: 'm1', version: 'v1' },
      { sourceId: 'gmail', id: 'm1', version: 'v1' },
    ]);
    assert.equal(parsed.length, 1);
  });

  test("version comparison ignores order, and duplicates are the schema's job", () => {
    const a = sourceVersions([
      { sourceId: 'gmail', id: 'm2', version: 'v2' },
      { sourceId: 'gmail', id: 'm1', version: 'v1' },
    ]);
    const b = sourceVersions([
      { sourceId: 'gmail', id: 'm1', version: 'v1' },
      { sourceId: 'gmail', id: 'm2', version: 'v2' },
    ]);
    assert.deepEqual(a, b);
    // SourceVersions only orders evidence; collapsing repeats happens in proactiveSourcesSchema.
    const withRepeat = sourceVersions([
      { sourceId: 'gmail', id: 'm1', version: 'v1' },
      { sourceId: 'gmail', id: 'm1', version: 'v1' },
    ]);
    assert.equal(withRepeat.length, 2);
    assert.equal(
      proactiveSourcesSchema.parse([
        { sourceId: 'gmail', id: 'm1', version: 'v1' },
        { sourceId: 'gmail', id: 'm1', version: 'v1' },
      ]).length,
      1,
    );
    const bumped = sourceVersions([
      { sourceId: 'gmail', id: 'm1', version: 'v1' },
      { sourceId: 'gmail', id: 'm2', version: 'v3' },
    ]);
    assert.notDeepEqual(a, bumped);
  });
});
