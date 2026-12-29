#!/usr/bin/env node
// The gate: install the road the way a first run does, then measure it, on whatever machine this
// Runs on.
//
// It is the same code a keyless install runs (`createLocalModel().prepare()`), the same prompt Mute
// Sends, and the same eval as `pnpm run eval:local-model`. What it adds is the whole sequence in one
// Process and an exit code that means something: 0 only when every case produced the call Mute
// Needed. A red table prints why in words, because a bare exit 1 on a runner is a mystery nobody
// Reads twice.
//
// Run: pnpm run gate:local-model
//
// Nothing here needs a key, a database or a window: a runner with 8 GB of memory and 8 GB of free
// Disk can answer the only question this road has.

import { createLocalModel } from '../src/providers/local-model/install.ts';
import {
  localModelContextTokens,
  localModelId,
  localModelPort,
} from '../src/providers/local-model/registry.ts';
import { systemPrompt } from '../src/runtime/prompt.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';
import { briefDeclaration } from '../src/shared/tool-declaration.ts';
import { comparisonTable, runEvalSets } from './lib/local-model-eval.mts';
import { declarationSets, declarationSizes } from './lib/local-model-sets.mts';

// `--declarations both` measures the same cases twice, once with the catalogue a free-tier turn
// ships and once with the same tools cut down, so one dispatch answers whether a smaller catalogue
// is enough for this model. It defaults to the one the product sends.
const declarationsAt = process.argv.indexOf('--declarations');
const declarations = declarationsAt >= 0 ? (process.argv[declarationsAt + 1] ?? 'brief') : 'brief';

const model = createLocalModel({ enabled: true });
const status = await model.prepare();
console.log(`local model: ${status.state}${status.message ? ` — ${status.message}` : ''}`);
console.log(
  `${status.model.name} (${status.model.license}), ${(status.downloadBytes / 1e9).toFixed(1)} GB to download, in ${status.directory}`,
);
if (!status.ready) {
  // A machine that cannot run it is an answer, not a failure of this job: it says which check
  // Refused and with what number, and the exit code keeps it red so nobody reads it as a pass.
  console.log('the model is not running on this computer, so there is nothing to measure');
  process.exit(2);
}

const sets = declarationSets(declarations);
const system = systemPrompt({} as never);
console.log(`declarations: ${declarationSizes(sets)}`);

try {
  const reports = await runEvalSets({
    baseUrl: `http://127.0.0.1:${localModelPort}/v1`,
    model: localModelId,
    system,
    sets: sets.map((set) => ({ name: set.kind, tools: set.tools })),
  });
  if (reports.length > 1) {
    console.log(comparisonTable(reports));
    const tested = reports[reports.length - 1];
    if (tested.report.passed < tested.report.total) {
      console.log(
        `The ${tested.name} set did not carry the tools either: ${tested.report.total - tested.report.passed} of ${tested.report.total} cases failed with it. The road stays off.`,
      );
    }
    process.exit(tested.report.passed === tested.report.total ? 0 : 1);
  }
  const report = reports[0].report;
  console.log(
    `prompt ${report.promptChars.toLocaleString()} characters, about ${report.promptTokens.toLocaleString()} tokens, context ${localModelContextTokens.toLocaleString()}`,
  );
  for (const result of report.results) {
    console.log(
      `${result.ok ? 'ok  ' : 'FAIL'} ${String(result.ms).padStart(7)} ms ${result.expected.padEnd(14)} ${
        result.ok ? (result.returned ?? 'no tool') : result.problem
      }`,
    );
    if (!result.ok && result.said) console.log(`     it said: ${result.said.slice(0, 200)}`);
  }
  console.log(`${report.passed}/${report.total} cases produced the call Mute needed`);
  if (report.passed < report.total) {
    console.log(
      `This model does not carry Mute's tools: ${report.total - report.passed} of ${report.total} cases failed above. The local road stays off until a model passes this table.`,
    );
  }
  process.exit(report.passed === report.total ? 0 : 1);
} finally {
  await model.close();
}
