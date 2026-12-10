import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDocument, measure } from '../scripts/attachment-read-measure.ts';

// The measurement is a test so it cannot rot: a change that makes a long attachment cost
// More, or that stops a request reaching its section, fails here instead of in a report.

test('the fixture is a long note with the ten requests that ask about it', async () => {
  const document = buildDocument();
  assert.ok(document.length >= 190_000, `the note is ${document.length} characters`);
  const report = await measure();
  assert.equal(report.shapes.length, 2);
  for (const shape of report.shapes) {
    assert.equal(shape.rows.length, 10, shape.name);
    assert.equal(shape.document.sections, 12, shape.name);
    for (const row of shape.rows)
      assert.ok(row.excerptCharacters <= 4_000, `${shape.name}: ${row.id}`);
  }
});

test('reading the note costs at least 40% fewer tokens than carrying it whole', async () => {
  const report = await measure();
  for (const shape of report.shapes) {
    assert.ok(
      shape.reduction.counted >= 0.4,
      `${shape.name}: estimateTokens fell ${(shape.reduction.counted * 100).toFixed(1)}%`,
    );
    assert.ok(
      shape.reduction.estimate >= 0.4,
      `${shape.name}: chars/4 fell ${(shape.reduction.estimate * 100).toFixed(1)}%`,
    );
  }
  assert.equal(report.gate.pass, true);
});

test('every request still reaches the section that answers it', async () => {
  const report = await measure();
  for (const shape of report.shapes) {
    const missed = shape.rows.filter((row) => !row.cited).map((row) => row.id);
    assert.deepEqual(missed, [], `${shape.name}: these requests never received their section`);
    assert.equal(shape.citations.ok, shape.citations.total, shape.name);
  }
});
