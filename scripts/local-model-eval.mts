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

import { briefDeclaration } from '../src/shared/tool-declaration.ts';
import { systemPrompt } from '../src/runtime/prompt.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';
import {
  localModelContextTokens,
  localModelId,
  localModelPort,
} from '../src/providers/local-model/registry.ts';
import { evalCases, runEval, type EvalTool } from './lib/local-model-eval.mts';

const args = process.argv.slice(2);
const value = (name: string, fallback: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};

const baseUrl = value('--base-url', `http://127.0.0.1:${localModelPort}/v1`);
const model = value('--model', localModelId);

/**
 * The declarations exactly as `src/providers/pi/index.ts` sends them on the free tier: the first
 * sentence of each description and every parameter schema. The card shapes are the one part left
 * out, and they are a schema detail rather than a size: the eval measures the tools, not the cards.
 */
const tools: EvalTool[] = Object.values(toolDefinitions as unknown as Record<string, EvalTool>).map(
  (tool) => briefDeclaration(tool),
);

// The prompt body is the same text every turn starts with. The workspace argument is unused by the
// Text itself, so the eval passes an empty one rather than building a session it will not read.
const system = systemPrompt({} as never);

const report = await runEval({ baseUrl, model, tools, system });

console.log(`endpoint ${baseUrl}  model ${model}`);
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
