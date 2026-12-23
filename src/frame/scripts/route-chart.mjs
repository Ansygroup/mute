#!/usr/bin/env node
/* Draws the route chart from routes.ts, so the picture cannot drift from the
   table. Writes an HTML file and prints its path; render it with
   `google-chrome --headless --window-size=1200,1400 --screenshot=... file://...`.

   Usage: node src/frame/scripts/route-chart.mjs [repo-root] [out.html] */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] ?? resolve(here, '../../..'));
const out = resolve(process.argv[3] ?? resolve(here, '../../../route-chart.html'));

const source = readFileSync(resolve(root, 'src/frame/routes.ts'), 'utf8');
const table = JSON.parse(readFileSync(resolve(root, 'src/shared/app-pages.json'), 'utf8'));
const routes = [
  ...source.matchAll(/\{\s*path:\s*'([^']+)',\s*label:\s*(label|literal)\('([^']*)'\)([^}]*)\}/g),
].map(([, path, kind, written, rest]) => ({
  path,
  // A label() route's argument is the path; its words come from the table.
  label: kind === 'label' ? table[path] : written,
  fromTable: kind === 'label',
  group: (rest.match(/group:\s*'([^']+)'/) ?? [undefined, ''])[1],
  live: /live:\s*true/.test(rest),
  guard: /guard:\s*'unsaved'/.test(rest),
  built: !/built:\s*false/.test(rest),
}));

const row = (route) => `<tr>
  <td class="p">${route.path}</td>
  <td>${route.label.replace(' > ', ' <span class="sep">›</span> ')}</td>
  <td class="g">${route.group}</td>
  <td class="c">${route.live ? 'live' : ''}</td>
  <td class="c">${route.guard ? 'guard' : ''}</td>
  <td class="c">${route.fromTable ? 'table' : '<span class="lit">literal</span>'}</td>
  <td class="c">${route.built ? 'yes' : '<span class="nb">not yet</span>'}</td>
</tr>`;

writeFileSync(
  out,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
  @font-face{font-family:Geist;src:url('file://${resolve(root, 'src/frame/scripts/Geist-Variable.woff2')}') format('woff2');font-weight:100 900}
  *{box-sizing:border-box}
  body{margin:0;padding:28px 32px;font-family:Geist,system-ui,sans-serif;color:#1d1d1f;background:#fff;-webkit-font-smoothing:antialiased}
  h1{margin:0;font-size:20px;font-weight:500;letter-spacing:-.02em}
  p.k{margin:6px 0 20px;font-size:12px;color:#86868b}
  table{width:100%;border-collapse:collapse;font-size:12.5px}
  th{text-align:left;font-weight:500;color:#86868b;font-size:11px;text-transform:uppercase;letter-spacing:.04em;padding:0 10px 8px 0;border-bottom:1px solid rgba(0,0,0,.12)}
  td{padding:9px 10px 9px 0;border-bottom:1px solid rgba(0,0,0,.06);vertical-align:baseline}
  td.p{font-variant-numeric:tabular-nums;color:#1d1d1f}
  td.g{color:#6e6e73}
  td.c{color:#6e6e73;white-space:nowrap}
  .sep{color:#b8b8bf}
  .lit{color:#c2410c}
  .nb{color:#86868b}
  </style></head><body>
  <h1>The route table, drawn from routes.ts</h1>
  <p class="k">${routes.length} routes · ${routes.filter((r) => r.fromTable).length} labels from app-pages.json · ${routes.filter((r) => !r.fromTable).length} literals · ${routes.filter((r) => !r.built).length} not built yet</p>
  <table><thead><tr><th>Path</th><th>Label</th><th>Group</th><th>Live</th><th>Guard</th><th>Label from</th><th>Built</th></tr></thead>
  <tbody>${routes.map(row).join('')}</tbody></table>
  </body></html>`,
);
console.log(out);
