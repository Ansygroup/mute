#!/usr/bin/env node
// The one command that answers whether the model Mute installs can actually run a turn.
//
// Run: pnpm run eval:local-model
//
// It sends Mute's own tool declarations, built the way the free tier ships them, to an
// OpenAI-compatible endpoint and reports what came back for each kind of ask. A keyless install is
// Worth having only if this table is mostly green, so the exit code is the answer: 0 when every case
// Produced the right call, 1 when one did not.
//
// `--base-url` points it at a server the owner already runs instead of the one Mute installed.

import { systemPrompt } from '../src/runtime/prompt.ts';
import {
  localModelContextTokens,
  localModelId,
  localModelPort,
} from '../src/providers/local-model/registry.ts';
import { comparisonTable, runEval, runEvalSets } from './lib/local-model-eval.mts';
import { declarationSets, declarationSizes } from './lib/local-model-sets.mts';

const args = process.argv.slice(2);
const value = (name: string, fallback: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};

const baseUrl = value('--base-url', `http://127.0.0.1:${localModelPort}/v1`);
const model = value('--model', localModelId);

/**
 * The declaration sets to measure. `brief` is what a free-tier turn ships - the first sentence of
 * each description and every parameter schema; `lean` is the same catalogue with the prose cut
 * down. `both` sends the same cases to each in one run, so the only difference between the two
 * tables is how much the model had to read.
 */
const sets = declarationSets(value('--declarations', 'brief'));

// The prompt body is the same text every turn starts with. The workspace argument is unused by the
// Text itself, so the eval passes an empty one rather than building a session it will not read.
const system = systemPrompt({} as never);

const reports = await runEvalSets({
  baseUrl,
  model,
  system,
  sets: sets.map((set) => ({ name: set.kind, tools: set.tools })),
});

console.log(`endpoint ${baseUrl}  model ${model}`);
console.log(`declarations: ${declarationSizes(sets)}`);
if (reports.length > 1) {
  console.log(comparisonTable(reports));
  // The comparison is the answer, so the exit code follows the smaller set: it is the one that says
  // whether the road is alive.
  // The last set is the one being tested, so the exit code follows it: brief first, then what the
  // run is asking about.
  const tested = reports[reports.length - 1];
  process.exit(tested.report.passed === tested.report.total ? 0 : 1);
}
const report = reports[0].report;
console.log(
  `prompt ${report.promptChars.toLocaleString()} characters, about ${report.promptTokens.toLocaleString()} tokens, context ${localModelContextTokens.toLocaleString()}`,
);
if (report.promptTokens > localModelContextTokens / 2)
  console.log(
    `warning: the prompt is over half the context Mute starts the server with, so a real conversation has little room left`,
  );
for (const result of report.results) {
  const status = result.ok ? 'ok  ' : 'FAIL';
  const detail = result.ok ? (result.returned ?? 'no tool') : result.problem;
  console.log(
    `${status} ${String(result.ms).padStart(6)} ms  ${result.expected.padEnd(14)} ${detail}`,
  );
  if (!result.ok && result.said) console.log(`     it said: ${result.said.slice(0, 200)}`);
}
console.log(`${report.passed}/${report.total} cases produced the call Mute needed`);
process.exit(report.passed === report.total ? 0 : 1);
