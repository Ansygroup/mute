import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const strip = (cell: string) =>
  cell
    .replace(/<[^>]+>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();

test('the published capabilities page is generated from the catalog, so editing the page fails', () => {
  const catalog = JSON.parse(
    readFileSync(new URL('../docs/capabilities/catalog.json', import.meta.url), 'utf8'),
  ) as {
    measured?: string;
    capabilities?: Array<{ name: string; status: string; measurement?: string }>;
  };
  const capabilities = catalog.capabilities ?? [];
  assert.ok(capabilities.length, 'the catalog lists no capabilities');
  const page = readFileSync(
    new URL('../docs/public/capabilities/index.html', import.meta.url),
    'utf8',
  );
  assert.ok(page.includes('<!-- catalog:start -->'), 'the published page lost its catalog markers');
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(page)?.[1];
  assert.ok(body, 'the published page has no capability table');
  const rows = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => strip(cell[1])),
  );
  assert.equal(
    rows.length,
    capabilities.length,
    'the page shows a different number of capabilities than the catalog, so it was not regenerated',
  );
  for (const capability of capabilities) {
    const row = rows.find((cells) => cells[0] === capability.name);
    assert.ok(row, `the page does not show ${capability.name}, so it was not regenerated`);
    assert.equal(
      row[1],
      capability.status,
      `the page shows ${capability.name} with the wrong status`,
    );
    assert.equal(
      row[4],
      capability.measurement ?? '—',
      `the page shows ${capability.name} with a different measurement`,
    );
  }
  assert.equal(
    /<!-- measured:start -->([^<]*)<!-- measured:end -->/.exec(page)?.[1],
    catalog.measured,
    'the page was not regenerated after the measured date changed',
  );
});
