// The declaration sets the model is measured against, in one place so the eval and the gate cannot
// send different catalogues and call it a comparison.
//
// `brief` is what a free-tier turn ships today. `lean` is the same catalogue with the text cut
// down - every tool, every required parameter, less prose - so a table from one can be set beside a
// table from the other and the only difference is how much the model reads.

import { toolDefinitions } from '../../src/runtime/tools.ts';
import { briefDeclaration, leanDeclaration } from '../../src/shared/tool-declaration.ts';
import type { EvalTool } from './local-model-eval.mts';

export type DeclarationKind = 'brief' | 'lean';

export interface DeclarationSet {
  kind: DeclarationKind;
  tools: EvalTool[];
}

export function declarationSet(kind: DeclarationKind): DeclarationSet {
  const all = Object.values(toolDefinitions as unknown as Record<string, EvalTool>);
  const build = kind === 'lean' ? leanDeclaration : briefDeclaration;
  return { kind, tools: all.map((tool) => build(tool as never) as EvalTool) };
}

/** The sets a `--declarations` value asks for: one, or both for a comparison. */
export function declarationSets(value: string): DeclarationSet[] {
  if (value === 'both') return [declarationSet('brief'), declarationSet('lean')];
  if (value === 'lean') return [declarationSet('lean')];
  if (value === 'brief' || value === '') return [declarationSet('brief')];
  throw new Error(`--declarations takes brief, lean or both, not ${value}`);
}
