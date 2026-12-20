// The sign-in bridge page and the route that answers it must name the same header.
//
// The page posts its start request with one header and the route refuses anything that does not
// Carry it. On 2026-12-20 #972 renamed the page's header to `X-Mute-Bridge` and left the route
// Reading `x-nod-bridge`, so every sign-in was refused with 403: the live browser tests went red
// For 30 consecutive runs, and the packaged app's own connection bridge was broken the same way.
// The two spellings live in one file each, so this reads them instead of trusting a rename.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const modules = ['integration-browser.ts', 'integration-browser-hosted.ts'];

for (const module of modules) {
  test(`${module} sends the header its route reads`, async () => {
    const source = await readFile(new URL(`../src/server/${module}`, import.meta.url), 'utf8');
    const sent = [...source.matchAll(/'x-[a-z-]+-bridge':/gi)].map((match) =>
      match[0].slice(1, -2),
    );
    const read = [...source.matchAll(/headers\['(x-[a-z-]+-bridge)'\]/gi)].map((match) => match[1]);
    assert.equal(sent.length, 1, `expected one header the page sends, found ${sent.length}`);
    assert.equal(read.length, 1, `expected one header the route reads, found ${read.length}`);
    assert.equal(
      sent[0]!.toLowerCase(),
      read[0]!.toLowerCase(),
      `the page sends ${sent[0]} and the route reads ${read[0]}`,
    );
  });
}
