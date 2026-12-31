// The declaration sets the model is measured against, in one place so the eval and the gate cannot
// send different catalogues and call it a comparison.
//
// `brief` is what a free-tier turn ships today. `lean` is the same catalogue with the text cut
// down - every tool, every required parameter, less prose - so a table from one can be set beside a
// table from the other and the only difference is how much the model reads.

import { toolDefinitions } from '../../src/runtime/tools.ts';
import { briefDeclaration, leanDeclaration } from '../../src/shared/tool-declaration.ts';
import { wordingDeclaration } from '../../src/shared/tool-wording.ts';
import type { EvalTool } from './local-model-eval.mts';

export type DeclarationKind = 'brief' | 'lean' | 'wording';

export interface DeclarationSet {
  kind: DeclarationKind;
  tools: EvalTool[];
}

export function declarationSet(kind: DeclarationKind): DeclarationSet {
  const all = Object.values(toolDefinitions as unknown as Record<string, EvalTool>);
  /*
   * One callable with one signature, chosen once, rather than a union of the three builders called
   * as one. The three are generic - `briefDeclaration<T>`, `leanDeclaration<T>`,
   * `wordingDeclaration<T>` - and a union of generic signatures is not callable, which is what
   * `tsc` reported at this line: "This expression is not callable". A common signature says what is
   * true of all three - a tool in, that tool's declaration out - so no cast is needed to make the
   * call legal, and a builder that stops honouring it fails here rather than at the call site.
   */
  const build: (tool: EvalTool) => EvalTool =
    kind === 'lean'
      ? (tool) => leanDeclaration(tool)
      : kind === 'wording'
        ? (tool) => wordingDeclaration(tool)
        : (tool) => briefDeclaration(tool);
  return { kind, tools: all.map((tool) => build(tool)) };
}

/**
 * The sets a `--declarations` value asks for.
 *
 * `both` is the vocabulary comparison the road turned on: the catalogue as it ships, then the same
 * catalogue in the person's words, at the same size. `all` adds the cut-down set for the run after
 * that one. A comma list asks for exactly the sets named, in that order.
 */
export function declarationSets(value: string): DeclarationSet[] {
  const named: Record<string, DeclarationKind[]> = {
    '': ['brief'],
    brief: ['brief'],
    lean: ['lean'],
    wording: ['wording'],
    both: ['brief', 'wording'],
    all: ['brief', 'wording', 'lean'],
  };
  const preset = named[value.trim()];
  if (preset) return preset.map(declarationSet);
  const kinds = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const kind of kinds)
    if (kind !== 'brief' && kind !== 'lean' && kind !== 'wording')
      throw new Error(
        `--declarations takes brief, lean, wording, both, all or a list of those, not ${kind}`,
      );
  return kinds.map((kind) => declarationSet(kind as DeclarationKind));
}

/**
 * The size of each set's declarations, and how far they are from the first one.
 *
 * The vocabulary comparison is only a comparison if the two sets cost the same: a wording set that
 * also grew the catalogue would answer a different question. So the drift is printed rather than
 * assumed, and a reader can see it beside the tables.
 */
export function declarationSizes(sets: readonly DeclarationSet[]): string {
  const first = sets[0];
  const base = first ? JSON.stringify(first.tools).length : 0;
  return sets
    .map((set) => {
      const size = JSON.stringify(set.tools).length;
      const delta = size - base;
      return `${set.kind} ${size.toLocaleString()} chars${delta ? ` (${delta > 0 ? '+' : ''}${delta})` : ''}`;
    })
    .join('  /  ');
}
